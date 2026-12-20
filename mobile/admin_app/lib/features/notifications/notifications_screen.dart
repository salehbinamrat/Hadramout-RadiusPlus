import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/widgets/state_views.dart';
import '../activity_log/activity_log_screen.dart';
import '../auth/auth_provider.dart';
import '../resources/network_resources.dart';
import '../../models/admin_user.dart';
import '../agents/agent_deposit_list_screen.dart';
import '../../core/crud/crud_list_screen.dart';
import '../resources/hotspot_resources.dart';
import '../approvals/approval_list_screen.dart';
import '../invoices/invoice_list_screen.dart';
import '../invoices/invoice_provider.dart';
import '../manual_payments/manual_payment_list_screen.dart';
import '../pppoe/pppoe_detail_screen.dart';
import '../pppoe/pppoe_list_screen.dart';
import '../pppoe/pppoe_provider.dart';
import '../registrations/registration_list_screen.dart';
import '../sessions/session_list_screen.dart';
import 'notifications_provider.dart';
import '../../core/guides/guides.dart';

const _typeIcons = <String, IconData>{
  'invoice_overdue': Icons.receipt_long_rounded,
  'invoice_generated': Icons.description_rounded,
  'new_registration': Icons.person_add_alt_1_rounded,
  'technician_registration_pending': Icons.how_to_reg_rounded,
  'payment_received': Icons.payments_rounded,
  'manual_payment_submitted': Icons.receipt_rounded,
  'manual_payment_approved': Icons.task_alt_rounded,
  'manual_payment_rejected': Icons.cancel_outlined,
  'agent_deposit_approved': Icons.account_balance_wallet_rounded,
  'agent_deposit_rejected': Icons.account_balance_wallet_outlined,
  'ticket_reply': Icons.forum_rounded,
  'user_expired': Icons.event_busy_rounded,
  'system_alert': Icons.warning_amber_rounded,
};

Tone _typeTone(String type) {
  if (type.contains('rejected') || type == 'user_expired' || type == 'system_alert') return Tone.danger;
  if (type.contains('overdue')) return Tone.warning;
  if (type.contains('payment') || type.contains('approved')) return Tone.success;
  if (type.contains('registration')) return Tone.accent;
  return Tone.primary;
}

Widget? _screenFor(Uri uri) {
  final p = uri.path;
  final q = uri.queryParameters;
  if (p == '/admin/manual-payments') return const ManualPaymentListScreen();
  if (p == '/admin/network/routers') return CrudListScreen(config: routersConfig());
  if (p == '/admin/hotspot/voucher') return CrudListScreen(config: vouchersConfig());
  if (p == '/admin/session' || p == '/admin/sessions' || p == '/admin/sessions/pppoe') return const SessionListScreen();
  if (p == '/admin/sessions/hotspot') return const SessionListScreen(hotspot: true);
  if (p == '/admin/hotspot/agent/deposits') return const AgentDepositListScreen();
  if (p == '/admin/hotspot/agent') return CrudListScreen(config: agentsConfig());
  if (p == '/admin/pppoe/registrations') return const RegistrationListScreen();
  if (p == '/admin/pppoe/approvals') return const ApprovalListScreen();
  if (p == '/admin/logs/activity') return const ActivityLogScreen();
  if (p == '/admin/pppoe/users' && q['id'] != null) return PppoeDetailScreen(userId: q['id']!);
  if (p == '/admin/pppoe/users') {
    return ChangeNotifierProvider(create: (_) => PppoeProvider()..search = q['search'] ?? '', child: const PppoeListScreen());
  }
  if (p == '/admin/invoices') {
    final status = q['status']?.toUpperCase();
    return ChangeNotifierProvider(
      create: (_) => InvoiceProvider()
        ..search = q['search'] ?? q['invoiceNumber'] ?? ''
        ..status = switch (status) { 'PAID' => 'PAID', 'UNPAID' => 'UNPAID', _ => 'all' },
      child: const InvoiceListScreen(),
    );
  }
  return null;
}

void openAdminNotificationLink(BuildContext context, String link) {
  final user = context.read<AuthProvider>().user;
  final uri = Uri.tryParse(link);
  final reason = adminLinkReason(user, uri != null && !uri.hasScheme && !uri.hasAuthority ? uri.path : '');
  if (reason != null || uri == null) {
    showToast(context, reason ?? 'رابط غير صالح.');
    return;
  }
  final screen = _screenFor(uri);
  if (screen != null) Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
}

class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && context.read<AuthProvider>().user?.isSuperAdmin == true) {
        context.read<NotificationsProvider>().load();
      }
    });
  }

  void _open(Map<String, dynamic> n) {
    final user = context.read<AuthProvider>().user;
    if (user?.can('notifications.manage') == true) context.read<NotificationsProvider>().markRead(n['id'].toString());
    final link = str(n, 'link');
    if (link == null) return;
    openAdminNotificationLink(context, link);
  }

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AuthProvider>().user;
    if (user?.isSuperAdmin != true) {
      return Scaffold(appBar: AppBar(), body: const Center(child: Text('الإشعارات غير متاحة لصلاحيات هذا الحساب.')));
    }
    final canManage = user?.can('notifications.manage') == true;
    final p = context.watch<NotificationsProvider>();

    return Scaffold(
      appBar: AppBar(
        title: const Text('الإشعارات'),
        actions: [
          const GuideAction(),
          if (canManage && p.unreadCount > 0) TextButton(onPressed: p.markAllRead, child: const Text('تحديد كمقروء')),
          if (canManage && p.notifications.any((n) => n['isRead'] == true))
            IconButton(
              tooltip: 'حذف المقروءة',
              icon: const Icon(Icons.delete_sweep_rounded),
              onPressed: () async {
                final ok = await confirmAction(
                  context,
                  title: 'حذف الإشعارات؟',
                  message: 'سيتم حذف جميع الإشعارات المقروءة.',
                  confirmLabel: 'حذف',
                  destructive: true,
                );
                if (ok && context.mounted) await runAction(context, p.deleteRead, success: 'تم حذف الإشعارات.');
              },
            ),
          const SizedBox(width: Gap.xs),
        ],
      ),
      body: DataStateView(
        loading: p.loading,
        error: p.notifications.isEmpty ? p.error : null,
        onRetry: p.load,
        isEmpty: p.notifications.isEmpty,
        emptyIcon: Icons.notifications_none_rounded,
        emptyMessage: 'لا توجد إشعارات',
        emptyHint: 'ستظهر هنا المدفوعات الواردة والتسجيلات الجديدة وردود التذاكر.',
        child: RefreshableList(
          onRefresh: p.load,
          itemCount: p.notifications.length,
          itemBuilder: (context, i) {
            final n = p.notifications[i];
            final type = str(n, 'type') ?? '';
            final unread = n['isRead'] != true;
            final created = dateOf(n, 'createdAt');
            return Dismissible(
              key: ValueKey(n['id']),
              direction: canManage ? DismissDirection.endToStart : DismissDirection.none,
              background: Container(
                alignment: Alignment.centerRight,
                padding: const EdgeInsets.only(right: Gap.xl),
                child: Icon(Icons.delete_outline_rounded, color: context.tone(Tone.danger)),
              ),
              confirmDismiss: (_) async {
                return runAction(context, () => p.delete(n['id'].toString()));
              },
              child: _NotificationTile(
                icon: _typeIcons[type] ?? Icons.notifications_rounded,
                tone: _typeTone(type),
                title: str(n, 'title') ?? '-',
                message: str(n, 'message') ?? '',
                time: created != null ? formatRelativeTime(created) : null,
                unread: unread,
                linked: str(n, 'link') != null,
                onTap: () => _open(n),
              ),
            );
          },
        ),
      ),
    );
  }
}

/// Notification rows need the full message (not one truncated line), so
/// they use their own layout instead of [EntityTile], with the same card,
/// padding and icon tile.
class _NotificationTile extends StatelessWidget {
  const _NotificationTile({
    required this.icon,
    required this.tone,
    required this.title,
    required this.message,
    required this.time,
    required this.unread,
    required this.linked,
    required this.onTap,
  });

  final IconData icon;
  final Tone tone;
  final String title;
  final String message;
  final String? time;
  final bool unread;
  final bool linked;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final muted = context.colors.onSurfaceVariant;
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 14, 12, 14),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              RoleIconTile(icon: icon, color: context.tone(tone)),
              const SizedBox(width: Gap.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(title, style: TextStyle(fontSize: 14, fontWeight: unread ? FontWeight.w800 : FontWeight.w600)),
                        ),
                        if (unread) Icon(Icons.circle, size: 8, color: context.colors.primary),
                      ],
                    ),
                    const SizedBox(height: 3),
                    Text(message, style: TextStyle(fontSize: 13, height: 1.4, color: unread ? context.colors.onSurface : muted)),
                    if (time != null) ...[
                      const SizedBox(height: 6),
                      Row(
                        children: [
                          Text(time!, style: TextStyle(fontSize: 11.5, color: muted)),
                          if (linked) ...[
                            const Spacer(),
                            Text(
                              'فتح',
                              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: context.colors.primary),
                            ),
                            Icon(Icons.chevron_right_rounded, size: 16, color: context.colors.primary),
                          ],
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
