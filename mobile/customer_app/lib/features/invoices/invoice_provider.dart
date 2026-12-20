import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show SessionNotifications;
import 'package:flutter/foundation.dart';
import '../../core/api/api_client.dart';
import '../../models/invoice.dart';

class InvoiceProvider extends ChangeNotifier with SessionNotifications {
  List<Invoice> invoices = [];
  bool loading = false;
  String? error;
  bool _loadedOnce = false;

  int _historyPage = 0;
  int _historyPages = 0;
  bool loadingMore = false;
  String? historyError;
  int _generation = 0;

  bool get hasMoreHistory => _historyPage < _historyPages;
  bool get hasMore => hasMoreHistory;
  Future<void> loadMore() => loadMoreHistory();
  Invoice? get nextUnpaid => invoices.isNotEmpty && invoices.first.isOpen ? invoices.first : null;

  Future<InvoicePage> _fetch(Map<String, dynamic> query) async {
    final res = await ApiClient.instance.get('/api/customer/invoices', query: query);
    final data = res['data'];
    if (res['success'] != true || data is! Map<String, dynamic> || data['invoices'] is! List || data['pagination'] is! Map) {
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

  Future<InvoicePage> _fetchPage(int page, {bool unpaid = false}) async {
    final result = await _fetch({
      'page': page,
      'limit': 50,
      if (unpaid) 'status': 'unpaid',
    });
    if (result.page != page || result.totalPages < 0 || result.invoices.any((i) => i.id.isEmpty)) {
      throw ApiException('تعذر التحقق من صفحة الفواتير.');
    }
    return result;
  }

  // The API sorts newest first. Outstanding invoices must remain visible even
  // when the customer has not opened any of the older history pages.
  Future<List<Invoice>> _outstanding() async {
    final first = await _fetchPage(1, unpaid: true);
    final result = [...first.invoices];
    for (var page = 2; page <= first.totalPages; page++) {
      result.addAll((await _fetchPage(page, unpaid: true)).invoices);
    }
    return result.where((i) => i.isOpen).toList();
  }

  void _applyPage(InvoicePage page, Iterable<Invoice> previous) {
    final oldest = page.oldestOpenInvoice;
    final unique = {
      for (final invoice in previous) invoice.id: invoice,
      for (final invoice in page.invoices) invoice.id: invoice,
    };
    // Pin the server's oldest debt even when a transfer prevents another payment.
    // A null oldestOpenInvoice explicitly clears debts left over from older pages.
    if (page.hasOldestField && oldest == null) unique.removeWhere((_, invoice) => invoice.isOpen);
    if (oldest != null && oldest.isOpen) unique.remove(oldest.id);
    final open = unique.values.where((i) => i.isOpen).toList()
      ..sort((a, b) {
        final order = a.dueDate.compareTo(b.dueDate);
        return order == 0 ? a.id.compareTo(b.id) : order;
      });
    invoices = [
      if (oldest != null && oldest.isOpen) oldest,
      ...open,
      ...unique.values.where((i) => !i.isOpen),
    ];
    _historyPage = page.page;
    _historyPages = page.totalPages;
  }

  Future<void> load({bool force = false}) async {
    if (loading || (_loadedOnce && !force)) return;
    _generation++;
    loading = true;
    loadingMore = false;
    historyError = null;
    notifyListeners();
    try {
      final history = await _fetchPage(1);
      final moreDebtPossible = history.totalPages > 1 && (!history.hasOldestField || history.oldestOpenInvoice != null);
      final unpaid = moreDebtPossible ? await _outstanding() : const <Invoice>[];
      _applyPage(history, unpaid);
      _loadedOnce = true;
      error = null;
    } catch (e) {
      error = e is ApiException ? e.message : 'تعذر قراءة بيانات الفواتير.';
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  Future<void> loadMoreHistory() async {
    if (loading || loadingMore || !hasMoreHistory) return;
    final generation = _generation;
    loadingMore = true;
    historyError = null;
    notifyListeners();
    try {
      final history = await _fetchPage(_historyPage + 1);
      if (_generation != generation) return;
      _applyPage(history, invoices);
    } catch (_) {
      if (_generation == generation) historyError = 'تعذر تحميل بقية السجل. أعد المحاولة.';
    } finally {
      if (_generation == generation) {
        loadingMore = false;
        notifyListeners();
      }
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
