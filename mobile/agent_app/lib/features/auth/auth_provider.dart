import 'package:flutter/foundation.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show hadramoutServerConfigured;

import '../../core/api/api_client.dart';
import '../../core/push/push_service.dart';
import '../../models/agent_user.dart';

enum AuthStatus { unknown, authenticated, unauthenticated }

class AuthProvider extends ChangeNotifier {
  AuthStatus status = AuthStatus.unknown;
  AgentUser? user;
  bool loading = false;

  Future<void> bootstrap() async {
    await ApiClient.instance.init();
    if (!hadramoutServerConfigured(ApiClient.instance.baseUrl)) {
      status = AuthStatus.unauthenticated;
      notifyListeners();
      return;
    }
    var ok = false;
    if (ApiClient.instance.hasToken) {
      try {
        // Any authenticated call tells whether the saved token still works.
        final res = await ApiClient.instance.get('/api/agent/dashboard', query: {'limit': 1});
        final a = res is Map ? res['agent'] : null;
        if (a is Map) {
          user = AgentUser.fromJson(Map<String, dynamic>.from(a));
          ok = true;
        }
      } catch (_) {}
    }
    status = ok ? AuthStatus.authenticated : AuthStatus.unauthenticated;
    notifyListeners();
    if (ok) PushService.instance.onSignedIn();
  }

  /// A challenge is returned only when the password was verified and OTP is required.
  Future<String?> requestLogin(String phone, String password) async {
    loading = true;
    notifyListeners();
    try {
      final res = await ApiClient.instance.requestLogin(phone, password);
      if (res['requireOTP'] == true) {
        final challenge = res['challengeId'];
        if (challenge is! String || !RegExp(r'^[a-f0-9]{64}$').hasMatch(challenge)) {
          throw ApiException('الخادم يحتاج إلى تحديث لتأكيد كلمة المرور.');
        }
        return challenge;
      }
      await _finish(res);
      return null;
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  Future<void> verifyOtp(String phone, String code, String challengeId) async {
    loading = true;
    notifyListeners();
    try {
      final res = await ApiClient.instance.verifyOtp(phone, code, challengeId);
      await _finish(res);
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  Future<void> _finish(Map<String, dynamic> res) async {
    final token = res['token']?.toString();
    if (token == null || token.isEmpty) throw ApiException('فشل تسجيل الدخول؛ لم يصل رمز الجلسة.');
    final a = res['agent'];
    if (a is! Map || (a['id']?.toString() ?? '').isEmpty) throw ApiException('لم يؤكد الخادم هوية الوكيل.');
    await ApiClient.instance.setToken(token);
    user = AgentUser.fromJson(Map<String, dynamic>.from(a));
    status = AuthStatus.authenticated;
    PushService.instance.onSignedIn();
  }

  Future<bool> logout() async {
    final client = ApiClient.instance;
    final generation = client.uploads.generation;
    await PushService.instance.onSigningOut();
    if (generation != client.uploads.generation) return false;
    final confirmed = await client.signOut();
    if (!client.hasToken) {
      user = null;
      status = AuthStatus.unauthenticated;
      notifyListeners();
    }
    return confirmed;
  }

  /// Called by ApiClient when any request comes back 401.
  void forceLogout() {
    if (status != AuthStatus.authenticated) return;
    PushService.instance.signedIn = false;
    ApiClient.instance.clearSession();
    user = null;
    status = AuthStatus.unauthenticated;
    notifyListeners();
  }
}
