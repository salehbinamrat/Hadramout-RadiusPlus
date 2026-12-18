import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/theme/feature_colors.dart';
import '../../core/widgets/state_views.dart';
import '../auth/auth_provider.dart';

class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  bool _togglingAutoRenewal = false;

  Future<void> _toggleAutoRenewal(bool value) async {
    final authProvider = context.read<AuthProvider>();
    setState(() => _togglingAutoRenewal = true);
    try {
      await ApiClient.instance.post('/api/customer/auto-renewal', data: {'enabled': value});
      await authProvider.fetchMe();
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => _togglingAutoRenewal = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final customer = context.watch<AuthProvider>().customer;

    if (customer == null) {
      return const Scaffold(
        body: ScrollableCenter(child: AppLoadingState(label: 'جاري تحميل الملف الشخصي...')),
      );
    }

    return Scaffold(
      appBar: AppBar(title: const Text('ملفي الشخصي')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _row(context, 'الاسم', customer.name),
                  if (customer.customerId != null) _row(context, 'ID المشترك', customer.customerId!),
                  _row(context, 'رقم الهاتف', customer.phone),
                  if (customer.email != null && customer.email!.isNotEmpty) _row(context, 'Email', customer.email!),
                  if (customer.address != null && customer.address!.isNotEmpty) _row(context, 'العنوان', customer.address!),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('الباقة', style: Theme.of(context).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.bold)),
                  const SizedBox(height: 8),
                  _row(context, 'اسم الباقة', customer.profile?.name ?? '-'),
                  if (customer.profile?.downloadSpeed != null)
                    _row(context, 'السرعة', '${customer.profile!.downloadSpeed} / ${customer.profile!.uploadSpeed} Mbps'),
                  if (customer.profile?.price != null) _row(context, 'السعر', formatCurrency(customer.profile!.price!)),
                  _row(context, 'سارية حتى', customer.expiredAt != null ? formatDate(customer.expiredAt!) : '-'),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
          Card(
            child: SwitchListTile(
              secondary: const FeatureIconTile(
                icon: Icons.event_repeat_rounded,
                accent: FeatureColors.renewal,
                size: 42,
                radius: 13,
              ),
              title: const Text('التجديد التلقائي'),
              subtitle: const Text('استخدام الرصيد للتجديد التلقائي عند الاستحقاق'),
              value: customer.autoRenewal ?? false,
              onChanged: _togglingAutoRenewal ? null : _toggleAutoRenewal,
            ),
          ),
        ],
      ),
    );
  }

  Widget _row(BuildContext context, String label, String value) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: TextStyle(color: scheme.onSurfaceVariant)),
          Flexible(child: Text(value, textAlign: TextAlign.end, style: const TextStyle(fontWeight: FontWeight.w600))),
        ],
      ),
    );
  }
}
