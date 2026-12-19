import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../auth/auth_provider.dart';

import '../../core/theme/feature_colors.dart';
import '../more/guide_screen.dart';
import '../renewal/renewal_screen.dart';
import '../speedtest/speedtest_screen.dart';
import '../suspend/suspend_screen.dart';
import '../topup/topup_screen.dart';
import '../upgrade/upgrade_screen.dart';
import '../wifi/wifi_screen.dart';

class _HubItem {
  const _HubItem(this.icon, this.accent, this.title, this.subtitle, this.page);
  final IconData icon;
  final FeatureAccent accent;
  final String title;
  final String subtitle;
  final Widget? page;
}

class _HubBody extends StatelessWidget {
  const _HubBody({
    required this.title,
    required this.intro,
    required this.items,
  });
  final String title;
  final String intro;
  final List<_HubItem> items;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: LayoutBuilder(
        builder: (context, c) {
          final cols = c.maxWidth >= 840 ? 3 : (c.maxWidth >= 600 ? 2 : 1);
          return ListView(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 28),
            children: [
              Padding(
                padding: const EdgeInsets.only(left: 4, bottom: 12),
                child: Text(
                  intro,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
              ),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final item in items)
                    SizedBox(
                      width: (c.maxWidth - 32 - (cols - 1) * 8) / cols,
                      child: _HubCard(item: item),
                    ),
                ],
              ),
            ],
          );
        },
      ),
    );
  }
}

class _HubCard extends StatelessWidget {
  const _HubCard({required this.item});
  final _HubItem item;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Card(
      margin: EdgeInsets.zero,
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: item.page == null ? null : () => Navigator.of(
          context,
        ).push(MaterialPageRoute(builder: (_) => item.page!)),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
          child: Row(
            children: [
              FeatureIconTile(
                icon: item.icon,
                accent: item.accent,
                size: 40,
                radius: 11,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      item.title,
                      style: Theme.of(context).textTheme.titleSmall,
                    ),
                    const SizedBox(height: 2),
                    Text(
                      item.subtitle,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: scheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
              Icon(
                item.page == null ? Icons.info_outline_rounded : Icons.chevron_right_rounded,
                size: 20,
                color: scheme.onSurfaceVariant,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// "Paket" tab: everything about the subscription in one place.
class PackageHubScreen extends StatelessWidget {
  const PackageHubScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    return _HubBody(
      title: 'الباقة',
      intro: 'إدارة اشتراكك ورصيدك.',
      items: [
        _HubItem(
          Icons.event_repeat_rounded,
          FeatureColors.renewal,
          'تجديد الاشتراك',
          'تمديد صلاحية الباقة',
          RenewalScreen(),
        ),
        _HubItem(
          Icons.trending_up_rounded,
          FeatureColors.upgrade,
          'ترقية / تغيير الباقة',
          'التحويل إلى باقة إنترنت أخرى',
          UpgradeScreen(),
        ),
        _HubItem(
          Icons.account_balance_wallet_rounded,
          FeatureColors.topup,
          'شحن الرصيد',
          'شحن الرصيد عبر التحويل البنكي أو المحفظة',
          TopupScreen(),
        ),
        _HubItem(
          Icons.router_rounded,
          FeatureColors.wifi,
          'شبكة واي فاي الخاصة بي',
          auth.wifiAvailable ? 'تغيير اسم شبكة الواي فاي وكلمة المرور' : auth.wifiReason,
          auth.wifiAvailable ? const WifiScreen() : null,
        ),
        _HubItem(
          Icons.pause_circle_outline_rounded,
          FeatureColors.suspend,
          'طلب إيقاف الاشتراك',
          'إيقاف مؤقت للاشتراك أثناء السفر',
          SuspendScreen(),
        ),
      ],
    );
  }
}

/// "Bantuan" tab: tickets, guide and the speed test.
class HelpHubScreen extends StatelessWidget {
  const HelpHubScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return const _HubBody(
      title: 'المساعدة',
      intro: 'تواجه مشكلة؟ ابدأ من هنا.',
      items: [
        _HubItem(
          Icons.network_check_rounded,
          FeatureColors.speedtest,
          'اختبار السرعة',
          'قياس سرعة الإنترنت الحالية',
          SpeedtestScreen(),
        ),
        _HubItem(
          Icons.menu_book_rounded,
          FeatureColors.ticket,
          'دليل الاستخدام',
          'شرح استخدام كل ميزة في التطبيق',
          GuideScreen(),
        ),
      ],
    );
  }
}
