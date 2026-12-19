import 'package:flutter/material.dart';
import 'package:printing/printing.dart';
import 'package:provider/provider.dart';
import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/feature_colors.dart';
import '../../core/widgets/state_views.dart';
import '../../models/invoice.dart';
import '../../models/invoice_detail.dart';
import 'invoice_pdf.dart';
import '../payment/payment_flow.dart';
import 'invoice_provider.dart';

class InvoiceDetailScreen extends StatefulWidget {
  const InvoiceDetailScreen({super.key, required this.invoice});
  final Invoice invoice;

  @override
  State<InvoiceDetailScreen> createState() => _InvoiceDetailScreenState();
}

class _InvoiceDetailScreenState extends State<InvoiceDetailScreen> {
  InvoiceDetailData? _detail;
  bool _loading = true;
  String? _error;
  bool _payingNow = false;
  String? _payError;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (!mounted) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await ApiClient.instance.get('/api/invoices/${widget.invoice.id}/pdf');
      if (!mounted) return;
      if (res['success'] == true && res['data'] is Map<String, dynamic>) {
        setState(() => _detail = InvoiceDetailData.fromJson(res['data']));
      } else {
        setState(() => _error = 'الفاتورة غير موجودة');
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'تعذر تحميل تفاصيل الفاتورة');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _pay() async {
    setState(() {
      _payingNow = true;
      _payError = null;
    });
    try {
      final done = await payInvoice(
        context,
        invoiceId: widget.invoice.id,
        amount: widget.invoice.amount,
        invoiceNumber: widget.invoice.invoiceNumber,
      );
      if (done && mounted) {
        await context.read<InvoiceProvider>().load(force: true);
        await _load();
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _payError = e.message);
    } catch (_) {
      if (mounted) setState(() => _payError = 'تعذر معالجة دفعة.');
    } finally {
      if (mounted) setState(() => _payingNow = false);
    }
  }

  Future<void> _printOrSave() async {
    final detail = _detail;
    if (detail == null) return;
    await Printing.layoutPdf(onLayout: (_) => buildInvoicePdf(detail));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: featureAppBar(
        title: widget.invoice.invoiceNumber,
        icon: Icons.receipt_long_rounded,
        accent: FeatureColors.invoice,
        actions: [
          if (_detail?.isPaid ?? false)
            IconButton(icon: const Icon(Icons.print_outlined), tooltip: 'طباعة / تنزيل', onPressed: _printOrSave),
        ],
      ),
      body: SafeArea(
        child: _loading
            ? const ScrollableCenter(child: AppLoadingState(label: 'جاري تحميل تفاصيل الفاتورة...'))
            : _error != null
                ? ScrollableCenter(child: AppErrorState(message: _error!, onRetry: _load))
                : _buildDetail(_detail!),
      ),
    );
  }

  Widget _buildDetail(InvoiceDetailData inv) {
    final scheme = Theme.of(context).colorScheme;
    final brightness = Theme.of(context).brightness;
    final provider = context.watch<InvoiceProvider>();
    final latest = provider.invoices.where((row) => row.id == widget.invoice.id);
    final row = latest.isEmpty ? widget.invoice : latest.first;
    final status = inv.status.toUpperCase();
    final overdue = status == 'OVERDUE';
    final cancelled = status == 'CANCELLED' || row.isCancelled;
    final canPay = (overdue || status == 'PENDING') && row.isPayable &&
        row.amount == inv.total && widget.invoice.amount == inv.total;

    final statusColor = inv.isPaid
        ? StatusColors.success(brightness)
        : (overdue ? StatusColors.danger(brightness) : StatusColors.warning(brightness));

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
      children: [
        Center(
          child: Column(
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
                decoration: BoxDecoration(
                  color: statusColor.withValues(alpha: brightness == Brightness.dark ? 0.2 : 0.12),
                  borderRadius: BorderRadius.circular(AppRadius.pill),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      inv.isPaid
                          ? Icons.check_circle_rounded
                          : (overdue ? Icons.warning_amber_rounded : Icons.schedule_rounded),
                      size: 15,
                      color: statusColor,
                    ),
                    const SizedBox(width: 6),
                    Text(
                      inv.isPaid ? 'مدفوعة'
                        : cancelled ? 'ملغاة'
                        : row.isPendingReview ? 'قيد المراجعة'
                        : overdue ? 'متأخرة' : 'غير مدفوعة',
                      style: TextStyle(fontWeight: FontWeight.w700, color: statusColor, fontSize: 13),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
              Text(inv.amountFormatted, style: Theme.of(context).textTheme.headlineSmall),
              const SizedBox(height: 2),
              // The number is already in the app bar; the due date is what the
              // customer reads next.
              Text('الاستحقاق ${inv.dueDate}', style: Theme.of(context).textTheme.bodySmall?.copyWith(color: scheme.onSurfaceVariant)),
            ],
          ),
        ),
        const SizedBox(height: 20),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _groupHeading(context, Icons.storefront_outlined, 'صادرة عن'),
                const SizedBox(height: 8),
                _kv(context, inv.company.name, bold: true),
                if (inv.company.address?.isNotEmpty ?? false) _kv(context, inv.company.address!),
                if (inv.company.phone?.isNotEmpty ?? false) _kv(context, 'الهاتف: ${inv.company.phone}'),
                const Divider(height: 28),
                _groupHeading(context, Icons.person_outline_rounded, 'المشترك'),
                const SizedBox(height: 8),
                _kv(context, inv.customer.name, bold: true),
                if (inv.customer.customerId?.isNotEmpty ?? false) _labelRow(context, 'ID المشترك', inv.customer.customerId!),
                if (inv.customer.area?.isNotEmpty ?? false) _labelRow(context, 'Area', inv.customer.area!),
                const Divider(height: 28),
                _groupHeading(context, Icons.description_outlined, 'Invoice'),
                const SizedBox(height: 8),
                _labelRow(context, 'No Invoice', inv.number),
                _labelRow(context, 'تاريخ الإصدار', inv.date),
                _labelRow(context, 'تاريخ الاستحقاق', inv.dueDate),
                if (inv.paidAt != null) _labelRow(context, 'تاريخ السداد', inv.paidAt!),
                if (inv.paidVia != null)
                  _labelRow(context, 'الطريقة', inv.paidVia == 'gateway' ? 'Payment Gateway' : 'تحويل بنكي يدوي'),
              ],
            ),
          ),
        ),
        const SizedBox(height: 20),
        Text('تفاصيل الخدمة', style: Theme.of(context).textTheme.titleMedium),
        const SizedBox(height: 10),
        _itemsTable(context, inv),
        if (canPay && row.canSubmitProof && inv.company.bankAccounts.isNotEmpty) ...[
          const SizedBox(height: 20),
          Text('الدفع اليدوي', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 4),
          Text(
            'حوّل المبلغ المطابق لإجمالي الفاتورة، ثم ارفع الإيصال إذا طلبت الإدارة ذلك.',
            style: Theme.of(context).textTheme.bodySmall?.copyWith(color: scheme.onSurfaceVariant),
          ),
          const SizedBox(height: 10),
          Card(
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: [
                for (var i = 0; i < inv.company.bankAccounts.length; i++) ...[
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                    child: Row(
                      children: [
                        Container(
                          width: 42,
                          height: 42,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            color: scheme.surfaceContainerHigh,
                            borderRadius: BorderRadius.circular(13),
                          ),
                          child: Icon(Icons.account_balance_rounded, color: scheme.onSurfaceVariant, size: 20),
                        ),
                        const SizedBox(width: 13),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(inv.company.bankAccounts[i].bankName, style: Theme.of(context).textTheme.titleSmall),
                              const SizedBox(height: 2),
                              Text(
                                inv.company.bankAccounts[i].accountNumber,
                                style: Theme.of(context).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w700),
                              ),
                              Text(
                                'a.n. ${inv.company.bankAccounts[i].accountName}',
                                style: Theme.of(context).textTheme.bodySmall?.copyWith(color: scheme.onSurfaceVariant),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (i != inv.company.bankAccounts.length - 1)
                    Padding(
                      padding: const EdgeInsets.only(left: 71),
                      child: Divider(height: 1, color: scheme.outlineVariant.withValues(alpha: 0.5)),
                    ),
                ],
              ],
            ),
          ),
        ],
        if (_payError != null) ...[
          const SizedBox(height: 12),
          Text(_payError!, style: TextStyle(color: scheme.error)),
        ],
        const SizedBox(height: 20),
        if (canPay)
          FilledButton.icon(
            onPressed: _payingNow ? null : _pay,
            icon: _payingNow
                ? const SizedBox(height: 16, width: 16, child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.payment),
            label: Text(_payingNow ? 'جاري المعالجة...' : 'ادفع الآن'),
          )
        else if (inv.isPaid)
          FilledButton.icon(
            onPressed: _printOrSave,
            icon: const Icon(Icons.print_outlined),
            label: const Text('طباعة / تنزيل PDF'),
          )
        else if (!cancelled && !row.isPendingReview)
          const Text('الدفع غير متاح حاليًا. حدّث قائمة الفواتير للتحقق من الحالة والمبلغ.'),
      ],
    );
  }

  Widget _groupHeading(BuildContext context, IconData icon, String title) {
    final scheme = Theme.of(context).colorScheme;
    return Row(
      children: [
        Icon(icon, size: 15, color: scheme.onSurfaceVariant),
        const SizedBox(width: 6),
        Text(
          title,
          style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: scheme.onSurfaceVariant),
        ),
      ],
    );
  }

  /// A free-standing line (company or customer name, address). Kept at body
  /// size so it never competes with the amount at the top of the screen.
  Widget _kv(BuildContext context, String value, {bool bold = false}) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(top: 3),
      child: Text(
        value,
        style: bold
            ? Theme.of(context).textTheme.titleSmall
            : Theme.of(context).textTheme.bodySmall?.copyWith(color: scheme.onSurfaceVariant),
      ),
    );
  }

  /// Label left, value right, on one line each. The previous inline
  /// "Label: value" run at a single size gave every field equal weight and
  /// wrapped mid-sentence, which is what made this card read as a wall.
  Widget _labelRow(BuildContext context, String label, String value) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(top: 7),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            flex: 4,
            child: Text(
              label,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(color: scheme.onSurfaceVariant),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            flex: 6,
            child: Text(
              value,
              textAlign: TextAlign.end,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    fontWeight: FontWeight.w600,
                    color: scheme.onSurface,
                  ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _itemsTable(BuildContext context, InvoiceDetailData inv) {
    final scheme = Theme.of(context).colorScheme;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          children: [
            for (final item in inv.items) _itemRow(context, item.description, item.quantity, item.total),
            for (final fee in inv.additionalFees) _itemRow(context, fee.name, 1, fee.amount),
            if (inv.tax.hasTax) ...[
              Divider(height: 24, color: scheme.outlineVariant.withValues(alpha: 0.5)),
              _totalRow(context, 'Subtotal', formatCurrency(inv.tax.baseAmount)),
              _totalRow(context, 'PPN ${inv.tax.taxRate.toStringAsFixed(0)}%', formatCurrency(inv.tax.taxAmount)),
            ],
            Divider(height: 24, color: scheme.outlineVariant.withValues(alpha: 0.5)),
            _totalRow(context, 'الإجمالي', inv.amountFormatted, emphasize: true),
          ],
        ),
      ),
    );
  }

  Widget _itemRow(BuildContext context, String description, int qty, double total) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Text(
              qty != 1 ? '$description ×$qty' : description,
              style: Theme.of(context).textTheme.bodyMedium,
            ),
          ),
          const SizedBox(width: 12),
          Text(
            formatCurrency(total),
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  fontWeight: FontWeight.w600,
                  color: scheme.onSurface,
                ),
          ),
        ],
      ),
    );
  }

  Widget _totalRow(BuildContext context, String label, String value, {bool emphasize = false}) {
    final scheme = Theme.of(context).colorScheme;
    final style = emphasize
        ? Theme.of(context).textTheme.titleMedium
        : Theme.of(context).textTheme.bodySmall?.copyWith(color: scheme.onSurfaceVariant);

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: style),
          Text(value, style: emphasize ? style : style?.copyWith(fontWeight: FontWeight.w600)),
        ],
      ),
    );
  }
}
