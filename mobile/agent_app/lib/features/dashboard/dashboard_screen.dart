import 'dart:async';
import 'package:provider/provider.dart';
import '../auth/auth_provider.dart';
import '../print/print_receipts.dart';
import 'package:flutter/material.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show ResponsiveContainer;

import '../../core/api/api_client.dart';
import '../../core/branding/company_brand.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/widgets/state_views.dart';
import '../../core/widgets/underline_tabs.dart';
import '../vouchers/batch_history.dart';
import '../deposit/deposit_screen.dart';
import '../notifications/notifications_screen.dart';
import 'period_summary.dart';
import 'statement.dart';
import 'promo_carousel.dart';

/// Ringkasan agen: saldo, penjualan dan komisi per periode, stok voucher,
/// akses cepat, dan deposit terakhir — sama dengan dashboard portal web agen.
class DashboardScreen extends StatefulWidget {
  const DashboardScreen({super.key, this.onOpenTab});

  /// Pindah tab di shell: 1 Voucher, 2 Transaksi, 3 Saldo.
  final void Function(int index, {bool generate})? onOpenTab;

  @override
  State<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends State<DashboardScreen> {
  Map<String, dynamic>? _data;
  bool _loading = true;
  String? _error;
  String _period = 'today';
  int _unread = 0;
  bool _receiptsPending = false;
  bool _syncingReceipts = false;

  Future<void> _syncReceipts() async {
    if (_syncingReceipts) return;
    final auth = context.read<AuthProvider>();
    final user = auth.user;
    final api = ApiClient.instance;
    final server = api.baseUrl;
    final generation = api.uploads.generation;
    if (user == null || user.id.isEmpty) return;
    bool current() => mounted && auth.status == AuthStatus.authenticated && identical(user, auth.user) &&
        server == api.baseUrl && generation == api.uploads.generation;
    _syncingReceipts = true;
    var synced = false;
    try {
      synced = await PrintReceipts.instance.retry(printScope(server, user.id), current);
    } catch (_) {
      synced = false;
    } finally {
      _syncingReceipts = false;
      if (current()) setState(() => _receiptsPending = !synced);
    }
  }

  @override
  void initState() {
    super.initState();
    _load();
  }

  int _request = 0;
  Future<void> _load() async {
    if (!mounted) return;
    final request = ++_request;
    final api = ApiClient.instance;
    final account = context.read<AuthProvider>().user;
    final generation = api.uploads.generation;
    final server = api.baseUrl;
    bool current() => mounted && request == _request &&
        identical(account, context.read<AuthProvider>().user) && generation == api.uploads.generation && server == api.baseUrl;
    setState(() {
      _loading = _data == null;
      _error = null;
    });
    try {
      final res = await ApiClient.instance.get('/api/agent/dashboard', query: {'limit': 1, 'recent': 1});
      if (!current()) return;
      unawaited(_syncReceipts());
      setState(() => _data = res is Map ? Map<String, dynamic>.from(res) : null);
      try {
        final n = await ApiClient.instance.get('/api/agent/notifications', query: {'countOnly': true});
        if (current() && n is Map) setState(() => _unread = numOf(Map<String, dynamic>.from(n), 'unreadCount').toInt());
      } on ApiException catch (_) {}
    } on ApiException catch (e) {
      if (current()) setState(() => _error = e.message);
    } finally {
      if (current()) setState(() => _loading = false);
    }
  }

  Future<void> _topUp() async {
    final gateways = (_data?['paymentGateways'] as List?)?.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList() ?? const [];
    final ok = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => DepositScreen(gateways: gateways)));
    if (ok == true) _load();
  }

  Widget _hero(BuildContext context, Map<String, dynamic>? agent, Map<String, dynamic>? stats) {
    final balance = numOf(agent, 'balance');
    final minBalance = numOf(agent, 'minBalance');
    final low = minBalance > 0 && balance < minBalance;
    final primary = context.colors.primary;
    final soft = context.colors.onSurfaceVariant;
    Widget stat(String label, num v) => Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '${v.toInt()}',
            style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: context.colors.onSurface, height: 1.1),
          ),
          const SizedBox(height: 2),
          Text(label, style: TextStyle(fontSize: 12, color: soft)),
        ],
      ),
    );
    Widget gap() => Container(
      width: 1,
      height: 34,
      margin: const EdgeInsets.symmetric(horizontal: Gap.md),
      color: primary.withValues(alpha: 0.18),
    );
    return Container(
      padding: const EdgeInsets.all(Gap.md),
      decoration: BoxDecoration(
        color: Color.alphaBlend(primary.withValues(alpha: 0.10), context.colors.surface),
        border: Border.all(color: primary.withValues(alpha: 0.24)),
        borderRadius: BorderRadius.circular(AppTheme.radiusBrand),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  'رصيد الوكيل',
                  style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: soft),
                ),
              ),
              FilledButton(
                onPressed: _topUp,
                style: FilledButton.styleFrom(
                  minimumSize: const Size(0, 48),
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  textStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                ),
                child: const Text('Top Up', softWrap: false),
              ),
            ],
          ),
          const SizedBox(height: Gap.xs),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              formatCurrency(balance),
              style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700, color: primary, height: 1.15),
            ),
          ),
          if (low)
            Padding(
              padding: const EdgeInsets.only(top: Gap.sm),
              child: Text(
                'أقل من الحد الأدنى للرصيد ${formatCurrency(minBalance)}',
                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: context.tone(Tone.danger)),
              ),
            ),
          const SizedBox(height: Gap.md),
          Divider(height: 1, color: primary.withValues(alpha: 0.18)),
          const SizedBox(height: Gap.md),
          Row(
            children: [
              stat('المخزون', numOf(stats, 'waiting')),
              gap(),
              stat('المنشأة', numOf(stats, 'generated')),
              gap(),
              stat('مستخدم', numOf(stats, 'used')),
            ],
          ),
        ],
      ),
    );
  }

  Widget _row(BuildContext context, String label, String value, {bool big = false, Color? color}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.baseline,
        textBaseline: TextBaseline.alphabetic,
        children: [
          Expanded(
            child: Text(label, style: TextStyle(fontSize: 14, color: context.colors.onSurfaceVariant)),
          ),
          Text(
            value,
            style: TextStyle(fontSize: big ? 22 : 16, fontWeight: FontWeight.w800, color: color),
          ),
        ],
      ),
    );
  }

  Widget _periodCard(BuildContext context, Map<String, dynamic>? stats) {
    final key = _period == 'today'
        ? 'today'
        : _period == 'month'
        ? 'currentMonth'
        : 'allTime';
    final period = AgentPeriodSummary(mapOf(stats, key));
    final details = period.details;
    final notice = period.notice;
    final line = Divider(height: 1, color: context.colors.outlineVariant);
    Widget tile(IconData icon, Tone tone, String label, String value) {
      final c = context.tone(tone);
      return Expanded(
        child: Card(
          child: Padding(
            padding: const EdgeInsets.all(Gap.md),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                RoleIconTile(icon: icon, color: c, size: 34),
                const SizedBox(height: Gap.sm),
                Text(label, style: TextStyle(fontSize: 12, color: context.colors.onSurfaceVariant)),
                const SizedBox(height: 2),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(value, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
                ),
              ],
            ),
          ),
        ),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SectionHeader('إحصائيات المبيعات'),
        UnderlineTabs(
          padding: EdgeInsets.zero,
          options: const [('today', 'اليوم'), ('month', 'هذا الشهر'), ('all', 'الكل')],
          selected: _period,
          onSelected: (v) => setState(() => _period = v),
        ),
        const SizedBox(height: Gap.sm),
        Row(
          children: [
            tile(Icons.confirmation_number_outlined, Tone.violet, 'الكروت المباعة', '${period.count}'),
            const SizedBox(width: Gap.sm),
            tile(Icons.payments_outlined, Tone.primary, 'المبيعات', period.sales),
          ],
        ),
        _row(context, 'عمولة الكروت قبل التوزيع', period.commission, color: context.tone(Tone.success)),
        if (notice.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(bottom: Gap.sm),
            child: Text(notice, style: TextStyle(color: context.tone(Tone.warning))),
          ),
        if (details.isNotEmpty)
          ExpansionTile(
            title: Text('سجلات اليوم ناقصة التسعير (عرض ${details.length} من ${period.incompleteCount})'),
            tilePadding: EdgeInsets.zero,
            expandedCrossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (final text in details)
                Padding(padding: const EdgeInsets.only(bottom: Gap.sm), child: Text(text)),
            ],
          ),
        line,
      ],
    );
  }

  Widget _quick(BuildContext context, IconData icon, Tone tone, String label, VoidCallback? onTap) {
    return Expanded(
      child: Semantics(
        button: true,
        label: label,
        excludeSemantics: true,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(AppTheme.radiusControl),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 2, vertical: Gap.sm),
            child: Column(
              children: [
                RoleIconTile(icon: icon, color: context.tone(tone), size: 40),
                const SizedBox(height: 6),
                Text(
                  label,
                  textAlign: TextAlign.center,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, height: 1.25),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final agent = mapOf(_data, 'agent');
    final stats = mapOf(_data, 'stats');
    final deposits = (_data?['deposits'] as List?)?.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList() ?? const [];
    final recent = (_data?['recentOperations'] as List?)?.whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e)).toList() ?? <Map<String, dynamic>>[];
    final vouchers = (_data?['vouchers'] as List?)?.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList() ?? const [];
    final open = widget.onOpenTab;

    return Scaffold(
      appBar: AppBar(
        leadingWidth: 56,
        leading: const Padding(
          padding: EdgeInsets.only(left: Gap.page),
          child: Center(child: CompanyMark(size: 32)),
        ),
        title: const Text('حضرموت راديوس - الوكيل'),
        actions: [
          IconButton(
            tooltip: 'الإشعارات',
            icon: Badge(
              isLabelVisible: _unread > 0,
              label: Text(_unread > 99 ? '99+' : '$_unread'),
              child: const Icon(Icons.notifications_outlined),
            ),
            onPressed: () async {
              await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const NotificationsScreen()));
              _load();
            },
          ),
        ],
      ),
      body: DataStateView(
        loading: _loading,
        error: _error,
        isEmpty: false,
        emptyIcon: Icons.dashboard_outlined,
        emptyMessage: '',
        onRetry: _load,
        child: RefreshIndicator(
          onRefresh: _load,
          child: ResponsiveContainer(
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: EdgeInsets.fromLTRB(Gap.page, Gap.sm, Gap.page, listBottomPadding(context)),
              children: [
                Text(
                  'مرحبًا، ${str(agent, 'name') ?? 'الوكيل'}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700, height: 1.25),
                ),
                const SizedBox(height: 2),
                Text('إدارة الكروت والمعاملات والرصيد الخاص بك.', style: TextStyle(fontSize: 12, color: context.colors.onSurfaceVariant)),
                const SizedBox(height: Gap.md),
                _hero(context, agent, stats),
                if (_receiptsPending)
                  ListTile(
                    leading: const Icon(Icons.sync_problem),
                    title: const Text('تعذّر تأكيد نتائج الطباعة'),
                    subtitle: const Text('اضغط لإعادة المزامنة دون طباعة أي كرت.'),
                    onTap: _syncReceipts,
                  ),
                ListTile(
                  leading: const Icon(Icons.receipt_long_outlined),
                  title: const Text('كشف الحساب والمبيعات'),
                  trailing: const Icon(Icons.chevron_left),
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const AgentStatement())),
                ),
                if (numOf(agent,'balanceReserved') > 0 || numOf(agent,'creditReserved') > 0)
                  ListTile(leading: const Icon(Icons.lock_clock_outlined),
                    title: Text("المحجوز من الرصيد ${formatCurrency(numOf(agent,'balanceReserved'))}"),
                    subtitle: Text("المحجوز من الائتمان ${formatCurrency(numOf(agent,'creditReserved'))}")),
                if (numOf(agent, 'creditLimit') > 0)
                  ListTile(
                    leading: const Icon(Icons.credit_score_outlined),
                    title: Text("المديونية ${formatCurrency(numOf(agent, 'creditUsed'))}"),
                    subtitle: Text("الائتمان المتاح ${formatCurrency(numOf(agent, 'availableCredit'))} من ${formatCurrency(numOf(agent, 'creditLimit'))}"),
                  ),
                const SizedBox(height: Gap.md),
                const SectionHeader('إجراءات سريعة'),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: Gap.xs, vertical: Gap.xs),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        _quick(context, Icons.add_circle_outline_rounded, Tone.primary, 'إنشاء كروت', () => open?.call(1, generate: true)),
                        _quick(context, Icons.receipt_long_rounded, Tone.violet, 'سجل المبيعات', () => open?.call(2)),
                        _quick(context, Icons.account_balance_wallet_outlined, Tone.success, 'شحن الرصيد', _topUp),
                        _quick(context, Icons.print_outlined, Tone.warning, 'طباعة الكروت', () => open?.call(1)),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: Gap.lg),
                _periodCard(context, stats),
                const SizedBox(height: Gap.md),
                SectionHeader('آخر العمليات', action: 'دفعات الإصدار', onAction: () =>
                  Navigator.of(context).push(MaterialPageRoute(builder: (_) => const BatchHistory()))),
                for (final event in recent)
                  ListTile(
                    leading: Icon(event['kind'] == 'print' ? Icons.print_outlined : Icons.confirmation_number_outlined),
                    title: Text(operationTitle(event)),
                    subtitle: Text(formatDateTimeOrNull(dateOf(event, 'createdAt')) ?? ''),
                    trailing: Text(operationAmount(event)),
                  ),
                if (vouchers.isNotEmpty) ...[
                  const SizedBox(height: Gap.md),
                  SectionHeader('أحدث الكروت', action: 'عرض الكل', onAction: () => open?.call(1)),
                  for (final voucher in vouchers)
                    EntityTile(
                      icon: Icons.confirmation_number_outlined,
                      tone: Tone.primary,
                      title: str(voucher, 'code') ?? 'الكروت',
                      subtitle: str(voucher, 'profileName'),
                      trailing: StatusPill.status(str(voucher, 'status') ?? '-'),
                      onTap: () => open?.call(1),
                    ),
                ],
                const PromoCarousel(),
                const SizedBox(height: Gap.lg),
                const SectionHeader('آخر إيداع'),
                if (deposits.isEmpty)
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(Gap.lg),
                      child: Center(
                        child: Text('لا يوجد deposit.', style: TextStyle(color: context.colors.onSurfaceVariant)),
                      ),
                    ),
                  )
                else
                  for (final d in deposits) ...[
                    EntityTile(
                      icon: Icons.account_balance_wallet_outlined,
                      tone: Tone.primary,
                      title: formatCurrency(numOf(d, 'amount')),
                      subtitle: formatDateTimeOrNull(dateOf(d, 'createdAt')),
                      trailing: StatusPill.status(str(d, 'status') ?? '-'),
                    ),
                    const SizedBox(height: Gap.sm),
                  ],
                const SizedBox(height: Gap.sm),
                Text(
                  'يُضاف الرصيد تلقائيًا بعد إتمام السداد أو اعتماد الإدارة.',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 12, color: context.colors.outline),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
