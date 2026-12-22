import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show PrivateUploadSession, hadramoutApiError, hadramoutTransportAllowed, HadramoutEndpoint;
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart' show visibleForTesting;
import '../storage/secure_storage.dart';

/// Every Hadramout RADIUS installation runs on its own operator-chosen domain
/// — there is no single production host this app can be built for. This is
/// only the fallback shown before the user configures their own server (see
/// ServerSettingsScreen / ApiClient.setBaseUrl). Override at build time for
/// local dev: --dart-define=API_BASE_URL=http://10.0.2.2:3001
const String kDefaultServerUrl = String.fromEnvironment(
  'API_BASE_URL',
  defaultValue: 'https://hadramout.invalid',
);

class ApiException implements Exception {
  ApiException(this.message, {this.statusCode});
  final String message;
  final int? statusCode;

  @override
  String toString() => message;
}

class ApiClient {
  ApiClient._internal() {
    _dio = Dio(BaseOptions(
      baseUrl: kDefaultServerUrl,
      connectTimeout: const Duration(seconds: 15),
      receiveTimeout: const Duration(seconds: 20),
      headers: {'Content-Type': 'application/json'},
      validateStatus: (_) => true,
      followRedirects: false,
    ));

    _dio.interceptors.add(InterceptorsWrapper(
      onRequest: (options, handler) async {
        if (!hadramoutTransportAllowed(options.uri) || options.uri.origin != Uri.parse(_dio.options.baseUrl).origin) { handler.reject(DioException(requestOptions: options, error: ApiException('يلزم عنوان HTTPS موثوق. أعد إعداد الخادم.'))); return; }
        final token = await SecureStorage.instance.readToken();
        if (token != null) {
          options.headers['Authorization'] = 'Bearer $token';
        }
        handler.next(options);
      },
    ));
    uploads.bind();
  }

  static final ApiClient instance = ApiClient._internal();
  late final Dio _dio;
  late final uploads = PrivateUploadSession(() => _dio);

  /// Called when a request comes back 401 — lets AuthProvider force logout
  /// without ApiClient needing to know about it directly.
  void Function()? onUnauthorized;

  String get baseUrl => _dio.options.baseUrl;
  HadramoutEndpoint? get pairedEndpoint => HadramoutEndpoint.savedFor(_dio);
  Dio downloadClient(String target) => HadramoutEndpoint.downloadClient(_dio, target);

  /// Routes every request through [adapter]; widget tests use it to render
  /// screens against fixed responses without a server.
  @visibleForTesting
  void initForTest(HttpClientAdapter adapter) => _dio.httpClientAdapter = adapter;

  /// Loads the operator's server URL saved on a previous run, if any —
  /// call once at startup before any request goes out.
  Future<void> restoreSavedBaseUrl() async {
    final saved = await SecureStorage.instance.readServerUrl();
    if (saved != null && saved.isNotEmpty) {
      HadramoutEndpoint.restore(_dio, saved);
    }
  }

  Future<void> setBaseUrl(String url) async {
    final normalized = url.trim().replaceAll(RegExp(r'/+$'), '');
    // A bearer token belongs to one operator; never carry it to a new server.
    if (await SecureStorage.instance.readServerUrl() != normalized) {
      uploads.invalidate();
      await SecureStorage.instance.clearToken();
    }
    await SecureStorage.instance.saveServerUrl(normalized);
    HadramoutEndpoint.restore(_dio, normalized);
  }

  Future<Map<String, dynamic>> get(String path, {Map<String, dynamic>? query}) {
    return _run(() => _dio.get(path, queryParameters: query));
  }

  Future<Map<String, dynamic>> post(String path, {Object? data}) {
    return _run(() => _dio.post(path, data: data));
  }

  /// For multipart/form-data submissions (file uploads) — bypasses the
  /// default application/json content type set in BaseOptions.
  Future<Map<String, dynamic>> postForm(String path, FormData data) {
    return _run(() => _dio.post(path, data: data, options: Options(contentType: 'multipart/form-data')));
  }

  Future<Map<String, dynamic>> patch(String path, {Object? data}) {
    return _run(() => _dio.patch(path, data: data));
  }

  Future<Map<String, dynamic>> delete(String path, {Map<String, dynamic>? query}) {
    return _run(() => _dio.delete(path, queryParameters: query));
  }

  Future<Map<String, dynamic>> _run(Future<Response> Function() request) async {
    final generation = uploads.generation;
    try {
      final res = await request();
      if (generation != uploads.generation) throw ApiException('تغيّرت الجلسة. أعد المحاولة.');
      return _unwrap(res);
    } on ApiException {
      rethrow;
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.sendTimeout) {
        throw ApiException('انتهت مهلة الاتصال بالخادم. تحقق من الشبكة.');
      }
      if (e.type == DioExceptionType.connectionError) {
        throw ApiException('تعذر الاتصال بالخادم. تحقق من اتصال الإنترنت.');
      }
      throw ApiException('حدث خطأ في الاتصال بالشبكة.');
    }
  }

  Map<String, dynamic> _unwrap(Response res) {
    if (res.statusCode == 401) {
      onUnauthorized?.call();
    }

    final data = res.data;
    if (data is Map<String, dynamic>) {
      if (res.statusCode != null && res.statusCode! >= 300) {
        throw ApiException(hadramoutApiError(res.statusCode), statusCode: res.statusCode);
      }
      return data;
    }

    if (data is List && res.statusCode != null && res.statusCode! < 300) {
      // Some shared (non-customer-prefixed) endpoints return a bare JSON array.
      return {'data': data};
    }

    if (res.statusCode != null && res.statusCode! >= 300) {
      throw ApiException('حدث خطأ (${res.statusCode})', statusCode: res.statusCode);
    }
    return {};
  }
}
