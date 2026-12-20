import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show SessionNotifications;
import 'dart:io';
import 'package:dio/dio.dart' as dio;
import 'package:flutter/foundation.dart';
import '../../core/api/api_client.dart';
import '../../models/package_option.dart';
import 'manual_topup.dart';

class TopupProvider extends ChangeNotifier with SessionNotifications {
  List<PaymentGatewayOption> gateways = [];
  List<PaymentChannel> channels = [];
  bool loadingGateways = false;
  bool loadingChannels = false;
  bool submitting = false;

  Future<void> loadGateways() async {
    if (gateways.isNotEmpty) return;
    loadingGateways = true;
    notifyListeners();
    try {
      final res = await ApiClient.instance.get('/api/public/payment-gateways');
      final list = res['gateways'] as List? ?? const [];
      gateways = list.map((e) => PaymentGatewayOption.fromJson(e as Map<String, dynamic>)).toList();
    } catch (_) {
      // Manual top-up (bank transfer + proof) still works without a gateway list.
    } finally {
      loadingGateways = false;
      notifyListeners();
    }
  }

  Future<void> loadChannels(String gateway, int amount) async {
    loadingChannels = true;
    channels = [];
    notifyListeners();
    try {
      final res = await ApiClient.instance.get('/api/customer/payment-methods', query: {'gateway': gateway, 'amount': amount});
      final list = res['methods'] as List? ?? const [];
      channels = list.map((e) => PaymentChannel.fromJson(e as Map<String, dynamic>)).toList();
    } catch (_) {
      channels = [];
    } finally {
      loadingChannels = false;
      notifyListeners();
    }
  }

  /// Gateway-based top-up — returns the payment URL to open externally.
  Future<String> topupDirect({required int amount, required String gateway, String? paymentChannel}) async {
    submitting = true;
    notifyListeners();
    try {
      final res = await ApiClient.instance.post('/api/customer/topup-direct', data: {
        'amount': amount,
        'gateway': gateway,
        if (paymentChannel != null) 'paymentChannel': paymentChannel,
      });
      final url = res['paymentUrl']?.toString();
      if (url == null || url.isEmpty) throw ApiException('لم يُستلم رابط الدفع.');
      return url;
    } finally {
      submitting = false;
      notifyListeners();
    }
  }

  /// Manual top-up — bank transfer with a proof-of-payment photo, reviewed by admin.
  Future<ManualTopupStatus> topupManual({
    required ManualTopupAttempt attempt,
    required int amount,
    required String paymentMethod,
    String? note,
    File? proof,
  }) async {
    if (submitting) throw ApiException('طلب الشحن قيد الإرسال.');
    submitting = true;
    notifyListeners();
    try {
      final bytes = await proof?.readAsBytes();
      if (bytes != null && bytes.length > 5 * 1024 * 1024) {
        throw ApiException('الحد الأقصى لحجم الصورة 5 ميجابايت.');
      }
      final formMap = <String, dynamic>{
        'requestId': attempt.requestId(amount, paymentMethod, note ?? '', bytes),
        'amount': amount.toString(),
        'paymentMethod': paymentMethod,
        'note': note ?? '',
        if (bytes != null) 'proof': dio.MultipartFile.fromBytes(bytes, filename: proof?.uri.pathSegments.last),
      };
      final response = await ApiClient.instance.postForm('/api/customer/topup-request', dio.FormData.fromMap(formMap));
      final receipt = response['transaction'];
      if (response['success'] != true || receipt is! Map || receipt['amount'] != amount ||
          receipt['id'] is! String || (receipt['id'] as String).trim().isEmpty) {
        throw ApiException('تعذر تأكيد طلب الشحن. أعد المحاولة بالبيانات نفسها.');
      }
      final status = switch (receipt['status']) {
        'PENDING' => ManualTopupStatus.pending,
        'SUCCESS' => ManualTopupStatus.credited,
        'FAILED' => ManualTopupStatus.rejected,
        _ => throw ApiException('تعذر تأكيد حالة طلب الشحن. أعد المحاولة بالبيانات نفسها.'),
      };
      attempt.complete();
      return status;
    } finally {
      submitting = false;
      notifyListeners();
    }
  }
}
