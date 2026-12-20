import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show SessionNotifications;
import 'package:flutter/foundation.dart';

import '../../core/api/api_client.dart';
import '../../models/pppoe_user.dart';
import 'online_status.dart';

class PppoeProvider extends ChangeNotifier with SessionNotifications {
  List<PppoeUser> users = [];
  bool loading = false;
  bool loadingMore = false;
  String? error;
  String search = '';
  String? statusFilter; // null = default (excludes stop/pending/rejected)
  String? installerFilter; // null = all, 'none' = no installer yet, else an installer id
  int page = 1;
  int totalPages = 1;
  int total = 0;
  int _version = 0;
  Map<String, int> invoiceCounts = {};

  @override
  void dispose() {
    _version++;
    super.dispose();
  }

  Future<void> load({bool reset = true}) async {
    if (!reset && (loadingMore || loading || page >= totalPages)) return;
    final version = ++_version;
    final requested = reset ? 1 : page + 1;
    final debt = statusFilter == 'unpaid';
    if (reset) {
      page = 1;
      total = 0;
      totalPages = 1;
      users = [];
      invoiceCounts = {};
    }
    loading = reset;
    loadingMore = !reset;
    error = null;
    notifyListeners();
    try {
      final res = await ApiClient.instance.get(
        '/api/pppoe/users',
        query: {
          'page': requested, 'limit': 30,
          if (search.isNotEmpty) 'search': search,
          if (debt) 'paymentStatus': 'unpaid',
          if (debt) 'includeDebt': 1,
          if (statusFilter != null && !debt) 'status': statusFilter,
          if (installerFilter != null) 'installerId': installerFilter,
        },
      );
      if (version != _version) return;
      if (res is! Map || res['users'] is! List || res['success'] == false) throw ApiException('تعذّر تحميل المشتركين.');
      final list = (res['users'] as List).map((e) => PppoeUser.fromJson(e as Map<String, dynamic>)).toList();
      if (debt) {
        final counts = res['invoiceCounts'];
        if (counts is! Map || list.any((u) => counts[u.id] is! int || counts[u.id] < 1)) {
          throw ApiException('تعذّر تأكيد مرشّح المديونية من الخادم.');
        }
        invoiceCounts.addAll({for (final u in list) u.id: counts[u.id] as int});
      }
      total = res['total'] is num ? (res['total'] as num).toInt() : 0;
      totalPages = res['totalPages'] is num ? (res['totalPages'] as num).toInt() : 1;
      page = requested;
      users = [...users, ...list];
      _applyOnline(list);
    } catch (e) {
      if (version == _version) error = e is ApiException ? e.message : 'تعذّر تحميل المشتركين.';
    } finally {
      if (version == _version) {
        loading = false;
        loadingMore = false;
        notifyListeners();
      }
    }
  }

  Future<void> _applyOnline(List<PppoeUser> subset) async {
    final version = _version;
    final online = await fetchOnlineUsernames(subset.where((u) => u.status != 'stop').map((u) => u.username));
    if (online == null || version != _version) return;
    for (final u in subset) {
      u.isOnline = u.status != 'stop' && online.contains(u.username);
    }
    notifyListeners();
  }

  /// Re-checks online state for every loaded row (polled by the list
  /// screen while it's visible, like the web list).
  Future<void> refreshOnline() => _applyOnline(users);

  Future<void> loadMore() async {
    await load(reset: false);
  }

  void setSearch(String q) {
    search = q;
    load();
  }

  void setInstallerFilter(String? installerId) {
    installerFilter = installerId;
    load();
  }

  void setStatusFilter(String? status) {
    statusFilter = status;
    load();
  }
}
