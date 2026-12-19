import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../invoices/invoice_provider.dart';
import '../invoices/invoice_detail_screen.dart';
import '../payment/payment_flow.dart';
import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/theme/feature_colors.dart';
import '../auth/auth_provider.dart';
import 'renewal_provider.dart';

class RenewalScreen extends StatefulWidget {
  const RenewalScreen({super.key});

  @override
  State<RenewalScreen> createState() => _RenewalScreenState();
}

class _RenewalScreenState extends State<RenewalScreen> {
  String? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      context.read<RenewalProvider>().checkStatus();
    });
  }

  Future<void> _renew() async {
    setState(() => _error = null);
    try {
      final invoice = await context.read<RenewalProvider>().renew();
      if (!mounted) return;
      await payInvoice(
        context,
        invoiceId: invoice['id'] as String,
        amount: invoice['amount'] as num,
        invoiceNumber: invoice['invoiceNumber']?.toString(),
      );
      if (mounted) {
        await context.read<InvoiceProvider>().load(force: true);
        if (mounted) Navigator.pop(context);
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'تعذر معالجة التجديد');
    }
  }

  Future<void> _openInvoice(String id) async {
    try {
      final invoice = await context.read<InvoiceProvider>().fetchById(id);
      if (!mounted) return;
      await Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => InvoiceDetailScreen(invoice: invoice),
      ));
      if (mounted) await context.read<RenewalProvider>().checkStatus();
    } catch (_) {
      if (mounted) setState(() => _error = 'تعذر عرض الفاتورة. حدّث البيانات.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<RenewalProvider>();
    final customer = context.watch<AuthProvider>().customer;
    final scheme = Theme.of(context).colorScheme;
    final quote = provider.quote;
    final expiry = quote?.expiry ?? customer?.expiredAt;

    return Scaffold(
      appBar: featureAppBar(title: 'تجديد الاشتراك', icon: Icons.event_repeat_rounded, accent: FeatureColors.renewal),
      body: provider.loading
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('الباقة الحالية', style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 12)),
                        const SizedBox(height: 4),
                        Text(quote?.name ?? customer?.profile?.name ?? '-', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 17)),
                        const SizedBox(height: 8),
                        Text(
                          'انتهاء الاشتراك الحالي ${expiry == null ? 'غير محدد' : formatDateTime(expiry)}',
                          style: TextStyle(color: scheme.onSurfaceVariant),
                        ),
                        if (quote != null) ...[
                          const Divider(height: 28),
                          Text('مدة التجديد ${quote.validityLabel}'),
                          Text('سعر الاشتراك ${formatCurrency(quote.price)}'),
                          Text('الخصم ${formatCurrency(quote.discount)}'),
                          Text('الضريبة ${formatCurrency(quote.taxAmount)}'),
                          Text('الصلاحية المتوقعة عند السداد الآن ${formatDateTime(quote.newExpiry)}'),
                          const SizedBox(height: 12),
                          Text('المبلغ المطلوب ${formatCurrency(quote.amount)}',
                            style: TextStyle(color: scheme.primary, fontSize: 17, fontWeight: FontWeight.bold)),
                        ],
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 16),
                if (!provider.canRenew && provider.blockingInvoice != null) ...[
                  Card(
                    color: scheme.errorContainer.withValues(alpha: 0.4),
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('لديك فاتورة غير مدفوعة', style: TextStyle(color: scheme.onErrorContainer, fontWeight: FontWeight.bold)),
                          const SizedBox(height: 4),
                          Text(
                            '${provider.blockingInvoice!['invoiceNumber']} · ${formatCurrency((provider.blockingInvoice!['amount'] as num?)?.toDouble() ?? 0)}',
                            style: TextStyle(color: scheme.onErrorContainer),
                          ),
                          TextButton(
                            onPressed: () => _openInvoice(provider.blockingInvoice!['id'] as String),
                            child: const Text('عرض الفاتورة'),
                          ),
                        ],
                      ),
                    ),
                  ),
                ] else if (!provider.canRenew) ...[
                  Text(provider.error ?? provider.blockedReason ?? 'التجديد غير متاح حاليًا', style: TextStyle(color: scheme.onSurfaceVariant)),
                ],
                if (!provider.submitting && !provider.canRenew)
                  TextButton(
                    onPressed: () {
                      setState(() => _error = null);
                      provider.checkStatus();
                    },
                    child: const Text('تحديث حالة التجديد'),
                  ),
                if (_error != null) ...[
                  const SizedBox(height: 12),
                  Text(_error!, style: TextStyle(color: scheme.error)),
                ],
                const SizedBox(height: 20),
                FilledButton(
                  onPressed: (provider.canRenew && !provider.submitting) ? _renew : null,
                  child: provider.submitting
                      ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2))
                      : const Text('تجديد الآن'),
                ),
              ],
            ),
    );
  }
}
