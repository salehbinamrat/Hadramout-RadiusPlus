import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show SessionNotifications;
import 'package:flutter/foundation.dart';

import '../../core/api/api_client.dart';
import '../../models/invoice.dart';

class InvoiceProvider extends ChangeNotifier with SessionNotifications {
  List<Invoice> invoices = [];
  InvoiceStats? stats;
  bool loading = false;
  bool loadingMore = false;
  String? error;
  String search = '';
  String status = 'UNPAID'; // UNPAID | PAID | all
  int page = 1;
  int totalPages = 1;
  String? _snapshot;
  String? _after;
  int _request = 0;

  @override
  void dispose() {
    _request++;
    super.dispose();
  }

  Future<void> load({bool reset = true}) async {
    if (!reset && (loading || loadingMore || page >= totalPages)) return;
    final current = ++_request;
    final target = reset ? 1 : page + 1;
    if (reset) {
      loadingMore = false;
      _snapshot = null;
      _after = null;
      invoices = [];
      stats = null;
      page = 1;
      loading = true;
    } else {
      loadingMore = true;
    }
    error = null;
    notifyListeners();
    try {
      final res = await ApiClient.instance.get('/api/invoices', query: {'page': target,
        if (_snapshot != null) 'snapshot': _snapshot, if (_after != null) 'after': _after, 'limit': 30, 'status': status, if (search.isNotEmpty) 'search': search});
      if (current != _request) return;
      if (res is! Map<String, dynamic> || res['invoices'] is! List) throw ApiException('تعذّر التحقق من الفواتير.');
      {
        final list = (res['invoices'] as List? ?? []).map((e) => Invoice.fromJson(e as Map<String, dynamic>)).toList();
        totalPages = res['totalPages'] is num ? (res['totalPages'] as num).toInt() : 1;
        if (res['stats'] is Map) {
          stats = InvoiceStats.fromJson((res['stats'] as Map).cast<String, dynamic>());
        }
        _snapshot = res['snapshot'] as String?;
        _after = res['nextCursor'] as String?;
        page = target;
        invoices = reset ? list : [...invoices, ...list];
      }
    } on ApiException catch (e) {
      if (current == _request) error = e.message;
    } finally {
      if (current == _request) {
        loading = false;
        loadingMore = false;
        notifyListeners();
      }
    }
  }

  Future<void> loadMore() async {
    if (loadingMore || page >= totalPages) return;
    await load(reset: false);
  }

  void setSearch(String q) {
    search = q;
    load();
  }

  void setStatus(String s) {
    status = s;
    load();
  }

  Future<void> markPaid(String invoiceId) async {
    await ApiClient.instance.put('/api/invoices', data: {'id': invoiceId, 'status': 'PAID'});
    await load();
  }
}
