import 'dart:async';

import 'package:flutter/foundation.dart';
import '../../core/api/api_client.dart';
import '../../models/invoice.dart';

class InvoiceProvider extends ChangeNotifier {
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
  Invoice? get nextUnpaid => invoices.isNotEmpty && invoices.first.isPayable ? invoices.first : null;

  Future<InvoicePage> _fetchPage(int page, {bool unpaid = false}) async {
    final res = await ApiClient.instance.get('/api/customer/invoices', query: {
      'page': page,
      'limit': 50,
      if (unpaid) 'status': 'unpaid',
    });
    final data = res['data'];
    if (res['success'] != true || data is! Map<String, dynamic> || data['invoices'] is! List || data['pagination'] is! Map) {
      throw ApiException('لم يؤكد الخادم قائمة الفواتير.');
    }
    final result = InvoicePage.fromJson(data);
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
    return result.where((i) => i.isPayable).toList();
  }

  List<Invoice> _merge(Iterable<Invoice> records) {
    final unique = {for (final i in records) i.id: i};
    final unpaid = unique.values.where((i) => i.isPayable).toList()
      ..sort((a, b) => a.dueDate.compareTo(b.dueDate));
    return [...unpaid, ...unique.values.where((i) => !i.isPayable)];
  }

  Future<void> load({bool force = false}) async {
    if (loading || (_loadedOnce && !force)) return;
    _generation++;
    loading = true;
    loadingMore = false;
    historyError = null;
    notifyListeners();
    try {
      final (unpaid, history) = await (_outstanding(), _fetchPage(1)).wait;
      invoices = _merge([...unpaid, ...history.invoices]);
      _historyPage = history.page;
      _historyPages = history.totalPages;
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
      invoices = _merge([...invoices, ...history.invoices]);
      _historyPage = history.page;
      _historyPages = history.totalPages;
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
