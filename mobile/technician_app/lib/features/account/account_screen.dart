import 'package:flutter/material.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:provider/provider.dart';

import '../../core/widgets/azure.dart';
import '../../core/api/api_client.dart';
import '../notifications/notifications_screen.dart';
import '../../core/location/tracking_controller.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/theme_controller.dart';
import '../../core/update/app_updater.dart';
import '../../core/widgets/dialogs.dart';
import '../auth/auth_provider.dart';

/// Profile, theme, tracking consent, background permission, update check, sign out.
class AccountScreen extends StatelessWidget {
  const AccountScreen({super.key});

  Future<void> _revokeConsent(BuildContext context) async {
    final ok = await confirmAction(
      context,
      title: 'إلغاء الموافقة؟',
      message: 'توقف تتبع الموقع. لن يرى المسؤول موقعك خلال الوردية.',
      confirmLabel: 'إلغاء الموافقة',
      destructive: true,
    );
    if (!ok || !context.mounted) return;
    final tracking = context.read<TrackingController>();
    final done = await runAction(context, () async {
      await ApiClient.instance.delete('/api/tracking/consent');
      await tracking.sync();
    }, success: 'تم إلغاء الموافقة');
    if (done) await tracking.sync();
  }

  Future<void> _logout(BuildContext context) async {
    final ok = await confirmAction(
      context,
      title: 'خروج?',
      message: 'توقف تتبع الموقع وتم مسح النقاط غير المرسلة من الجهاز.',
      confirmLabel: 'خروج',
      destructive: true,
    );
    if (!ok || !context.mounted) return;
    final tracking = context.read<TrackingController>();
    final auth = context.read<AuthProvider>();
    await tracking.reset();
    await auth.logout();
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    final theme = context.watch<ThemeController>();
    final user = auth.user;
    final t = Theme.of(context);
    return ListView(
      padding: const EdgeInsets.all(Gap.page),
      children: [
        Text('الحساب', style: t.textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.w800)),
        const SizedBox(height: Gap.lg),
        CardTile(spaced: true,
          leading: const CircleAvatar(child: Icon(Icons.person)),
          title: Text(user?.name ?? '-', style: const TextStyle(fontWeight: FontWeight.w700)),
          subtitle: Text(user?.phone ?? user?.email ?? ''),
        ),
        const SizedBox(height: Gap.sm),
        CardTile(spaced: true,
          leading: const Icon(Icons.notifications_outlined),
          title: const Text('الإشعارات'),
          subtitle: const Text('البلاغات والمهام المسندة إلى حسابك'),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const NotificationsScreen())),
        ),
        CardTile(spaced: true,
          leading: const Icon(Icons.dns_outlined),
          title: const Text('Server'),
          subtitle: Text(ApiClient.instance.baseUrl),
        ),
        CardTile(spaced: true,
          leading: const Icon(Icons.brightness_6_outlined),
          title: const Text('العرض'),
          trailing: SegmentedButton<ThemeMode>(
            showSelectedIcon: false,
            segments: const [
              ButtonSegment(value: ThemeMode.system, label: Text('Auto')),
              ButtonSegment(value: ThemeMode.light, label: Text('نهاري')),
              ButtonSegment(value: ThemeMode.dark, label: Text('ليلي')),
            ],
            selected: {theme.mode},
            onSelectionChanged: (s) => theme.set(s.first),
          ),
        ),
        CardTile(spaced: true,
          leading: const Icon(Icons.battery_saver_outlined),
          title: const Text('السماح بالعمل في الخلفية'),
          subtitle: const Text('حتى لا يوقف النظام التتبع عند إطفاء الشاشة.'),
          onTap: () => Permission.ignoreBatteryOptimizations.request(),
        ),
        CardTile(spaced: true,
          leading: const Icon(Icons.location_off_outlined),
          title: const Text('إلغاء موافقة التتبع'),
          onTap: () => _revokeConsent(context),
        ),
        CardTile(spaced: true,
          leading: const Icon(Icons.system_update_outlined),
          title: const Text('التحقق من تحديثات التطبيق'),
          onTap: () => AppUpdater.check(context, manual: true),
        ),
        const SizedBox(height: Gap.sm),
        CardTile(spaced: true,
          leading: Icon(Icons.logout, color: t.colorScheme.error),
          title: Text('خروج', style: TextStyle(color: t.colorScheme.error, fontWeight: FontWeight.w700)),
          onTap: () => _logout(context),
        ),
      ],
    );
  }
}
