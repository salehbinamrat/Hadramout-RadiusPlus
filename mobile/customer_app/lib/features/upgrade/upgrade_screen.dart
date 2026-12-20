import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../invoices/invoice_provider.dart';
import '../payment/payment_flow.dart';
import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/theme/feature_colors.dart';
import '../../models/package_option.dart';
import '../auth/auth_provider.dart';
import 'upgrade_provider.dart';

class UpgradeScreen extends StatefulWidget {
  const UpgradeScreen({super.key});

  @override
  State<UpgradeScreen> createState() => _UpgradeScreenState();
}

class _UpgradeScreenState extends State<UpgradeScreen> {
  String? _selectedPackageId;
  String? _selectedGateway;
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      context.read<UpgradeProvider>().load();
    });
  }

  Future<void> _submit() async {
    if (_selectedPackageId == null || _busy) return;
    final provider = context.read<UpgradeProvider>();
    final invoices = context.read<InvoiceProvider>();
    final selected = provider.packages.where((p) => p.id == _selectedPackageId);
    if (selected.isEmpty) return;
    final package = selected.first;
    setState(() {
      _busy = true;
      _error = null;
    });
    bool issued = false;
    try {
      if (_selectedGateway != null) {
        final url = await provider.upgradeWithGateway(package: package, gateway: _selectedGateway!);
        issued = true;
        if (url != null && mounted) await openPaymentUrl(context, url, title: 'تغيير الباقة');
      } else {
        final invoiceId = await provider.upgradeManual(package);
        issued = true;
        if (mounted) await payInvoice(context, invoiceId: invoiceId, amount: package.displayPrice);
      }
      await invoices.load(force: true);
      if (mounted) Navigator.pop(context);
    } on ApiException catch (e) {
      if (!mounted) return;
      if (!issued && e.statusCode == 409) {
        _selectedPackageId = null;
        _selectedGateway = null;
        await provider.load();
        if (!mounted) return;
      }
      setState(() => _error = issued ? 'صدرت الفاتورة. راجع فواتيرك لإتمام الدفع.' :
          e.statusCode == 409 ? 'راجع حالة الاشتراك وسعر الباقة بعد التحديث.' : e.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'تعذر إكمال الطلب. راجع سجل الفواتير قبل المحاولة مجددًا.');
    } finally {
      if (mounted) setState(() => _busy = issued);
    }
  }

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<UpgradeProvider>();
    final customer = context.watch<AuthProvider>().customer;
    final currentPrice = customer?.profile?.price ?? 0;
    final availablePackages = provider.packages.where((p) => p.price >= currentPrice).toList();

    return Scaffold(
      appBar: featureAppBar(title: 'ترقية الباقة', icon: Icons.trending_up_rounded, accent: FeatureColors.upgrade),
      body: provider.loading
          ? const Center(child: CircularProgressIndicator())
          : provider.error != null
              ? Center(child: Text(provider.error!))
              : ListView(
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 100),
                  children: [
                    Text('اختر الباقة الجديدة', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.bold)),
                    const SizedBox(height: 8),
                    ...availablePackages.map((pkg) => _PackageTile(
                          package: pkg,
                          isCurrent: customer?.profile?.id.isNotEmpty == true
                              ? customer?.profile?.id == pkg.id
                              : customer?.profile?.name == pkg.name,
                          selected: _selectedPackageId == pkg.id,
                          onTap: () {
                            if (_busy) return;
                            setState(() {
                              _selectedPackageId = pkg.id;
                              _selectedGateway = provider.gateways.isEmpty ? null : provider.gateways.first.provider;
                            });
                          },
                        )),
                    if (_selectedPackageId != null && provider.gateways.isNotEmpty) ...[
                      const SizedBox(height: 20),
                      Text('طريقة الدفع', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.bold)),
                      const SizedBox(height: 8),
                      RadioGroup<String>(
                        groupValue: _selectedGateway,
                        onChanged: (value) => setState(() => _selectedGateway = value),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            for (final gw in provider.gateways) RadioListTile<String>(value: gw.provider, title: Text(gw.name)),
                          ],
                        ),
                      ),
                    ],
                    if (_selectedPackageId != null && provider.gateways.isEmpty) ...[
                      const SizedBox(height: 12),
                      const Text('الدفع الإلكتروني غير متاح. يمكنك إنشاء فاتورة وإرسال إثبات التحويل للمراجعة.'),
                    ],
                    if (_error != null) ...[
                      const SizedBox(height: 12),
                      Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
                    ],
                    if (_selectedPackageId != null) ...[
                      const SizedBox(height: 20),
                      FilledButton(
                        onPressed: _busy ? null : _submit,
                        child: provider.submitting
                            ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2))
                            : Text(provider.gateways.isEmpty ? 'إنشاء فاتورة' : 'ادفع الآن'),
                      ),
                    ],
                  ],
                ),
    );
  }
}

class _PackageTile extends StatelessWidget {
  const _PackageTile({required this.package, required this.isCurrent, required this.selected, required this.onTap});
  final PackageOption package;
  final bool isCurrent;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    // Selection shows as a brand outline rather than a tinted fill, which
    // turned the whole row saturated blue under a vivid brand color.
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Card(
        shape: selected
            ? RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(16),
                side: BorderSide(color: scheme.primary, width: 2),
              )
            : null,
        child: ListTile(
        enabled: !isCurrent,
        onTap: onTap,
        title: Text(package.name, style: const TextStyle(fontWeight: FontWeight.bold)),
        subtitle: Text('${package.downloadSpeed}/${package.uploadSpeed} Mbps · ${formatCurrency(package.displayPrice)}/شهريًا'
            '${package.taxRate > 0 ? ' (شامل الضريبة ${package.taxRate}%)' : ''}'),
        trailing: isCurrent
            ? const Chip(label: Text('الباقة النشطة'), visualDensity: VisualDensity.compact)
            : selected
                ? Icon(Icons.check_circle, color: scheme.primary)
                : null,
        ),
      ),
    );
  }
}
