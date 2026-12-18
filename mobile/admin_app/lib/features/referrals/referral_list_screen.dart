import 'package:flutter/material.dart';

import '../../core/crud/paging.dart';
import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/widgets/state_views.dart';
import '../pppoe/pppoe_detail_screen.dart';
import '../../core/guides/guides.dart';

class ReferralListScreen extends StatefulWidget {
  const ReferralListScreen({super.key});

  @override
  State<ReferralListScreen> createState() => _ReferralListScreenState();
}

class _ReferralListScreenState extends State<ReferralListScreen> {
  List<Map<String, dynamic>> _rewards = [];
  Map<String, dynamic>? _stats;
  bool _loading = true;
  String? _error;
  String _status = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = _rewards.isEmpty;
      _error = null;
    });
    try {
      _rewards = await fetchAllPages(
        '/api/admin/referrals',
        listKey: 'rewards',
        pageSize: 200,
        query: {if (_status.isNotEmpty) 'status': _status},
        onFirst: (res) => _stats = res is Map<String, dynamic> ? mapOf(res, 'stats') : null,
      );
    } on ApiException catch (e) {
      _error = e.message;
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _openCustomer(String? id) {
    if (id == null) return;
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => PppoeDetailScreen(userId: id)));
  }

  void _open(Map<String, dynamic> r) {
    final referrer = mapOf(r, 'referrer');
    final referred = mapOf(r, 'referred');
    final status = str(r, 'status') ?? 'PENDING';
    showDetailSheet(
      context,
      header: DetailHeader(
        icon: Icons.card_giftcard_rounded,
        tone: statusTone(status),
        title: '${str(referrer, 'name') ?? '-'} → ${str(referred, 'name') ?? '-'}',
        subtitle: str(r, 'type') == 'FIRST_PAYMENT' ? 'مكافأة عند أول دفعة' : 'مكافأة عند التسجيل',
        status: StatusPill.status(status),
        figureLabel: 'المكافأة',
        figure: formatCurrency(numOf(r, 'amount')),
      ),
      sections: [
        DetailSection(
          title: 'صاحب الدعوة',
          rows: [
            InfoRow('الاسم', str(referrer, 'name'), onTap: () => _openCustomer(str(referrer, 'id'))),
            InfoRow('Username', str(referrer, 'username')),
            InfoRow('رمز الإحالة', str(referrer, 'referralCode'), copyable: true),
            InfoRow('الهاتف', str(referrer, 'phone'), copyable: true),
          ],
        ),
        DetailSection(
          title: 'المشترك الجديد',
          rows: [
            InfoRow('الاسم', str(referred, 'name'), onTap: () => _openCustomer(str(referred, 'id'))),
            InfoRow('Username', str(referred, 'username')),
            InfoRow('تاريخ الانضمام', formatDateOrNull(dateOf(referred, 'createdAt'))),
          ],
        ),
        DetailSection(
          title: 'المكافأة',
          rows: [InfoRow('تاريخ الإنشاء', formatDateTimeOrNull(dateOf(r, 'createdAt'))), InfoRow('تم الصرف', formatDateTimeOrNull(dateOf(r, 'creditedAt')))],
        ),
      ],
      actions: status != 'PENDING'
          ? null
          : (sheet) => [
              ActionSpec('تحويل إلى الرصيد', Icons.savings_rounded, () => _act(sheet, r, 'credit'), kind: ActionKind.success),
              ActionSpec('إلغاء', Icons.block_rounded, () => _act(sheet, r, 'expire'), kind: ActionKind.danger),
            ],
    );
  }

  Future<void> _act(BuildContext sheet, Map<String, dynamic> r, String action) async {
    final credit = action == 'credit';
    final ok = await confirmAction(
      sheet,
      title: credit ? 'صرف المكافأة؟' : 'إلغاء المكافأة؟',
      message: credit
          ? 'سيُضاف مبلغ ${formatCurrency(numOf(r, 'amount'))} إلى رصيد ${str(mapOf(r, 'referrer'), 'name') ?? 'المُحيل'} ويُسجل في المالية.'
          : 'سيتم تعليم هذه المكافأة كمنتهية الصلاحية ولن يمكن صرفها.',
      confirmLabel: credit ? 'صرف' : 'إلغاء المكافأة',
      destructive: !credit,
    );
    if (!ok || !sheet.mounted) return;
    final done = await runAction(
      sheet,
      () => ApiClient.instance.post('/api/admin/referrals/${r['id']}', data: {'action': action}),
      success: credit ? 'تم صرف المكافأة.' : 'تم إلغاء المكافأة.',
    );
    if (done) {
      if (sheet.mounted) Navigator.pop(sheet);
      _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = _stats;
    return Scaffold(
      appBar: AppBar(title: const Text('دعوة الأصدقاء'), actions: const [GuideAction()]),
      body: Column(
        children: [
          if (s != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(Gap.page, Gap.sm, Gap.page, 0),
              child: Card(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: Gap.lg, vertical: Gap.md),
                  child: Row(
                    children: [
                      Expanded(
                        child: LabeledFigure(
                          label: 'المكافآت المصروفة',
                          value: formatCurrency(numOf(s, 'totalCredited')),
                          color: context.tone(Tone.success),
                          valueSize: 16,
                        ),
                      ),
                      Container(width: 1, height: 36, color: context.colors.outlineVariant),
                      const SizedBox(width: Gap.lg),
                      Expanded(
                        child: LabeledFigure(label: 'المشتركون عبر دعوة الأصدقاء', value: '${numOf(s, 'referredUsers')}', valueSize: 16),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          FilterChipRow(
            options: const [('', 'الكل'), ('PENDING', 'قيد الانتظار'), ('CREDITED', 'تم الصرف'), ('EXPIRED', 'منتهي الصلاحية')],
            selected: _status,
            onSelected: (v) {
              setState(() {
                _status = v;
                _rewards = [];
              });
              _load();
            },
          ),
          Expanded(
            child: DataStateView(
              loading: _loading,
              error: _error,
              onRetry: _load,
              isEmpty: _rewards.isEmpty,
              emptyIcon: Icons.card_giftcard_outlined,
              emptyMessage: 'لا توجد مكافآت إحالة',
              emptyHint: 'تظهر المكافآت عند تسجيل مشترك جديد باستخدام رمز إحالة من مشترك حالي.',
              child: RefreshableList(
                onRefresh: _load,
                itemCount: _rewards.length,
                itemBuilder: (context, i) {
                  final r = _rewards[i];
                  final status = str(r, 'status') ?? 'PENDING';
                  return EntityTile(
                    icon: Icons.card_giftcard_rounded,
                    tone: statusTone(status),
                    title: str(mapOf(r, 'referrer'), 'name') ?? '-',
                    subtitle: 'دعا ${str(mapOf(r, 'referred'), 'name') ?? '-'}',
                    meta: formatDateOrNull(dateOf(r, 'createdAt')),
                    trailing: AmountTrailing(amount: formatCurrency(numOf(r, 'amount')), pill: StatusPill.status(status)),
                    onTap: () => _open(r),
                  );
                },
              ),
            ),
          ),
        ],
      ),
    );
  }
}
