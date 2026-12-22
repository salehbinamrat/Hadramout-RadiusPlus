import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show PrivateUploadSession, hadramoutApiError, hadramoutTransportAllowed, HadramoutEndpoint;
import 'dart:io' show File;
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
  ApiException(this.message, {this.statusCode});
  final String message;
  final int? statusCode;

  @override
  String toString() => message;
}

/// The technician portal authenticates with an httpOnly `technician-token`
/// JWT cookie set by POST /api/technician/auth/login. A persisted cookie
/// jar carries it on every later request, exactly like the browser tab the
/// web portal uses.
class ApiClient {
  ApiClient._internal();
  static final ApiClient instance = ApiClient._internal();

  late final Dio _dio;
  late final uploads = PrivateUploadSession(() => _dio);
  late final PersistCookieJar _cookieJar;
  bool _ready = false;

  /// Called when a request comes back 401 — lets AuthProvider force logout.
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
  Future<void> clearSession() async {
    uploads.invalidate();
    await _cookieJar.deleteAll();
    // Remove a previous release's local buffer without starting location
    // collection or making a request to the disabled tracking service.
    try {
      final dir = await getApplicationSupportDirectory();
      final file = File('${dir.path}/tracking_buffer.json');
      if (await file.exists()) await file.delete();
    } catch (_) {
      // The old buffer is never read by the running app.
    }
  }

  // ── Technician auth flow ───────────────────────────────────────────

  /// POST /api/technician/auth/login — sets the httpOnly cookie and returns
  /// the user payload. Other accounts are refused server-side.
  Future<Map<String, dynamic>> signIn(String username, String password) async {
    uploads.invalidate();
    final res = await _dio.post('/api/technician/auth/login', data: {'username': username, 'password': password});
    final data = res.data;
    if (res.statusCode == 200 && data is Map && data['success'] == true) {
      return Map<String, dynamic>.from(data['user'] as Map? ?? const {});
    }
    final msg = hadramoutApiError(res.statusCode);
    throw ApiException(msg, statusCode: res.statusCode);
  }

  /// GET /api/technician/auth/session — null when the cookie is absent or expired.
  Future<Map<String, dynamic>?> fetchSession() async {
    final res = await _dio.get('/api/technician/auth/session');
    final data = res.data;
    if (res.statusCode == 200 && data is Map) {
      final c = data['technician'] ?? data['user'];
      if (c is Map) return Map<String, dynamic>.from(c);
    }
    return null;
  }

  Future<void> signOut() async {
    uploads.invalidate();
    final generation = uploads.generation;
    try {
      await _dio.post('/api/technician/auth/logout');
    } catch (_) {}
    if (generation == uploads.generation) await clearSession();
  }

  // ── Generic helpers ────────────────────────────────────────────────

  Future<dynamic> get(String path, {Map<String, dynamic>? query}) => _run(() => _dio.get(path, queryParameters: query));

  Future<dynamic> post(String path, {Object? data}) => _run(() => _dio.post(path, data: data));

  Future<dynamic> patch(String path, {Object? data}) => _run(() => _dio.patch(path, data: data));

  Future<dynamic> put(String path, {Object? data}) => _run(() => _dio.put(path, data: data));

  Future<dynamic> delete(String path, {Map<String, dynamic>? query}) => _run(() => _dio.delete(path, queryParameters: query));

  Future<dynamic> upload(String path, String filePath, {String field = 'file', String? filename, Map<String, dynamic>? fields}) async {
    final generation = uploads.generation;
    final form = FormData.fromMap({
      ...?fields,
      field: await MultipartFile.fromFile(filePath, filename: filename),
    });
    if (generation != uploads.generation) throw ApiException('تغيّرت الجلسة. أعد المحاولة.');
    return _run(() => _dio.post(path, data: form));
  }

  /// Dio infers the filename and MIME type from the selected photo's path.
  Future<dynamic> postForm(String path, Map<String, dynamic> fields, {String? filePath, String fileField = 'photo'}) async {
    final generation = uploads.generation;
    final form = FormData.fromMap({
      ...fields,
      if (filePath != null) fileField: await MultipartFile.fromFile(filePath),
    });
    if (generation != uploads.generation) throw ApiException('تغيّرت الجلسة. أعد المحاولة.');
    return _run(() => _dio.post(path, data: form));
  }

  Future<List<int>> getBytes(String path) async {
    try {
      final res = await _dio.get<List<int>>(path, options: Options(responseType: ResponseType.bytes));
      if (res.statusCode == 200 && res.data != null) return res.data!;
      throw ApiException('تعذر جلب الملف (${res.statusCode}).');
    } on DioException {
      throw ApiException('تعذر الاتصال بالخادم.');
    }
  }

  String _errorMessage(dynamic res) => hadramoutApiError(res.statusCode as int?);

  Future<dynamic> _run(Future<Response> Function() request) async {
    final generation = uploads.generation;
    try {
      final res = await request();
      if (generation != uploads.generation) throw ApiException('تغيّرت الجلسة. أعد المحاولة.');
      if (res.statusCode == 401) {
        onUnauthorized?.call();
        throw ApiException('انتهت الجلسة. سجّل الدخول مجددًا.', statusCode: 401);
      }
      if (res.statusCode == 429) {
        throw ApiException('طلبات كثيرة. حاول مجددًا بعد قليل.', statusCode: 429);
      }
      if (res.statusCode != null && res.statusCode! >= 300) {
        throw ApiException(_errorMessage(res), statusCode: res.statusCode);
      }
      return res.data;
    } on DioException catch (e) {
      if (e.error is ApiException) rethrow;
      throw ApiException('تعذر الاتصال بالخادم. تحقق من الشبكة أو عنوان الخادم.');
    }
  }
}
