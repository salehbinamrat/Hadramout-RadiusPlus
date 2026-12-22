import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show PrivateUploadSession, hadramoutApiError, hadramoutTransportAllowed, HadramoutEndpoint;
import 'dart:convert';
import 'dart:io' show Directory, File, FileSystemException;

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart' show visibleForTesting;
import 'package:dio_cookie_manager/dio_cookie_manager.dart';
import 'package:cookie_jar/cookie_jar.dart';
import 'package:path_provider/path_provider.dart';

import '../storage/app_storage.dart';

/// Every Hadramout RADIUS installation runs on its own operator-chosen domain
/// — there is no single production host this app can be built for. This is
/// only the fallback shown before the user configures their own server (see
/// ServerSettingsScreen / ApiClient.setBaseUrl). Override at build time for
/// local dev: --dart-define=API_BASE_URL=http://10.0.2.2:3001
const String kDefaultServerUrl = String.fromEnvironment('API_BASE_URL', defaultValue: 'https://hadramout.invalid');

class ApiException implements Exception {
  ApiException(this.message, {this.statusCode, this.sessionSummary});
  final Map<String, dynamic>? sessionSummary;
  final String message;
  final int? statusCode;

  @override
  String toString() => message;
}

/// The admin web panel authenticates through NextAuth v4 (JWT session
/// strategy, httpOnly cookie) — `requirePermission()` on every admin API
/// route calls `getServerSession(authOptions)`, which only reads that
/// cookie. There is no Bearer-token path into those routes, so rather than
/// touching the shared auth middleware (used by hundreds of routes), this
/// client replicates the exact browser flow `next-auth/react`'s `signIn()`
/// performs: GET csrf → POST callback/credentials → GET session. A
/// persisted cookie jar then carries the session cookie on every later
/// request, exactly like a browser tab.
class ApiClient {
  ApiClient._internal();
  static final ApiClient instance = ApiClient._internal();

  late final Dio _dio;
  late final uploads = PrivateUploadSession(() => _dio);
  late final PersistCookieJar _cookieJar;
  bool _ready = false;

  /// Called when a request comes back 401 — lets AuthProvider force logout
  /// without ApiClient needing to know about it directly.
  void Function()? onUnauthorized;

  String get baseUrl => _dio.options.baseUrl;
  HadramoutEndpoint? get pairedEndpoint => HadramoutEndpoint.savedFor(_dio);
  Dio downloadClient(String target) => HadramoutEndpoint.downloadClient(_dio, target);

  Future<void> init() async {
    if (_ready) return;
    final dir = await getApplicationSupportDirectory();
    _cookieJar = PersistCookieJar(ignoreExpires: false, storage: FileStorage('${dir.path}/.cookies/'));
    _dio = Dio(
      BaseOptions(
        baseUrl: kDefaultServerUrl,
        connectTimeout: const Duration(seconds: 15),
        receiveTimeout: const Duration(seconds: 20),
        validateStatus: (_) => true,
        followRedirects: false,
      ),
    );
    _dio.interceptors.add(InterceptorsWrapper(onRequest: (options, handler) {
      if (!hadramoutTransportAllowed(options.uri) || options.uri.origin != Uri.parse(_dio.options.baseUrl).origin) { handler.reject(DioException(requestOptions: options, error: ApiException('يلزم عنوان HTTPS موثوق. أعد إعداد الخادم.'))); return; }
      handler.next(options);
    }));
    _dio.interceptors.add(CookieManager(_cookieJar));

    uploads.bind();
    final saved = await AppStorage.instance.readServerUrl();
    if (saved != null && saved.isNotEmpty) {
      HadramoutEndpoint.restore(_dio, saved);
    }
    _ready = true;
  }

  /// Widget tests answer requests from [adapter] instead of the network.
  @visibleForTesting
  void initForTest(HttpClientAdapter adapter, {String baseUrl = 'https://isp.test'}) {
    if (!_ready) _dio = Dio(BaseOptions(baseUrl: baseUrl, validateStatus: (_) => true));
    uploads.bind();
    _dio.httpClientAdapter = adapter;
    _ready = true;
  }

  Future<void> setBaseUrl(String url) async {
    final normalized = url.trim().replaceAll(RegExp(r'/+$'), '');
    if (await AppStorage.instance.readServerUrl() == normalized) return;
    await clearSession();
    await AppStorage.instance.saveServerUrl(normalized);
    HadramoutEndpoint.restore(_dio, normalized);
    // Switching server means any previously-stored session cookie belongs
    // to a different install — drop it so we don't send a stale cookie.
  }

  /// Clears the session cookie — used on logout.
  Future<void> clearSession() {
    uploads.invalidate();
    return _cookieJar.deleteAll();
  }

  // ── NextAuth credential flow ─────────────────────────────────────────

  Future<String> _fetchCsrfToken() async {
    final res = await _dio.get('/api/auth/csrf');
    final data = res.data;
    if (data is Map && data['csrfToken'] is String) {
      return data['csrfToken'] as String;
    }
    throw ApiException('تعذر بدء جلسة تسجيل الدخول (CSRF).');
  }

  /// Step 1 (no 2FA) or the whole flow re-entry point for 2FA verification
  /// (step 2) — both submit to the same NextAuth callback endpoint, just
  /// with different form fields, exactly like the web login page's two
  /// `signIn('credentials', {...})` calls.
  Future<void> _submitCredentials(Map<String, String> fields) async {
    uploads.invalidate();
    final generation = uploads.generation;
    final csrfToken = await _fetchCsrfToken();
    if (generation != uploads.generation) throw ApiException('تغيّرت جلسة الدخول.');
    final res = await _dio.post(
      '/api/auth/callback/credentials',
      data: {...fields, 'csrfToken': csrfToken, 'json': 'true'},
      options: Options(contentType: Headers.formUrlEncodedContentType, headers: {'Accept': 'application/json'}),
    );

    final data = res.data;
    final url = data is Map ? data['url']?.toString() : null;
    if (url != null && url.contains('error=')) {
      final uri = Uri.tryParse(url);
      final code = uri?.queryParameters['error'] ?? 'CredentialsSignin';
      throw ApiException(_describeAuthError(code));
    }
    if (res.statusCode != null && res.statusCode! >= 300) {
      throw ApiException('فشل تسجيل الدخول (${res.statusCode}).');
    }
  }

  String _describeAuthError(String code) {
    switch (code) {
      case 'CredentialsSignin':
        return 'اسم المستخدم أو كلمة المرور أو رمز التحقق غير صحيح.';
      default:
        return 'فشل تسجيل الدخول. حاول مجددًا.';
    }
  }

  /// Calls the same pre-login check the web admin panel uses, so 2FA-enabled
  /// accounts get routed to the OTP step instead of a sanitized generic error.
  Future<Map<String, dynamic>> preLogin(String username, String password) async {
    final res = await _dio.post(
      '/api/admin/auth/pre-login',
      data: jsonEncode({'username': username, 'password': password}),
      options: Options(contentType: Headers.jsonContentType),
    );
    final data = res.data;
    if (data is Map<String, dynamic>) {
      if (res.statusCode != null && res.statusCode! >= 300) {
        throw ApiException(hadramoutApiError(res.statusCode), statusCode: res.statusCode);
      }
      return data;
    }
    throw ApiException('فشل تسجيل الدخول؛ استجابة الخادم غير معروفة.');
  }

  Future<void> signInWithPassword(String username, String password) {
    return _submitCredentials({'username': username, 'password': password});
  }

  Future<void> signInWithTwoFactor(String tfaToken, String tfaCode) {
    return _submitCredentials({'tfaToken': tfaToken, 'tfaCode': tfaCode});
  }

  /// Mirrors `useSession()` — returns the decoded admin user, or null if
  /// there is no valid session cookie (logged out / expired).
  Future<Map<String, dynamic>?> fetchSession() async {
    final res = await _dio.get('/api/auth/session');
    final data = res.data;
    if (data is Map<String, dynamic> && data['user'] is Map) {
      return data['user'] as Map<String, dynamic>;
    }
    return null;
  }

  Future<void> signOut() async {
    uploads.invalidate();
    final generation = uploads.generation;
    try {
      final csrfToken = await _fetchCsrfToken();
      if (generation != uploads.generation) return;
      await _dio.post(
        '/api/auth/signout',
        data: {'csrfToken': csrfToken, 'json': 'true'},
        options: Options(contentType: Headers.formUrlEncodedContentType),
      );
    } catch (_) {
      // Best-effort — the cookie is wiped locally regardless below.
    }
    if (generation == uploads.generation) await clearSession();
  }

  // ── Generic JSON calls against the shared admin API surface ─────────

  Future<dynamic> get(String path, {Map<String, dynamic>? query}) {
    return _run(() => _dio.get(path, queryParameters: query));
  }

  Future<dynamic> post(String path, {Object? data}) {
    return _run(() => _dio.post(path, data: data));
  }

  Future<dynamic> put(String path, {Object? data}) {
    return _run(() => _dio.put(path, data: data));
  }

  Future<dynamic> patch(String path, {Object? data}) {
    return _run(() => _dio.patch(path, data: data));
  }

  Future<dynamic> delete(String path, {Map<String, dynamic>? query, Object? data}) {
    return _run(() => _dio.delete(path, queryParameters: query, data: data));
  }

  /// Multipart upload (logos, banners, KTP photos, backup files).
  Future<dynamic> upload(String path, String filePath, {String field = 'file', String? filename, Map<String, dynamic>? fields}) async {
    final generation = uploads.generation;
    final form = FormData.fromMap({...?fields, field: await MultipartFile.fromFile(filePath, filename: filename ?? filePath.split(RegExp(r'[\\/]')).last)});
    if (generation != uploads.generation) throw ApiException('تغيّرت الجلسة. أعد المحاولة.');
    return _run(
      () => _dio.post(
        path,
        data: form,
        options: Options(sendTimeout: const Duration(minutes: 2), receiveTimeout: const Duration(minutes: 2)),
      ),
    );
  }

  /// Downloads a file (exports, templates, backups) into the temp dir and
  /// returns its path, for sharing/saving.
  Future<String> download(String path, String filename, {Map<String, dynamic>? query}) async {
    if (filename.trim().isEmpty || filename == '.' || filename == '..' ||
        RegExp(r'[\\/\x00-\x1f]').hasMatch(filename)) {
      throw ApiException('اسم ملف غير صالح.');
    }
    final generation = uploads.generation;
    void checkSession() {
      if (generation != uploads.generation) throw ApiException('تغيّرت جلسة التنزيل.');
    }
    Directory? dir;
    var complete = false;
    try {
      // Isolate simultaneous exports with the same name, including retries.
      dir = await (await getTemporaryDirectory()).createTemp('export-');
      checkSession();
      final target = '${dir.path}/$filename';
      final res = await _dio.download(
        path,
        target,
        queryParameters: query,
        options: Options(receiveTimeout: const Duration(minutes: 3)),
      );
      checkSession();
      if (res.statusCode == 401) onUnauthorized?.call();
      if (res.statusCode != 200 || await File(target).length() == 0) {
        throw ApiException('فشل التنزيل.', statusCode: res.statusCode);
      }
      checkSession();
      complete = true;
      return target;
    } on DioException {
      throw ApiException('فشل التنزيل. تحقق من الاتصال.');
    } on FileSystemException {
      throw ApiException('تعذّر حفظ الملف مؤقتًا.');
    } finally {
      if (!complete && dir != null) {
        try {
          await dir.delete(recursive: true);
        } on FileSystemException {
          // Android may have already reclaimed the temporary directory.
        }
      }
    }
  }

  /// Raw bytes through the session (images behind auth, e.g. WhatsApp QR);
  /// Image.network would not carry the session cookie.
  Future<List<int>> getBytes(String path) async {
    try {
      final res = await _dio.get<List<int>>(path, options: Options(responseType: ResponseType.bytes));
      if (res.statusCode != null && res.statusCode! >= 300) {
        throw ApiException(hadramoutApiError(res.statusCode), statusCode: res.statusCode);
      }
      return res.data ?? const [];
    } on DioException {
      throw ApiException('تعذر الاتصال بالخادم.');
    }
  }

  /// For long-running maintenance calls (backup, sync, restart) that
  /// outlast the default 20s receive timeout.
  Future<dynamic> postLong(String path, {Object? data, Duration timeout = const Duration(minutes: 3)}) {
    return _run(
      () => _dio.post(
        path,
        data: data,
        options: Options(receiveTimeout: timeout),
      ),
    );
  }

  Future<dynamic> putLong(String path, {Object? data, Duration timeout = const Duration(minutes: 3)}) {
    return _run(
      () => _dio.put(
        path,
        data: data,
        options: Options(receiveTimeout: timeout),
      ),
    );
  }

  Future<dynamic> _run(Future<Response> Function() request) async {
    final generation = uploads.generation;
    try {
      final res = await request();
      if (generation != uploads.generation) throw ApiException('تغيّرت الجلسة. أعد المحاولة.');
      return _unwrap(res);
    } on ApiException {
      rethrow;
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout || e.type == DioExceptionType.receiveTimeout || e.type == DioExceptionType.sendTimeout) {
        throw ApiException('انتهت مهلة الاتصال بالخادم. تحقق من الشبكة.');
      }
      if (e.type == DioExceptionType.connectionError) {
        throw ApiException('تعذر الاتصال بالخادم. تحقق من اتصال الإنترنت.');
      }
      throw ApiException('حدث خطأ في الاتصال بالشبكة.');
    }
  }

  dynamic _unwrap(Response res) {
    if (res.statusCode == 401) {
      onUnauthorized?.call();
    }

    final data = res.data;
    if (res.statusCode != null && res.statusCode! >= 300) {
      // Only session-sync failures may include structured retry targets. Keep
      // the shared safe error text and never propagate an arbitrary error body.
      final summary = (res.statusCode == 503 || res.statusCode == 404) &&
              res.requestOptions.uri.path == '/api/sessions/sync' && data is Map
          ? data['summary']
          : null;
      throw ApiException(
        hadramoutApiError(res.statusCode),
        statusCode: res.statusCode,
        sessionSummary: summary is Map ? summary.cast<String, dynamic>() : null,
      );
    }
    return data;
  }
}
