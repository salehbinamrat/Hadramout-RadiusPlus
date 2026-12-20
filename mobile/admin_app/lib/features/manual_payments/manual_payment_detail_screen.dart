import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../models/manual_payment.dart';
import 'manual_payment_provider.dart';
import '../auth/auth_provider.dart';
import '../../core/guides/guides.dart';

class ManualPaymentDetailScreen extends StatefulWidget {
  const ManualPaymentDetailScreen({super.key, required this.payment});
  final ManualPayment payment;

  @override
  State<ManualPaymentDetailScreen> createState() => _ManualPaymentDetailScreenState();
}

class _ManualPaymentDetailScreenState extends State<ManualPaymentDetailScreen> {
  bool _acting = false;
  ManualPayment get p => widget.payment;

  Future<void> _approve() async {
    final account = context.read<AuthProvider>().user;
    if (account == null || !account.canReviewTransfers || _acting) return;
    final ok = await confirmAction(
      context,
      title: 'اعتماد الدفعة',
      message:
          'تأكد من وصول مبلغ ${formatCurrency(p.amount)} من ${p.accountName} (${p.bankName}) إلى الحساب. سيتم تعليم الفاتورة ${p.invoiceNumber ?? ''} كمدفوعة.',
      confirmLabel: 'اعتماد',
    );
    if (!ok || !mounted) return;
    if (!identical(account, context.read<AuthProvider>().user) || !account.canReviewTransfers || _acting) return;
    setState(() => _acting = true);
    final provider = context.read<ManualPaymentProvider>();
    final done = await runAction(context, () => provider.approve(p.id), success: 'تمت الموافقة على الدفع.');
    if (!mounted) return;
    setState(() => _acting = false);
    if (done) Navigator.pop(context);
  }

  Future<void> _reject() async {
    final account = context.read<AuthProvider>().user;
    if (account == null || !account.canReviewTransfers || _acting) return;
    final reason = await askReason(context, title: 'رفض الدفعة', label: 'السبب (يُرسل للمشترك)');
    if (reason == null || !mounted) return;
    if (!identical(account, context.read<AuthProvider>().user) || !account.canReviewTransfers || _acting) return;
    setState(() => _acting = true);
    final provider = context.read<ManualPaymentProvider>();
    final done = await runAction(context, () => provider.reject(p.id, reason), success: 'تم رفض الدفع.');
    if (!mounted) return;
    setState(() => _acting = false);
    if (done) Navigator.pop(context);
  }

  @override
  Widget build(BuildContext context) {
    final pending = p.status == 'PENDING' && context.watch<AuthProvider>().user?.canReviewTransfers == true;
    return Scaffold(
      appBar: AppBar(
        title: const Text('تفاصيل الدفع'),
        actions: const [GuideAction()],
      ),
      bottomNavigationBar: pending
          ? ActionBar(
              actions: [
                ActionSpec('اعتماد', Icons.check_rounded, _approve, kind: ActionKind.success, busy: _acting),
                ActionSpec('رفض', Icons.close_rounded, _acting ? null : _reject, kind: ActionKind.danger),
              ],
            )
          : null,
      body: ListView(
        padding: EdgeInsets.fromLTRB(Gap.page, Gap.sm, Gap.page, listBottomPadding(context)),
        children: [
          DetailHeader(
            icon: Icons.receipt_rounded,
            tone: statusTone(p.status),
            title: p.customerName ?? '-',
            subtitle: p.customerUsername,
            status: StatusPill.status(p.status),
            figureLabel: 'مبلغ التحويل',
            figure: formatCurrency(p.amount),
          ),
          DetailSection(
            title: 'تحويل بنكي',
            rows: [
              InfoRow('البنك / المحفظة الإلكترونية', p.bankName),
              InfoRow('رقم الحساب', p.accountNumber, copyable: true),
              InfoRow('اسم صاحب الحساب', p.accountName),
              InfoRow('تاريخ التحويل البنكي', formatDate(p.paymentDate)),
              InfoRow('تاريخ الإرسال', formatDateTime(p.createdAt)),
              InfoRow('ملاحظة', p.notes),
            ],
          ),
          DetailSection(
            title: 'الفاتورة',
            rows: [
              InfoRow('الفاتورة', p.invoiceNumber, copyable: true),
              InfoRow('الهاتف', p.customerPhone, copyable: true),
              InfoRow('سبب الرفض', p.rejectionReason, valueColor: context.tone(Tone.danger)),
            ],
          ),
          ProofImage(source: p.receiptImage, baseUrl: ApiClient.instance.baseUrl, relativePrefix: '/uploads/payment-proofs/'),
        ],
      ),
    );
  }
}
