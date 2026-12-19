import 'package:flutter/material.dart';
import 'package:share_plus/share_plus.dart';

import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../models/invoice.dart';
import 'invoice_tools.dart';
import '../pppoe/pppoe_detail_screen.dart';
import '../../core/guides/guides.dart';

/// Invoice detail with the actions the web invoice page offers: mark paid,
/// send reminder (WhatsApp/email), and share the customer payment link.
class InvoiceDetailScreen extends StatefulWidget {
  const InvoiceDetailScreen({super.key, required this.invoice, this.onClose});
  final Invoice invoice;

  /// Diisi saat tampil sebagai panel detail di tablet; menggantikan pop route.
  final VoidCallback? onClose;

  @override
  State<InvoiceDetailScreen> createState() => _InvoiceDetailScreenState();
}

class _InvoiceDetailScreenState extends State<InvoiceDetailScreen> {
  Invoice get _invoice => widget.invoice;
  bool _acting = false;

  Future<void> _markPaid() async {
    final ok = await confirmAction(
      context,
      title: 'تعيين كمدفوعة',
      message:
          'سيتم تعليم الفاتورة ${_invoice.invoiceNumber} (${formatCurrency(_invoice.amount)}) كمدفوعة وتمديد الصلاحية واستعادة الاتصال إن كان معزولًا.',
      confirmLabel: 'تعيين كمدفوعة',
    );
    if (!ok || !mounted) return;
    setState(() => _acting = true);
    final done = await runAction(
      context,
      () => ApiClient.instance.put('/api/invoices', data: {'id': _invoice.id, 'status': 'PAID'}),
      success: 'تم تعليم الفاتورة كمدفوعة.',
    );
    if (!mounted) return;
    setState(() => _acting = false);
    if (done) _finish();
  }

  /// Selesai (lunas / terhapus): tutup layar, atau tutup panel di tablet.
  void _finish() {
    final close = widget.onClose;
    if (close != null) {
      close();
    } else {
      Navigator.pop(context, true);
    }
  }

  Future<void> _sendReminder() async {
    final channel = await showModalBottomSheet<String>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Padding(
              padding: EdgeInsets.fromLTRB(Gap.page, 0, Gap.page, Gap.sm),
              child: Text('إرسال التذكير عبر', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
            ),
            ListTile(leading: const Icon(Icons.chat_outlined), title: const Text('WhatsApp'), onTap: () => Navigator.pop(ctx, 'whatsapp')),
            ListTile(leading: const Icon(Icons.mail_outline_rounded), title: const Text('Email'), onTap: () => Navigator.pop(ctx, 'email')),
            ListTile(leading: const Icon(Icons.forward_to_inbox_outlined), title: const Text('واتساب والبريد الإلكتروني'), onTap: () => Navigator.pop(ctx, 'both')),
            const SizedBox(height: Gap.sm),
          ],
        ),
      ),
    );
    if (channel == null || !mounted) return;
    await runAction(
      context,
      () => ApiClient.instance.post('/api/invoices/send-reminder', data: {'invoiceId': _invoice.id, 'channel': channel}),
      success: 'تم إرسال التذكير.',
    );
  }

  void _shareLink() {
    final link = _invoice.paymentLink;
    if (link == null) return;
    Share.share('الفاتورة ${_invoice.invoiceNumber} بمبلغ ${formatCurrency(_invoice.amount)}، تاريخ الاستحقاق ${formatDate(_invoice.dueDate)}.\nرابط السداد $link');
  }

  @override
  Widget build(BuildContext context) {
    final inv = _invoice;
    final unpaid = !inv.isPaid && !inv.transferPending && inv.status.toUpperCase() != 'CANCELLED';
    return Scaffold(
      appBar: AppBar(
        automaticallyImplyLeading: widget.onClose == null,
        title: const Text('تفاصيل الفاتورة'),
        actions: [
          const GuideAction(),
          if (unpaid) IconButton(tooltip: 'إرسال تذكير', icon: const Icon(Icons.notifications_active_outlined), onPressed: _sendReminder),
          if (!inv.isPaid && !inv.transferPending) IconButton(
            tooltip: 'حذف',
            icon: const Icon(Icons.delete_outline_rounded),
            onPressed: () async {
              if (await InvoiceTools.delete(context, [inv.id], label: inv.invoiceNumber) && context.mounted) _finish();
            },
          ),
        ],
      ),
      bottomNavigationBar: unpaid
          ? ActionBar(
              actions: [
                ActionSpec('تعيين كمدفوعة', Icons.check_circle_rounded, _markPaid, kind: ActionKind.success, busy: _acting),
                if (inv.paymentLink != null) ActionSpec('مشاركة الرابط', Icons.share_rounded, _shareLink, kind: ActionKind.neutral),
              ],
            )
          : null,
      body: ListView(
        padding: EdgeInsets.fromLTRB(Gap.page, Gap.sm, Gap.page, listBottomPadding(context)),
        children: [
          DetailHeader(
            icon: Icons.receipt_long_rounded,
            tone: statusTone(inv.status),
            title: inv.invoiceNumber,
            subtitle: invoiceTypeLabels[inv.invoiceType] ?? inv.invoiceType,
            status: StatusPill.status(inv.status),
            figureLabel: 'إجمالي الفاتورة',
            figure: formatCurrency(inv.amount),
          ),
          DetailSection(
            title: 'الفاتورة',
            rows: [
              if (inv.transferPending) InfoRow('التحويل', 'قيد مراجعة الإدارة'),
              InfoRow('تاريخ الاستحقاق', formatDate(inv.dueDate), valueColor: inv.status.toUpperCase() == 'OVERDUE' ? context.tone(Tone.danger) : null),
              InfoRow('تاريخ الإنشاء', formatDateOrNull(inv.createdAt)),
              InfoRow('تم السداد', formatDateTimeOrNull(inv.paidAt)),
              InfoRow('الطريقة', inv.paymentMethod),
              InfoRow('قبل الضريبة', inv.baseAmount != null && inv.baseAmount != inv.amount ? formatCurrency(inv.baseAmount!) : null),
              InfoRow('رابط الدفع', inv.paymentLink, copyable: true),
              InfoRow('ملاحظة', inv.notes),
            ],
          ),
          DetailSection(
            title: 'المشترك',
            rows: [
              InfoRow(
                'الاسم',
                inv.customerName,
                onTap: inv.userId == null ? null : () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => PppoeDetailScreen(userId: inv.userId!))),
              ),
              InfoRow('ID المشترك', inv.customerId, copyable: true),
              InfoRow('Username', inv.customerUsername, copyable: true),
              InfoRow('الهاتف', inv.customerPhone, copyable: true),
              InfoRow('Email', inv.customerEmail),
              InfoRow('الباقة', inv.profileName),
              InfoRow('Area', inv.areaName),
            ],
          ),
        ],
      ),
    );
  }
}
