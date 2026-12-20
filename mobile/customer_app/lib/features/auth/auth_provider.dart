import 'package:flutter/foundation.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show hadramoutServerConfigured;
import '../../core/api/api_client.dart';
import '../../core/storage/secure_storage.dart';
import '../../core/push/push_service.dart';
import '../../models/customer.dart';

enum AuthStatus { unknown, authenticated, unauthenticated }

class AuthProvider extends ChangeNotifier {
  AuthProvider({Future<void> Function()? afterSignIn}) : _afterSignIn = afterSignIn ?? _registerPush;
  final Future<void> Function() _afterSignIn;
  static Future<void> _registerPush() async {
    await PushService.instance.ensureNotificationPermission();
    await PushService.instance.registerTokenIfReady();
  }
  Future<void> _notifySignIn() async { try { await _afterSignIn(); } catch (_) { /* optional push cannot invalidate login */ } }
  AuthStatus status = AuthStatus.unknown;
  CustomerProfile? customer;
  String? error;
  String? _wifiCustomerId;
  static const unavailableWifi = 'إدارة الواي فاي وإعادة تشغيل المودم غير متاحتين في هذا الموقع.';
  String wifiReason = unavailableWifi;
  bool capabilitiesRead = false;
  bool get wifiAvailable => status == AuthStatus.authenticated && _wifiCustomerId != null && _wifiCustomerId == customer?.id;

  void _readCapabilities(dynamic capabilities) {
    final wifi = capabilities is Map ? capabilities['wifi'] : null;
    final reason = wifi is Map ? wifi['reason'] : null;
    wifiReason = reason is String && reason.trim().isNotEmpty ? reason : unavailableWifi;
    _wifiCustomerId = wifi is Map && wifi['available'] == true && customer?.id.isNotEmpty == true ? customer!.id : null;
    capabilitiesRead = capabilities is Map;
  }
  bool loading = false;

  /// Set once login() returns requireOTP:true, so the OTP screen knows which
  /// phone to send send-otp/verify-otp for.
  String? pendingPhone;

  Future<void> bootstrap() async {
    if (!hadramoutServerConfigured(ApiClient.instance.baseUrl)) {
      status = AuthStatus.unauthenticated;
      notifyListeners();
      return;
    }
    final token = await SecureStorage.instance.readToken();
    if (token == null) {
      status = AuthStatus.unauthenticated;
      notifyListeners();
      return;
    }
    final ok = await fetchMe();
    status = ok ? AuthStatus.authenticated : AuthStatus.unauthenticated;
    notifyListeners();
  }

  Future<bool> fetchMe() async {
    try {
      final res = await ApiClient.instance.get('/api/customer/me');
      if (res['success'] == true && res['user'] is Map<String, dynamic>) {
        customer = CustomerProfile.fromJson(res['user']);
        _readCapabilities(res['capabilities']);
        notifyListeners();
        return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  /// Returns true if login completed immediately (OTP disabled), false if an
  /// OTP step is now required (pendingPhone is set in that case).
  Future<bool> login(String identifier, {String? password}) async {
    loading = true;
    error = null;
    notifyListeners();
    try {
      final res = await ApiClient.instance.post('/api/customer/auth/login', data: {'identifier': identifier, if (password != null && password.isNotEmpty) 'password': password});

      if (res['requireOTP'] == true) {
        pendingPhone = (res['user'] as Map<String, dynamic>?)?['phone']?.toString() ?? identifier;
        await ApiClient.instance.post('/api/customer/auth/send-otp', data: {'phone': pendingPhone});
        return false;
      }

      final token = res['token']?.toString();
      if (res['success'] != true || token == null || token.isEmpty || res['user'] is! Map<String, dynamic>) throw ApiException('فشل تسجيل الدخول؛ لم يصل رمز الجلسة.');
      final profile = CustomerProfile.fromJson(res['user'] as Map<String, dynamic>);
      if (profile.id.isEmpty) throw ApiException('لم يؤكد الخادم هوية المشترك.');
      ApiClient.instance.uploads.invalidate();
      await SecureStorage.instance.saveToken(token);
      _readCapabilities(null);
      customer = profile;
      status = AuthStatus.authenticated;
      _notifySignIn();
      return true;
    } on ApiException catch (e) {
      error = e.message;
      rethrow;
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  void cancelOtp() {
    pendingPhone = null;
    notifyListeners();
  }

  Future<void> resendOtp() async {
    if (pendingPhone == null) return;
    await ApiClient.instance.post('/api/customer/auth/send-otp', data: {'phone': pendingPhone});
  }

  Future<void> verifyOtp(String otpCode) async {
    if (pendingPhone == null) throw ApiException('جلسة تسجيل الدخول غير صالحة. أعد تسجيل الدخول.');
    loading = true;
    error = null;
    notifyListeners();
    try {
      final res = await ApiClient.instance.post(
        '/api/customer/auth/verify-otp',
        data: {'phone': pendingPhone, 'otpCode': otpCode},
      );
      final token = res['token']?.toString();
      if (res['success'] != true || token == null || token.isEmpty || res['user'] is! Map<String, dynamic>) throw ApiException('فشل التحقق؛ لم يصل رمز الجلسة.');
      final profile = CustomerProfile.fromJson(res['user'] as Map<String, dynamic>);
      if (profile.id.isEmpty) throw ApiException('لم يؤكد الخادم هوية المشترك.');
      ApiClient.instance.uploads.invalidate();
      await SecureStorage.instance.saveToken(token);
      _readCapabilities(null);
      customer = profile;
      pendingPhone = null;
      status = AuthStatus.authenticated;
      _notifySignIn();
    } on ApiException catch (e) {
      error = e.message;
      rethrow;
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  Future<void> logout() async {
    try {
      await PushService.instance.unregisterToken();
    } catch (_) {
      // Best-effort — don't block logout on a push-token cleanup failure.
    }
    ApiClient.instance.uploads.invalidate();
    await SecureStorage.instance.clearToken();
    _readCapabilities(null);
    customer = null;
    status = AuthStatus.unauthenticated;
    notifyListeners();
  }

  /// Called by ApiClient when any request comes back 401 (expired/revoked session).
  void forceLogout() {
    if (status != AuthStatus.authenticated) return;
    ApiClient.instance.uploads.invalidate();
    SecureStorage.instance.clearToken();
    _readCapabilities(null);
    customer = null;
    status = AuthStatus.unauthenticated;
    notifyListeners();
  }
}
