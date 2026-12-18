import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/widgets/state_views.dart';
import '../pppoe/pppoe_detail_screen.dart';
import 'suspend_request_provider.dart';
import '../../core/guides/guides.dart';

/// Customer-initiated temporary suspensions (e.g. holiday hold). Approving
/// sets the account to "stopped" from the start date; the existing cron
/// restores it at the end date.
class SuspendRequestListScreen extends StatelessWidget {
  const SuspendRequestListScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider(create: (_) => SuspendRequestProvider()..load(), child: const _View());
  }
}

class _View extends StatelessWidget {
  const _View();

  Future<void> _decide(BuildContext context, SuspendRequestProvider provider, Map<String, dynamic> r, String action, {bool fromSheet = false}) async {
    final approve = action == 'APPROVE';
    final notes = await askReason(
      context,
      title: approve ? 'اعتماد الإيقاف' : 'رفض الإيقاف',
      label: 'ملاحظة الإدارة',
      confirmLabel: approve ? 'اعتماد' : 'رفض',
      required: !approve,
      destructive: !approve,
    );
    if (notes == null || !context.mounted) return;
    final done = await runAction(
      context,
      () => provider.decide(r['id'].toString(), action, adminNotes: notes),
      success: approve ? 'تمت الموافقة على الطلب.' : 'تم رفض الطلب.',
    );
    if (done && fromSheet && context.mounted) Navigator.pop(context);
  }

  String _period(Map<String, dynamic> r) {
    final s = dateOf(r, 'startDate');
    final e = dateOf(r, 'endDate');
    if (s == null || e == null) return '-';
    return '${formatDate(s)} – ${formatDate(e)} (${e.difference(s).inDays + 1} يوم)';
  }

  void _open(BuildContext context, Map<String, dynamic> r) {
    final provider = context.read<SuspendRequestProvider>();
    final user = mapOf(r, 'user');
    final status = str(r, 'status') ?? 'PENDING';
    showDetailSheet(
      context,
      header: DetailHeader(
        icon: Icons.pause_circle_outline_rounded,
        tone: statusTone(status),
        title: str(user, 'name') ?? '-',
        subtitle: [str(user, 'customerId'), str(user, 'username')].whereType<String>().join(' · '),
        status: StatusPill.status(status),
      ),
      sections: [
        DetailSection(
          title: 'الطلب',
          rows: [InfoRow('الفترة', _period(r)), InfoRow('السبب', str(r, 'reason')), InfoRow('قُدّم الطلب', formatDateTimeOrNull(dateOf(r, 'requestedAt')))],
        ),
        DetailSection(
          title: 'القرار',
          rows: [
            InfoRow('بواسطة', str(r, 'approvedBy')),
            InfoRow('في', formatDateTimeOrNull(dateOf(r, 'approvedAt'))),
            InfoRow('ملاحظات الإدارة', str(r, 'adminNotes')),
          ],
        ),
        DetailSection(
          title: 'المشترك',
          rows: [
            InfoRow('الهاتف', str(user, 'phone'), copyable: true),
            InfoRow('حالة الحساب', statusLabel(str(user, 'status') ?? '')),
            InfoRow(
              'فتح تفاصيل المشترك',
              user?['id'] == null ? null : 'عرض',
              onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => PppoeDetailScreen(userId: user!['id'].toString()))),
            ),
          ],
        ),
      ],
      actions: status != 'PENDING'
          ? null
          : (sheet) => [
              ActionSpec('اعتماد', Icons.check_rounded, () => _decide(sheet, provider, r, 'APPROVE', fromSheet: true), kind: ActionKind.success),
              ActionSpec('رفض', Icons.close_rounded, () => _decide(sheet, provider, r, 'REJECT', fromSheet: true), kind: ActionKind.danger),
            ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = context.watch<SuspendRequestProvider>();
    return Scaffold(
      appBar: AppBar(title: const Text('طلبات التعليق'), actions: const [GuideAction()]),
      body: Column(
        children: [
          FilterChipRow(
            options: const [('PENDING', 'قيد الانتظار'), ('APPROVED', 'معتمد'), ('REJECTED', 'مرفوض'), ('all', 'الكل')],
            selected: p.status,
            onSelected: p.setStatus,
          ),
          Expanded(
            child: DataStateView(
              loading: p.loading,
              error: p.error,
              onRetry: p.load,
              isEmpty: p.requests.isEmpty,
              emptyIcon: Icons.pause_circle_outline_rounded,
              emptyMessage: 'لا توجد طلبات في هذه الحالة',
              emptyHint: 'يرسل المشتركون طلبات الإيقاف المؤقت من تطبيق المشترك.',
              child: RefreshableList(
                onRefresh: p.load,
                itemCount: p.requests.length,
                itemBuilder: (context, i) {
                  final r = p.requests[i];
                  final user = mapOf(r, 'user');
                  final status = str(r, 'status') ?? 'PENDING';
                  return EntityTile(
                    icon: Icons.pause_circle_outline_rounded,
                    tone: statusTone(status),
                    title: str(user, 'name') ?? '-',
                    subtitle: _period(r),
                    meta: str(r, 'reason'),
                    trailing: StatusPill.status(status),
                    onTap: () => _open(context, r),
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
