import 'package:flutter/foundation.dart';
import '../../core/api/api_client.dart';
import '../../models/invoice.dart';

class InvoiceProvider extends ChangeNotifier {
  List<Invoice> invoices = [];
  bool loading = false;
  String? error;
  bool _loadedOnce = false;

  Invoice? get nextUnpaid {
    final unpaid = invoices.where((i) => i.isPayable).toList()
      ..sort((a, b) => a.dueDate.compareTo(b.dueDate));
    return unpaid.isEmpty ? null : unpaid.first;
  }

  Future<void> load({bool force = false}) async {
    if (loading || (_loadedOnce && !force)) return;
    loading = true;
    notifyListeners();
    try {
      final res = await ApiClient.instance.get('/api/customer/invoices', query: {'page': 1, 'limit': 50});
      if (res['success'] != true || res['data'] is! Map<String, dynamic> || (res['data'] as Map<String, dynamic>)['invoices'] is! List) {
        throw ApiException('لم يؤكد الخادم قائمة الفواتير.');
      }
      final data = res['data'] as Map<String, dynamic>;
      final page = InvoicePage.fromJson(data);
      invoices = page.invoices;
      _loadedOnce = true;
      error = null;
    } on ApiException catch (e) {
      error = e.message;
    } catch (_) {
      error = 'تعذر قراءة بيانات الفواتير.';
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  /// The invoice's payment token, which /api/payment/create needs as proof
  /// that this customer may pay this invoice.
  Future<String> requestPaymentToken(String invoiceId) async {
    final res = await ApiClient.instance.get('/api/customer/invoices/payment', query: {'invoiceId': invoiceId});
    final token = res['paymentToken']?.toString();
    if (token != null && token.isNotEmpty) return token;
    // Older servers only return the /pay/{token} link.
    final segs = Uri.tryParse(res['paymentLink']?.toString() ?? '')?.pathSegments ?? const [];
    final i = segs.indexOf('pay');
    if (i >= 0 && i + 1 < segs.length) return segs[i + 1];
    throw ApiException('هذه الفاتورة غير جاهزة للدفع بعد. حاول بعد قليل أو تواصل مع الإدارة.');
  }
}
