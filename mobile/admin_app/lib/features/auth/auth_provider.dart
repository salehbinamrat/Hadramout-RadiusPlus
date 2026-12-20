import 'package:flutter/foundation.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show hadramoutServerConfigured;

import '../../core/push/push_service.dart';
import '../../core/api/api_client.dart';
import '../../models/admin_user.dart';

enum AuthStatus { unknown, authenticated, unauthenticated }

class AuthProvider extends ChangeNotifier {
  AuthStatus status = AuthStatus.unknown;
  AdminUser? user;
  String? error;
  bool loading = false;

  /// Set once step 1 comes back requires2FA:true, so the 2FA screen knows
  /// which pending-token to submit alongside the code.
  String? pendingTfaToken;

  Future<void> bootstrap() async {
    await ApiClient.instance.init();
    if (!hadramoutServerConfigured(ApiClient.instance.baseUrl)) {
      status = AuthStatus.unauthenticated;
      notifyListeners();
      return;
    }
    final ok = await _fetchSession();
    status = ok ? AuthStatus.authenticated : AuthStatus.unauthenticated;
    notifyListeners();
    if (ok && user?.isSuperAdmin == true) PushService.instance.onSignedIn();
  }

  Future<bool> _fetchSession() async {
    final api = ApiClient.instance;
    final generation = api.uploads.generation;
    try {
      final session = await api.fetchSession();
      if (session == null || generation != api.uploads.generation) return false;
      final id = session['id'];
      if (id is! String || id.isEmpty) return false;
      final access = await api.get('/api/admin/users/${Uri.encodeComponent(id)}/permissions');
      if (generation != api.uploads.generation) return false;
      final candidate = AdminUser.verified(session, access);
      if (candidate == null) {
        await api.clearSession();
        return false;
      }
      user = candidate;
      return true;
    } catch (_) {
      return false;
    }
  }

  /// Returns true if login completed immediately, false if a 2FA step is
  /// now required (pendingTfaToken is set in that case).
  Future<bool> login(String username, String password) async {
    loading = true;
    error = null;
    notifyListeners();
    try {
      final pre = await ApiClient.instance.preLogin(username, password);
      if (pre['requires2FA'] == true) {
        pendingTfaToken = pre['token']?.toString();
        return false;
      }

      await ApiClient.instance.signInWithPassword(username, password);
      final ok = await _fetchSession();
      if (!ok) throw ApiException('فشل تسجيل الدخول؛ لم تُعثر على جلسة صالحة.');
      status = AuthStatus.authenticated;
      if (user?.isSuperAdmin == true) PushService.instance.onSignedIn();
      return true;
    } on ApiException catch (e) {
      error = e.message;
      rethrow;
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  void cancelTwoFactor() {
    pendingTfaToken = null;
    notifyListeners();
  }

  Future<void> verifyTwoFactor(String code) async {
    if (pendingTfaToken == null) throw ApiException('جلسة تسجيل الدخول غير صالحة. أعد تسجيل الدخول.');
    loading = true;
    error = null;
    notifyListeners();
    try {
      await ApiClient.instance.signInWithTwoFactor(pendingTfaToken!, code);
      final ok = await _fetchSession();
      if (!ok) throw ApiException('فشل التحقق؛ لم تُعثر على جلسة صالحة.');
      pendingTfaToken = null;
      status = AuthStatus.authenticated;
      if (user?.isSuperAdmin == true) PushService.instance.onSignedIn();
    } on ApiException catch (e) {
      error = e.message;
      rethrow;
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  Future<void> logout() async {
    // Before signOut: the token is removed with this admin's session, so the
    // phone stops getting this account's alerts.
    await PushService.instance.onSigningOut();
    await ApiClient.instance.signOut();
    user = null;
    status = AuthStatus.unauthenticated;
    notifyListeners();
  }

  /// Called by ApiClient when any request comes back 401 (expired/revoked session).
  void forceLogout() {
    if (status != AuthStatus.authenticated) return;
    // Session already gone server-side; the token row is cleaned up when
    // FCM later reports it stale or another account registers it.
    PushService.instance.signedIn = false;
    ApiClient.instance.clearSession();
    user = null;
    status = AuthStatus.unauthenticated;
    notifyListeners();
  }
}
