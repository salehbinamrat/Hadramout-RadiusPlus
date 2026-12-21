import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show SessionNotifications;
import 'dart:async';

import 'package:flutter/foundation.dart';

import '../../core/api/api_client.dart';
import '../../models/dashboard_stats.dart';
import '../../models/admin_user.dart';

class DashboardProvider extends ChangeNotifier with SessionNotifications {
  DashboardStats? stats;
  int _generation = 0;
  Timer? _nextRead;
  static const _readDelays = [500, 1500, 2500];

  @override
  void dispose() {
    _generation++;
    _nextRead?.cancel();
    super.dispose();
  }

  // Recheck only the dashboard stats while the shared device reading settles.
  // A new month, refresh or disposal supersedes any outstanding response.
  void _followUp(int generation, Map<String, dynamic> query, bool? running, int index) {
    if (stats?.pendingSessionReads != true || index >= _readDelays.length) return;
    _nextRead = Timer(Duration(milliseconds: _readDelays[index]), () async {
      final res = await _optional(() => ApiClient.instance.get('/api/dashboard/stats', query: query));
      if (generation != _generation || res is! Map<String, dynamic> || res['monthKey'] != query['month']) return;
      stats = DashboardStats.fromJson(res);
      if (running != null) stats!.radiusOnline = running;
      _followUp(generation, query, running, index + 1);
      notifyListeners();
    });
  }

  /// Latest settled invoices, newest first (web "نشاط المدفوعات").
  List<Map<String, dynamic>> payments = const [];

  final panelErrors = <String>{};
  String? _owner;
  int? newCustomerTotal;

  /// Customers registered in the selected month.
  List<Map<String, dynamic>> newCustomers = const [];

  /// Ledger income vs expense for the last six months, oldest first.
  List<Map<String, dynamic>> incomeExpense = const [];

  /// Bank transfers waiting for a staff check; null when the list could not be read.
  int? pendingManualPayments;

  /// `yyyy-MM`, or null for the current month.
  String? month;
  bool loading = false;
  String? error;

  void setMonth(String? value, AdminUser? user) {
    month = value;
    stats = null;
    load(user);
  }

  Future<void> load(AdminUser? user) async {
    _nextRead?.cancel();
    final generation = ++_generation;
    bool can(String permission) => user?.can(permission) == true;
    if (_owner != user?.id || stats == null || !can('dashboard.view')) {
      _owner = user?.id;
      stats = null;
      panelErrors.clear();
      payments = newCustomers = incomeExpense = const [];
      newCustomerTotal = pendingManualPayments = null;
    }
    if (!can('dashboard.view')) {
      stats = null;
      loading = false;
      error = 'لوحة المتابعة غير متاحة لصلاحيات هذا الحساب.';
      notifyListeners();
      return;
    }
    loading = stats == null;
    error = null;
    notifyListeners();
    final now = DateTime.now().toUtc().add(const Duration(hours: 3));
    final key = month ?? '${now.year}-${now.month.toString().padLeft(2, '0')}';
    final q = {'month': key};
    try {
      final results = await Future.wait([
        ApiClient.instance.get('/api/dashboard/stats', query: q),
        user?.isSuperAdmin == true ? _radiusRunning() : Future<bool?>.value(null),
        can('invoices.view') ? _optional(() => ApiClient.instance.get('/api/dashboard/payment-activity', query: {...q, 'limit': 5})) : Future<dynamic>.value(null),
        can('customers.view') ? _optional(() => ApiClient.instance.get('/api/dashboard/new-customers', query: {...q, 'limit': 5})) : Future<dynamic>.value(null),
        can('keuangan.view') ? _optional(() => ApiClient.instance.get('/api/dashboard/analytics', query: {...q, 'type': 'financial'})) : Future<dynamic>.value(null),
        user?.canReviewTransfers == true ? _optional(() => ApiClient.instance.get('/api/manual-payments', query: {'status': 'PENDING', 'limit': 1})) : Future<dynamic>.value(null),
      ]);
      if (generation != _generation) return;
      final res = results[0];
      if (res is! Map<String, dynamic> || (res['monthKey'] != null && res['monthKey'] != key)) {
        throw ApiException('تعذر تأكيد شهر لوحة المتابعة.');
      }
      stats = DashboardStats.fromJson(res);
      final running = results[1] as bool?;
      if (running != null) stats!.radiusOnline = running;
      _followUp(generation, q, running, 0);
      bool matches(dynamic panel, String field) => panel is Map && panel['success'] != false && (panel[field] == null || panel[field] == key);
      payments = matches(results[2], 'monthKey') ? _list(results[2], 'activities') : const [];
      newCustomers = matches(results[3], 'month') ? _list(results[3], 'customers') : const [];
      final analytics = results[4];
      final data = analytics is Map ? analytics['data'] : null;
      final financial = data is Map ? data['financial'] : null;
      incomeExpense = matches(analytics, 'monthKey') ? _list(financial, 'incomeExpense') : const [];
      final manual = results[5];
      pendingManualPayments = pendingReceiptTotal(manual);
      final customers = results[3];
      final total = customers is Map ? customers['count'] : null;
      newCustomerTotal = total is int && total >= newCustomers.length ? total : null;
      panelErrors.clear();
      bool valid(dynamic response, String period, String field) =>
          matches(response, period) && response[field] is List;
      if (can('customers.view') && !valid(customers, 'month', 'customers')) {
        panelErrors.add('المشتركين الجدد');
      }
      if (can('invoices.view') && !valid(results[2], 'monthKey', 'activities')) {
        panelErrors.add('المدفوعات');
      }
      if (can('keuangan.view') && (!matches(analytics, 'monthKey') || financial is! Map || financial['incomeExpense'] is! List)) {
        panelErrors.add('الإيرادات والمصروفات');
      }
      if (user?.canReviewTransfers == true && pendingManualPayments == null) {
        panelErrors.add('الحوالات');
      }
    } on ApiException catch (e) {
      if (generation == _generation) error = e.message;
    } finally {
      if (generation == _generation) {
        loading = false;
        notifyListeners();
      }
    }
  }

  // A page can be shorter than the total, even when there is only one result.
  static int? pendingReceiptTotal(dynamic response) {
    if (response is! Map || response['success'] != true) return null;
    final paging = response['pagination'];
    final total = paging is Map ? paging['total'] : null;
    return total is int && total >= 0 ? total : null;
  }

  static List<Map<String, dynamic>> _list(dynamic res, String key) {
    final v = res is Map ? res[key] : null;
    return v is List ? v.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList() : const [];
  }

  /// Secondary panels: a missing permission or a slow query hides that
  /// panel instead of failing the whole dashboard.
  static Future<dynamic> _optional(Future<dynamic> Function() call) async {
    try {
      return await call();
    } on ApiException catch (_) {
      return null;
    }
  }

  /// The stats endpoint's RADIUS flag was a heuristic ("a session started
  /// in the last hour") that reads offline on any stable network. The
  /// FreeRADIUS status page's endpoint asks systemd for the real service
  /// state, so prefer it. Needs settings.view — returns null (keep the
  /// stats value) for accounts without it or on any failure.
  Future<bool?> _radiusRunning() async {
    try {
      final res = await ApiClient.instance.get('/api/freeradius/status');
      final status = (res is Map) ? res['status'] : null;
      if (status is Map && status['running'] is bool) return status['running'] as bool;
    } on ApiException catch (_) {}
    return null;
  }
}
