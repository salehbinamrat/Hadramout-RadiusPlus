import 'package:flutter/foundation.dart';
import '../../core/api/api_client.dart';
import '../../models/invoice.dart';

class InvoiceProvider extends ChangeNotifier {
  List<Invoice> invoices = [];
  bool loading = false;
  String? error;
  bool _loadedOnce = false;

  int _currentPage = 0;
  int _totalPages = 0;
  final _history = <String, Invoice>{};
  Invoice? _oldest;
  Invoice? get nextUnpaid => _oldest;
  bool get hasMore => _currentPage < _totalPages;

  Future<InvoicePage> _fetch(Map<String, dynamic> query) async {
    final res = await ApiClient.instance.get('/api/customer/invoices', query: query);
    final data = res['data'];
    if (res['success'] != true || data is! Map<String, dynamic> || data['invoices'] is! List) {
      throw ApiException('لم يؤكد الخادم قائمة الفواتير.');
    }
    return InvoicePage.fromJson(data);
  }

  Future<Invoice> fetchById(String invoiceId) async {
    final page = await _fetch({'invoiceId': invoiceId});
    for (final row in page.invoices) {
      if (row.id == invoiceId) return row;
    }
    throw ApiException('تعذّر العثور على الفاتورة المحددة. حدّث القائمة.');
  }

  Future<void> loadMore() async {
    if (!hasMore || loading) return;
    await _loadPage(_currentPage + 1);
  }

  Future<void> load({bool force = false}) async {
    if (loading || (_loadedOnce && !force)) return;
    await _loadPage(1);
  }

  Future<void> _loadPage(int number) async {
    loading = true;
    notifyListeners();
    try {
      final page = await _fetch({'page': number, 'limit': 50});
      if (page.page != number) throw ApiException('لم يؤكد الخادم رقم صفحة الفواتير.');
      if (number == 1) _history.clear();
      for (final row in page.invoices) {
        _history[row.id] = row;
      }
      _currentPage = number;
      _totalPages = page.totalPages;
      _oldest = page.oldestOpenInvoice;
      // An older server can still answer correctly for a complete history.
      if (!page.hasOldestField && !hasMore) {
        final open = _history.values.where((row) => row.isOpen).toList()
          ..sort((a, b) {
            final order = a.dueDate.compareTo(b.dueDate);
            return order == 0 ? a.id.compareTo(b.id) : order;
          });
        _oldest = open.isEmpty ? null : open.first;
      }
      final oldest = _oldest;
      invoices = [
        if (oldest != null && oldest.isOpen) oldest,
        ..._history.values.where((row) => row.id != oldest?.id),
      ];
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
