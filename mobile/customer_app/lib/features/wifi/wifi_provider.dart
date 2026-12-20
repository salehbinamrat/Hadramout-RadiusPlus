import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show SessionNotifications;
import 'package:flutter/foundation.dart';
import '../../core/api/api_client.dart';
import '../../models/wifi_device.dart';
import '../auth/auth_provider.dart';

class WifiProvider extends ChangeNotifier with SessionNotifications {
  WifiDevice? device;
  String? _ownerId;

  bool canEdit(AuthProvider auth, int index) {
    final current = device;
    return auth.wifiAvailable && _ownerId == auth.customer?.id && !loading && error == null &&
        current != null && current.isOnline && current.id.isNotEmpty && index > 0 &&
        current.wlanConfigs.any((wlan) => wlan.index == index);
  }
  bool loading = false;
  String? error;

  /// Set when the backend responds success:false with a reason (not_configured,
  /// device_not_found, timeout) rather than a hard error — shown as a plain
  /// info message instead of a scary error banner.
  String? infoMessage;

  Future<void> load(AuthProvider auth) async {
    final owner = auth.customer?.id;
    device = null;
    _ownerId = null;
    if (!auth.wifiAvailable) {
      infoMessage = auth.wifiReason;
      notifyListeners();
      return;
    }
    loading = true;
    error = null;
    infoMessage = null;
    notifyListeners();
    try {
      final res = await ApiClient.instance.get('/api/customer/wifi');
      if (!auth.wifiAvailable || owner != auth.customer?.id) return;
      if (res['success'] == true && res['device'] is Map<String, dynamic>) {
        device = WifiDevice.fromJson(res['device']);
        _ownerId = owner;
      } else {
        device = null;
        infoMessage = _reasonMessage(res['reason']?.toString());
      }
    } on ApiException catch (e) {
      error = e.message;
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  String _reasonMessage(String? reason) {
    switch (reason) {
      case 'not_configured':
        return 'خدمة مراقبة الواي فاي غير مفعّلة لحسابك حاليًا.';
      case 'device_not_found':
        return 'جهاز الواي فاي غير موجود. تواصل مع الدعم الفني.';
      case 'timeout':
        return 'الجهاز لا يستجيب، قد يكون غير متصل حاليًا.';
      default:
        return 'معلومات الواي فاي غير متوفرة حاليًا.';
    }
  }

  Future<void> updateWifi({
    required AuthProvider auth,
    required int wlanIndex,
    required String ssid,
    String? password,
  }) async {
    if (!canEdit(auth, wlanIndex)) throw ApiException('تعديل الشبكة غير متاح لهذا الجهاز حاليًا.');
    final id = device!.id;
    final res = await ApiClient.instance.post('/api/customer/wifi', data: {
      'deviceId': id,
      'wlanIndex': wlanIndex,
      'ssid': ssid,
      if (password != null && password.trim().isNotEmpty) 'password': password.trim(),
    });
    if (res['success'] != true) throw ApiException('لم يؤكد الجهاز تعديل الشبكة.');
    await load(auth);
  }
}
