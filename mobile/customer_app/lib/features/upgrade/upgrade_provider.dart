import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show SessionNotifications;
import 'package:flutter/foundation.dart';
import '../../core/api/api_client.dart';
import '../../models/package_option.dart';

class UpgradeProvider extends ChangeNotifier with SessionNotifications {
  List<PackageOption> packages = [];
  List<PaymentGatewayOption> gateways = [];
  bool loading = false;
  bool submitting = false;
  String? error;

  Future<void> load() async {
    loading = true;
    error = null;
    packages = [];
    gateways = [];
    notifyListeners();
    try {
      final results = await Future.wait([
        ApiClient.instance.get('/api/public/profiles'),
        ApiClient.instance.get('/api/public/payment-gateways'),
      ]);
      if (results.any((res) => res['success'] == false)) {
        throw ApiException('تعذر تحميل الباقات وطرق الدفع.');
      }
      final profileList = results[0]['profiles'] as List? ?? const [];
      packages = profileList.map((e) => PackageOption.fromJson(e as Map<String, dynamic>)).toList();
      final gatewayList = results[1]['gateways'] as List? ?? const [];
      gateways = gatewayList.whereType<Map<String, dynamic>>().where((g) => g['isActive'] != false).map((e) => PaymentGatewayOption.fromJson(e)).toList();
    } on ApiException catch (e) {
      error = e.message;
    } catch (_) {
      error = 'تعذر تحميل الباقات وطرق الدفع.';
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  Future<String?> upgradeWithGateway({required PackageOption package, required String gateway}) async {
    if (!gateways.any((option) => option.provider == gateway)) {
      throw ApiException('بوابة الدفع غير متاحة حاليًا.');
    }
    submitting = true;
    notifyListeners();
    try {
      final res = await ApiClient.instance.post('/api/customer/upgrade', data: {
        'newProfileId': package.id,
        'expectedAmount': package.displayPrice,
        'gateway': gateway,
      });
      if (res['success'] != true || res['invoice']?['amount'] != package.displayPrice) {
        throw ApiException('راجع الفواتير للتحقق من المبلغ قبل الدفع.');
      }
      return res['paymentUrl']?.toString();
    } finally {
      submitting = false;
      notifyListeners();
    }
  }

  // A manual invoice need not expose an online payment link. Look it up
  // by the immutable invoice id, even if it is on another history page.
  Future<String> upgradeManual(PackageOption package) async {
    submitting = true;
    notifyListeners();
    try {
      final res = await ApiClient.instance.post('/api/customer/upgrade-package', data: {
        'packageId': package.id,
        'expectedAmount': package.displayPrice,
      });
      final invoice = res['invoice'];
      if (res['success'] != true || invoice is! Map || invoice['amount'] != package.displayPrice ||
          invoice['id'] is! String || (invoice['id'] as String).isEmpty) {
        throw ApiException('راجع الفواتير للتحقق من الطلب والمبلغ قبل الدفع.');
      }
      return invoice['id'] as String;
    } finally {
      submitting = false;
      notifyListeners();
    }
  }
}
