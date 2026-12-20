import 'dart:io';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';
import '../dashboard/dashboard_provider.dart';
import '../payment/payment_flow.dart';
import '../../core/api/api_client.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/feature_colors.dart';
import '../../core/widgets/state_views.dart';
import 'manual_topup.dart';
import 'topup_provider.dart';

class TopupScreen extends StatelessWidget {
  const TopupScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: featureAppBar(
          title: 'شحن الرصيد',
          icon: Icons.account_balance_wallet_rounded,
          accent: FeatureColors.topup,
          bottom: const TabBar(tabs: [Tab(text: 'تلقائي'), Tab(text: 'تحويل بنكي يدوي')]),
        ),
        body: const TabBarView(children: [_DirectTopupTab(), _ManualTopupTab()]),
      ),
    );
  }
}

class _DirectTopupTab extends StatefulWidget {
  const _DirectTopupTab();

  @override
  State<_DirectTopupTab> createState() => _DirectTopupTabState();
}

class _DirectTopupTabState extends State<_DirectTopupTab> {
  final _amountController = TextEditingController();
  String? _selectedGateway;
  String? _error;

  static const _quickAmounts = [25000, 50000, 100000, 200000];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      context.read<TopupProvider>().loadGateways();
    });
  }

  @override
  void dispose() {
    _amountController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final amount = int.tryParse(_amountController.text.replaceAll(RegExp(r'[^0-9]'), ''));
    if (amount == null || amount < 10000) {
      setState(() => _error = 'الحد الأدنى للشحن 10,000');
      return;
    }
    if (_selectedGateway == null) {
      setState(() => _error = 'اختر طريقة الدفع');
      return;
    }
    setState(() => _error = null);
    try {
      final url = await context.read<TopupProvider>().topupDirect(amount: amount, gateway: _selectedGateway!);
      if (!mounted) return;
      await openPaymentUrl(context, url, title: 'شحن الرصيد');
      if (mounted) {
        context.read<DashboardProvider>().load(silent: true);
        Navigator.pop(context);
      }
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    } catch (_) {
      setState(() => _error = 'تعذر معالجة top up');
    }
  }

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<TopupProvider>();
    final scheme = Theme.of(context).colorScheme;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        TextField(
          controller: _amountController,
          keyboardType: TextInputType.number,
          decoration: const InputDecoration(labelText: 'مبلغ الشحن', prefixText: ''),
        ),
        const SizedBox(height: 10),
        Wrap(
          spacing: 8,
          children: _quickAmounts
              .map((amount) => ActionChip(
                    label: Text('${amount ~/ 1000}rb'),
                    onPressed: () => setState(() => _amountController.text = amount.toString()),
                  ))
              .toList(),
        ),
        const SizedBox(height: 18),
        Text('طريقة الدفع', style: Theme.of(context).textTheme.titleMedium),
        const SizedBox(height: 8),
        if (provider.loadingGateways)
          const Padding(padding: EdgeInsets.all(20), child: AppLoadingState(label: 'جاري تحميل وسائل الدفع...')),
        if (provider.gateways.isNotEmpty)
          Card(
            clipBehavior: Clip.antiAlias,
            child: RadioGroup<String>(
              groupValue: _selectedGateway,
              onChanged: (value) => setState(() => _selectedGateway = value),
              child: Column(
                children: [
                  for (var i = 0; i < provider.gateways.length; i++) ...[
                    RadioListTile<String>(
                      value: provider.gateways[i].provider,
                      title: Text(provider.gateways[i].name),
                    ),
                    if (i != provider.gateways.length - 1)
                      Divider(height: 1, color: scheme.outlineVariant.withValues(alpha: 0.5)),
                  ],
                ],
              ),
            ),
          ),
        if (!provider.loadingGateways && provider.gateways.isEmpty)
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: scheme.surfaceContainerHigh,
              borderRadius: BorderRadius.circular(AppRadius.control),
            ),
            child: Row(
              children: [
                Icon(Icons.info_outline_rounded, size: 18, color: scheme.onSurfaceVariant),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    'لا تتوفر وسيلة دفع تلقائي. استخدم تبويب التحويل البنكي اليدوي.',
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(color: scheme.onSurfaceVariant),
                  ),
                ),
              ],
            ),
          ),
        if (_error != null) ...[
          const SizedBox(height: 14),
          _ErrorNotice(message: _error!),
        ],
        const SizedBox(height: 16),
        FilledButton(
          onPressed: provider.submitting ? null : _submit,
          child: provider.submitting
              ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2))
              : const Text('ادفع الآن'),
        ),
      ],
    );
  }
}

/// Failure messages get an icon and a container rather than bare red text:
/// colour alone is not a signal for anyone who cannot separate red from the
/// body text around it.
class _ErrorNotice extends StatelessWidget {
  const _ErrorNotice({required this.message});
  final String message;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: scheme.errorContainer,
        borderRadius: BorderRadius.circular(AppRadius.control),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.error_outline_rounded, size: 18, color: scheme.onErrorContainer),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              message,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(color: scheme.onErrorContainer),
            ),
          ),
        ],
      ),
    );
  }
}

class _ManualTopupTab extends StatefulWidget {
  const _ManualTopupTab();

  @override
  State<_ManualTopupTab> createState() => _ManualTopupTabState();
}

class _ManualTopupTabState extends State<_ManualTopupTab> with AutomaticKeepAliveClientMixin {
  final _attempt = ManualTopupAttempt();

  @override
  bool get wantKeepAlive => true;

  final _amountController = TextEditingController();
  final _noteController = TextEditingController();
  final _methodController = TextEditingController(text: 'تحويل بنكي');
  File? _proof;
  String? _error;

  @override
  void dispose() {
    _amountController.dispose();
    _noteController.dispose();
    _methodController.dispose();
    super.dispose();
  }

  Future<void> _pickImage() async {
    final picked = await showModalBottomSheet<XFile?>(
      context: context,
      builder: (sheetContext) => SafeArea(
        child: Wrap(
          children: [
            ListTile(
              leading: const Icon(Icons.camera_alt_outlined),
              title: const Text('التقاط صورة'),
              onTap: () async {
                final file = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 80);
                if (sheetContext.mounted) Navigator.pop(sheetContext, file);
              },
            ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: const Text('اختر من معرض الصور'),
              onTap: () async {
                final file = await ImagePicker().pickImage(source: ImageSource.gallery, imageQuality: 80);
                if (sheetContext.mounted) Navigator.pop(sheetContext, file);
              },
            ),
          ],
        ),
      ),
    );
    if (picked == null || !mounted) return;
    final bytes = await picked.length();
    if (!mounted) return;
    setState(() {
      _error = bytes > 5 * 1024 * 1024 ? 'الحد الأقصى لحجم الصورة 5 ميجابايت.' : null;
      _proof = _error == null ? File(picked.path) : null;
    });
  }

  Future<void> _submit() async {
    if (context.read<TopupProvider>().submitting) return;
    final amount = manualTopupAmount(_amountController.text);
    if (amount == null) {
      setState(() => _error = 'أدخل مبلغًا صحيحًا من 10,000 إلى 2,147,483,647 ر.ي.');
      return;
    }
    final method = _methodController.text.trim();
    if (method.isEmpty) {
      setState(() => _error = 'أدخل طريقة الدفع.');
      return;
    }
    if (_proof == null && !cashTopupMethod(method)) {
      setState(() => _error = 'أرفق صورة لإثبات التحويل.');
      return;
    }
    setState(() => _error = null);
    try {
      final status = await context.read<TopupProvider>().topupManual(
            attempt: _attempt,
            amount: amount,
            paymentMethod: method,
            note: _noteController.text.trim(),
            proof: _proof,
          );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(status.message)));
        Navigator.pop(context);
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'تعذر إرسال الطلب');
    }
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final provider = context.watch<TopupProvider>();

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        TextField(
          enabled: !provider.submitting,
          controller: _amountController,
          keyboardType: TextInputType.number,
          decoration: const InputDecoration(labelText: 'مبلغ الشحن', prefixText: ''),
        ),
        const SizedBox(height: 12),
        TextField(
          enabled: !provider.submitting,
          controller: _methodController,
          maxLength: 191,
          decoration: const InputDecoration(labelText: 'طريقة الدفع', hintText: 'تحويل بنكي أو نقدي'),
        ),
        const SizedBox(height: 12),
        TextField(
          enabled: !provider.submitting,
          controller: _noteController,
          maxLength: 4000,
          decoration: const InputDecoration(labelText: 'ملاحظات (اختياري)'),
          maxLines: 2,
        ),
        const SizedBox(height: 16),
        OutlinedButton.icon(
          onPressed: provider.submitting ? null : _pickImage,
          icon: const Icon(Icons.attach_file),
          label: Text(_proof == null ? 'إرفاق إثبات التحويل' : 'تم إرفاق الإيصال ✓'),
        ),
        if (_proof != null) ...[
          const SizedBox(height: 12),
          ClipRRect(
            borderRadius: BorderRadius.circular(AppRadius.control),
            child: Image.file(_proof!, height: 160, width: double.infinity, fit: BoxFit.cover),
          ),
        ],
        if (_error != null) ...[
          const SizedBox(height: 14),
          _ErrorNotice(message: _error!),
        ],
        const SizedBox(height: 16),
        FilledButton(
          onPressed: provider.submitting ? null : _submit,
          child: provider.submitting
              ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2))
              : const Text('إرسال الطلب'),
        ),
      ],
    );
  }
}
