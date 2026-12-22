import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show PrivateUploadSession, hadramoutApiError, hadramoutTransportAllowed, HadramoutEndpoint;
import 'package:dio/dio.dart';

import '../storage/app_storage.dart';
import '../../features/print/private_pdf.dart' show forgetCardPdf;

/// Every Hadramout RADIUS installation runs on its own operator-chosen domain,
/// so this is only the fallback shown before the agent sets their own server
/// (ServerSettingsScreen / ApiClient.setBaseUrl). Override at build time for
/// local dev: --dart-define=API_BASE_URL=http://10.0.2.2:3001
const String kDefaultServerUrl = String.fromEnvironment('API_BASE_URL', defaultValue: 'https://hadramout.invalid');

class ApiException implements Exception {
  ApiException(this.message, {this.statusCode});
  final String message;
  final int? statusCode;

  @override
  String toString() => message;
}

/// The agent portal authenticates with a Bearer JWT (7 days) returned by
/// POST /api/agent/login (or /api/agent/verify-otp when OTP is on). The token
/// is kept in secure storage and sent on every request.
class ApiClient {
  ApiClient._internal();
  static final ApiClient instance = ApiClient._internal();

  late final Dio _dio;
  late final uploads = PrivateUploadSession(() => _dio);
  bool _ready = false;
  String? _token;

  /// Called when a request comes back 401 — lets AuthProvider force logout.
  void Function()? onUnauthorized;

  String get baseUrl => _dio.options.baseUrl;
  HadramoutEndpoint? get pairedEndpoint => HadramoutEndpoint.savedFor(_dio);
  Dio downloadClient(String target) => HadramoutEndpoint.downloadClient(_dio, target);
  bool get hasToken => _token != null && _token!.isNotEmpty;

  Future<void> init() async {
    if (_ready) return;
    _dio = Dio(
      BaseOptions(
        baseUrl: kDefaultServerUrl,
        connectTimeout: const Duration(seconds: 15),
        receiveTimeout: const Duration(seconds: 25),
        validateStatus: (_) => true,
        followRedirects: false,
      ),
    );
    _dio.interceptors.add(InterceptorsWrapper(onRequest: (options, handler) {
      if (!hadramoutTransportAllowed(options.uri) || options.uri.origin != Uri.parse(_dio.options.baseUrl).origin) { handler.reject(DioException(requestOptions: options, error: ApiException('يلزم عنوان HTTPS موثوق. أعد إعداد الخادم.'))); return; }
      final t = _token;
      if (t != null && t.isNotEmpty) options.headers['Authorization'] = 'Bearer $t';
      handler.next(options);
    }));

    uploads.bind();
    final saved = await AppStorage.instance.readServerUrl();
    if (saved != null && saved.isNotEmpty) {
      HadramoutEndpoint.restore(_dio, saved);
    }
    _token = await AppStorage.instance.readToken();
    _ready = true;
  }

  Future<void> setBaseUrl(String url) async {
    final normalized = url.trim().replaceAll(RegExp(r'/+$'), '');
    if (await AppStorage.instance.readServerUrl() == normalized) return;
    await clearSession();
    await AppStorage.instance.saveServerUrl(normalized);
    HadramoutEndpoint.restore(_dio, normalized);

  }

  Future<void> setToken(String token) async {
    uploads.invalidate();
    _token = token;
    await Future.wait([AppStorage.instance.saveToken(token), forgetCardPdf()]);
  }

  Future<void> clearSession() async {
    uploads.invalidate();
    _token = null;
    await Future.wait([AppStorage.instance.clearToken(), forgetCardPdf()]);
  }

  // ── Agent auth flow ────────────────────────────────────────────────

  /// POST /api/agent/login — step 1. Either returns a token straight away
  /// (password verified, account does not require OTP) or `requireOTP: true` after sending the
  /// code by WhatsApp.
  Future<Map<String, dynamic>> requestLogin(String phone, String password) async {
    final data = await _run(() => _dio.post('/api/agent/login', data: {'phone': phone, 'password': password}));
    return Map<String, dynamic>.from(data as Map);
  }

  /// POST /api/agent/verify-otp — step 2, returns the token.
  Future<Map<String, dynamic>> verifyOtp(String phone, String code, String challengeId) async {
    final data = await _run(() => _dio.post('/api/agent/verify-otp', data: {'phone': phone, 'otpCode': code, 'challengeId': challengeId}));
    return Map<String, dynamic>.from(data as Map);
  }

  Future<bool> signOut() async {
    uploads.invalidate();
    final generation = uploads.generation;
    var confirmed = false;
    try {
      final response = await _dio.post('/api/agent/logout');
      final body = response.data;
      confirmed = response.statusCode == 200 && body is Map && body['success'] == true;
    } on DioException {
      // Always remove the local session, including when the server is offline.
    } finally {
      if (generation == uploads.generation) await clearSession();
    }
    return confirmed;
  }

  // ── Generic helpers ────────────────────────────────────────────────

  Future<dynamic> get(String path, {Map<String, dynamic>? query}) => _run(() => _dio.get(path, queryParameters: query));

  Future<dynamic> post(String path, {Object? data}) => _run(() => _dio.post(path, data: data));

  Future<dynamic> postForm(String path, FormData data) => _run(() => _dio.post(path, data: data, options: Options(contentType: 'multipart/form-data')));

  Future<dynamic> put(String path, {Object? data}) => _run(() => _dio.put(path, data: data));

  Future<dynamic> delete(String path, {Object? data, Map<String, dynamic>? query}) => _run(() => _dio.delete(path, data: data, queryParameters: query));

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
