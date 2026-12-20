import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/crud/crud_list_screen.dart';
import '../../core/guides/guides.dart';
import '../../core/forms/form_screen.dart';
import '../../core/theme/app_theme.dart';
import '../../core/update/app_updater.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../activity_log/activity_log_screen.dart';
import '../resources/hotspot_resources.dart';
import '../resources/messaging_resources.dart';
import '../resources/network_resources.dart';
import '../resources/pppoe_resources.dart';
import '../resources/radius_resources.dart';
import '../resources/settings_resources.dart';
import '../resources/team_resources.dart';
import '../agents/agent_deposit_list_screen.dart';
import '../auth/auth_provider.dart';
import '../../models/admin_user.dart';
import '../approvals/approval_list_screen.dart';
import '../collector_settlements/collector_settlement_screen.dart';
import '../invoices/invoice_list_screen.dart';
import '../keuangan/biaya_screen.dart';
import '../keuangan/keuangan_screen.dart';
import '../manual_payments/manual_payment_list_screen.dart';
import '../notifications/notifications_screen.dart';
import '../network_hub/network_inventory_screen.dart';
import '../network_hub/starlink_screen.dart';
import '../network_map/network_map_screen.dart';
import '../payment_proofs/payment_proof_list_screen.dart';
import '../profile/profile_screen.dart';
import '../push_broadcast/push_broadcast_screen.dart';
import '../reports/report_screens.dart';
import '../referrals/referral_list_screen.dart';
import '../registrations/registration_list_screen.dart';
import '../sessions/session_list_screen.dart';
import '../suspend_requests/suspend_request_list_screen.dart';
import '../topup_requests/topup_request_list_screen.dart';

class _Entry {
  const _Entry(this.icon, this.label, this.hint, this.tone, this.builder, {this.group = ''});
  final IconData icon;
  final String label;
  final String hint;
  final Tone tone;
  final WidgetBuilder builder;

  /// Sub-heading inside its category, same as the web sidebar's sub-menus.
  final String group;
}

class _Category {
  const _Category(this.title, this.icon, this.tone, this.entries);
  final String title;
  final IconData icon;
  final Tone tone;
  final List<_Entry> entries;
}

/// "Lainnya" tab: every module beyond the primary tabs. Categories and
/// sub-groups follow the web sidebar, and the search box finds any entry by
/// name, description, or group.
class MoreMenuScreen extends StatefulWidget {
  const MoreMenuScreen({super.key});

  @override
  State<MoreMenuScreen> createState() => _MoreMenuScreenState();
}

class _MoreMenuScreenState extends State<MoreMenuScreen> {
  String _query = '';
  final _search = TextEditingController();
  final _open = <String>{};

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  static WidgetBuilder _crud(CrudConfig Function() c) =>
      (_) => CrudListScreen(config: c());
  static WidgetBuilder _settings(SettingsFormScreen Function() s) =>
      (_) => s();

  static final _invoices = _Entry(Icons.receipt_long_rounded, 'الفاتورة', 'قائمة الفواتير والدفع وإرسال التذكيرات', Tone.success, (_) => const GuideScope(path: '/admin/invoices', child: InvoiceListScreen()));

  static final _guide = _Entry(Icons.menu_book_rounded, 'مركز الإرشاد', 'خطوات الإعداد وطريقة استخدام كل قائمة', Tone.primary, (_) => const GuideHubScreen());

  static final _sections = <_Category>[
    _Category(
      'المشتركون والخدمات',
      Icons.people_alt_rounded,
      Tone.primary,
      [
        _Entry(Icons.person_add_alt_1_rounded, 'التسجيلات الجديدة', 'طلبات التسجيل من صفحة الاشتراك', Tone.accent, (_) => const RegistrationListScreen(), group: 'PPPoE'),
        _Entry(Icons.how_to_reg_rounded, 'الاعتمادات', 'حسابات الفنيين والإحالات بانتظار المراجعة', Tone.primary, (_) => const ApprovalListScreen(), group: 'PPPoE'),
        _Entry(Icons.pause_circle_outline_rounded, 'طلبات الإيقاف المؤقت', 'إيقاف مؤقت للاشتراك', Tone.warning, (_) => const SuspendRequestListScreen(), group: 'PPPoE'),
        _Entry(Icons.speed_rounded, 'باقات PPPoE', 'الأسعار والسرعات ومزامنة RADIUS وMikroTik', Tone.primary, _crud(pppoeProfilesConfig), group: 'PPPoE'),
        _Entry(Icons.map_rounded, 'المناطق', 'مناطق التغطية والخدمة', Tone.accent, _crud(pppoeAreasConfig), group: 'PPPoE'),
        _Entry(Icons.engineering_rounded, 'فنيو التركيب', 'فنيو التركيب لتصنيف المشتركين والتقارير', Tone.accent, _crud(installersConfig), group: 'PPPoE'),
        _Entry(Icons.extension_rounded, 'الخدمات الإضافية', 'إضافات الفواتير (IP عام وغيرها)', Tone.violet, _crud(addonTypesConfig), group: 'PPPoE'),
        _Entry(Icons.confirmation_number_rounded, 'كروت الهوتسبوت', 'إنشاء وتعديل وحذف وإرسال الكروت', Tone.primary, _crud(vouchersConfig), group: 'Hotspot'),
        _Entry(Icons.wifi_rounded, 'باقات الهوتسبوت', 'الأسعار والسرعات والحصص', Tone.accent, _crud(hotspotProfilesConfig), group: 'Hotspot'),
        _Entry(Icons.print_rounded, 'قوالب الكروت', 'تصميم وطباعة الكروت', Tone.violet, _crud(voucherTemplatesConfig), group: 'Hotspot'),
        _Entry(Icons.shopping_bag_rounded, 'طلبات الكروت الإلكترونية', 'مشتريات الكروت عبر الإنترنت', Tone.violet, _crud(evoucherOrdersConfig), group: 'Hotspot'),
        _Entry(Icons.storefront_rounded, 'الوكلاء', 'الموزعون والأرصدة والمبيعات', Tone.accent, _crud(agentsConfig), group: 'الوكلاء'),
        _Entry(Icons.leaderboard_rounded, 'تقارير الوكلاء', 'المبيعات والعمولات والمخزون لكل وكيل', Tone.accent, (_) => const AgentReportScreen(), group: 'الوكلاء'),
        _Entry(Icons.card_giftcard_rounded, 'الإحالات', 'مكافآت إحالة المشتركين', Tone.accent, (_) => const ReferralListScreen(), group: 'الإحالات'),
        _Entry(Icons.card_giftcard_rounded, 'برنامج الإحالة', 'قيمة وشروط المكافآت', Tone.accent, _settings(referralSettings), group: 'الإحالات'),
      ],
    ),
    _Category(
      'المالية',
      Icons.account_balance_wallet_rounded,
      Tone.success,
      [
        _Entry(Icons.receipt_rounded, 'المدفوعات اليدوية', 'إيصالات التحويل من المشتركين', Tone.success, (_) => const ManualPaymentListScreen(), group: 'الدفع'),
        _Entry(Icons.credit_card_rounded, 'وسائل الدفع اليمنية', 'الكريمي، جوالي، كاش، فلوسك، محفظتي', Tone.success, (_) => const PaymentGatewayScreen(), group: 'الدفع'),
        _Entry(Icons.account_balance_rounded, 'الحسابات البنكية', 'حسابات التحويل اليدوي', Tone.success, _crud(bankAccountsConfig), group: 'الدفع'),
        _Entry(Icons.receipt_long_rounded, 'سجل المعاملات', 'جميع الإيرادات والمصاريف ورصيد الصندوق', Tone.primary, (_) => const KeuanganScreen(), group: 'الصندوق والتسويات'),
        _Entry(Icons.north_east_rounded, 'المصاريف التشغيلية', 'الإنترنت والرواتب والمعدات والإيجار مقابل الإيرادات', Tone.danger, (_) => const BiayaScreen(), group: 'الصندوق والتسويات'),
        _Entry(Icons.category_rounded, 'تصنيفات المالية', 'أنواع الإيرادات والمصاريف', Tone.primary, _crud(keuanganCategoriesConfig), group: 'الصندوق والتسويات'),
        _Entry(Icons.savings_rounded, 'شحن الرصيد', 'شحن رصيد المشتركين مسبق الدفع', Tone.success, (_) => const TopupRequestListScreen(), group: 'الصندوق والتسويات'),
        _Entry(Icons.account_balance_wallet_rounded, 'إيداعات الوكلاء', 'شحن رصيد الوكلاء عبر التحويل', Tone.success, (_) => const AgentDepositListScreen(), group: 'الصندوق والتسويات'),
        _Entry(Icons.badge_rounded, 'تسويات المحصّلين', 'ملخص الفواتير المحصّلة لكل محصّل', Tone.warning, (_) => const CollectorSettlementScreen(), group: 'الصندوق والتسويات'),
        _Entry(Icons.image_search_rounded, 'إثبات الدفع من المحصّل', 'صور إيصالات التحصيل الميداني', Tone.success, (_) => const PaymentProofListScreen(), group: 'الصندوق والتسويات'),
        _Entry(Icons.summarize_rounded, 'التقرير', 'الفواتير والمدفوعات والمشتركون حسب الباقة', Tone.primary, (_) => const LaporanScreen(), group: 'التقرير'),
        _Entry(Icons.receipt_long_rounded, 'ملخص الكروت', 'مبيعات الكروت حسب الدفعة', Tone.violet, (_) => const RekapVoucherScreen(), group: 'التقرير'),
      ],
    ),
    _Category(
      'الشبكة',
      Icons.lan_rounded,
      Tone.accent,
      [
        _Entry(Icons.wifi_tethering_rounded, 'الجلسات النشطة', 'مشتركو PPPoE والهوتسبوت المتصلون الآن', Tone.success, (_) => const SessionListScreen(), group: 'المراقبة'),
        _Entry(Icons.inventory_2_rounded, 'جرد أجهزة الشبكة', 'نقاط الوصول والهوائيات والأجهزة الطرفية', Tone.accent, (_) => const NetworkInventoryScreen(), group: 'المراقبة'),
        _Entry(Icons.satellite_alt_rounded, 'ستارلينك', 'ربط الصحون والتنبيهات والقراءات الأخيرة', Tone.violet, (_) => const StarlinkScreen(), group: 'المراقبة'),
        _Entry(Icons.router_rounded, 'الراوترات / NAS', 'راوترات MikroTik وإعدادات RADIUS', Tone.primary, _crud(routersConfig), group: 'الراوترات'),
        _Entry(Icons.vpn_lock_rounded, 'VPN Server', 'MikroTik CHR / VPS, L2TP/PPTP/SSTP', Tone.violet, _crud(vpnServersConfig), group: 'الراوترات'),
        _Entry(Icons.vpn_key_rounded, 'VPN Client', 'راوترات NAS عبر VPN (WireGuard/L2TP)', Tone.violet, _crud(vpnClientsConfig), group: 'الراوترات'),
        _Entry(Icons.security_rounded, 'FreeRADIUS', 'الحالة، إعادة التشغيل، الإعدادات، radcheck، السجلات', Tone.accent, (_) => const FreeradiusScreen(), group: 'FreeRADIUS'),
        _Entry(Icons.lan_rounded, 'IP Pool RADIUS', 'نطاقات عناوين IP وربطها بالمجموعات', Tone.accent, _crud(ipPoolsConfig), group: 'FreeRADIUS'),
      ],
    ),
    _Category(
      'البنية التحتية',
      Icons.device_hub_rounded,
      Tone.violet,
      [
        _Entry(Icons.map_rounded, 'خريطة الشبكة', 'أجهزة الشبكة والمشتركون على الخريطة', Tone.primary, (_) => const NetworkMapScreen(), group: 'طوبولوجيا الشبكة'),
        _Entry(Icons.storage_rounded, 'Server', 'خادم الفوترة / VPS على الخريطة', Tone.neutral, _crud(serversConfig), group: 'طوبولوجيا الشبكة'),
      ],
    ),
    _Category(
      'الإدارة',
      Icons.admin_panel_settings_rounded,
      Tone.warning,
      [
        _Entry(Icons.groups_rounded, 'الموظفون والفريق', 'حسابات الإدارة والصلاحيات', Tone.primary, _crud(staffConfig), group: 'الفريق'),
        _Entry(Icons.badge_rounded, 'المحصّل', 'المحصّلون الميدانيون حسب المنطقة', Tone.warning, _crud(collectorsConfig), group: 'الفريق'),
        _Entry(Icons.engineering_rounded, 'الفنيون الميدانيون', 'حسابات تطبيق الفنيين', Tone.accent, _crud(techniciansConfig), group: 'الفريق'),
        _Entry(Icons.history_rounded, 'سجل النشاط', 'تتبع عمليات المستخدمين', Tone.neutral, (_) => const ActivityLogScreen(), group: 'الفريق'),
        _Entry(Icons.business_rounded, 'ملف الشركة', 'الاسم والشعار والرابط والمنطقة الزمنية', Tone.neutral, _settings(companySettings), group: 'الإعدادات'),
        _Entry(Icons.short_text_rounded, 'تذييل البوابات', 'نص التذييل لكل بوابة', Tone.neutral, _settings(footerSettings), group: 'الإعدادات'),
        _Entry(Icons.photo_rounded, 'لافتات العروض', 'لافتات بوابة المشتركين', Tone.violet, _crud(promoBannersConfig), group: 'الإعدادات'),
        _Entry(Icons.map_outlined, 'الخريطة', 'مركز الخرائط وتوجيه الشبكة', Tone.neutral, _settings(mapSettings), group: 'الإعدادات'),
        _Entry(Icons.verified_user_rounded, 'أمان الحساب (2FA)', 'التحقق بخطوتين', Tone.success, (_) => const TwoFactorSettingsScreen(), group: 'الإعدادات'),
        _Entry(Icons.schedule_rounded, 'المهام المجدولة', 'المهام المجدولة وسجل التنفيذ', Tone.accent, _crud(cronConfig), group: 'الإعدادات'),
        _Entry(Icons.backup_rounded, 'النسخ الاحتياطي لقاعدة البيانات', 'إنشاء وتنزيل واستعادة', Tone.accent, _crud(databaseBackupsConfig), group: 'الإعدادات'),
        _Entry(Icons.system_update_rounded, 'النظام والتحديثات', 'الإصدار وتحديث نظام الخادم', Tone.accent, (_) => const SystemUpdateScreen(), group: 'الإعدادات'),
        _Entry(Icons.cloud_rounded, 'Cloudflare Tunnel', 'وصول عام بدون IP ثابت', Tone.accent, (_) => const CloudflareTunnelScreen(), group: 'الإعدادات'),
        _Entry(Icons.android_rounded, 'Build APK', 'تطبيقات الإدارة والمشترك والفني والوكيل', Tone.accent, (_) => const ApkBuilderScreen(), group: 'الإعدادات'),
        _Entry(Icons.settings_rounded, 'الملف الشخصي والمظهر', 'المظهر، الخادم، تسجيل الخروج', Tone.neutral, (_) => const ProfileScreen(), group: 'الإعدادات'),
        _Entry(Icons.system_update_rounded, 'تحديث التطبيق', 'الإصدار المثبت وتحديث APK', Tone.primary, (_) => const AppUpdateScreen(), group: 'الإعدادات'),
      ],
    ),
    _Category(
      'الإشعارات',
      Icons.notifications_active_rounded,
      Tone.danger,
      [
        _Entry(Icons.notifications_rounded, 'الإشعارات', 'إشعارات النظام للإدارة', Tone.warning, (_) => const NotificationsScreen(), group: 'الإشعارات'),
        _Entry(Icons.campaign_rounded, 'إرسال إشعار جماعي', 'إرسال إشعار فوري لتطبيق المشترك', Tone.primary, (_) => const PushBroadcastScreen(), group: 'الإشعارات'),
        _Entry(Icons.chat_rounded, 'إرسال عبر واتساب', 'رسالة فردية أو بث جماعي', Tone.success, (_) => const WhatsappSendScreen(), group: 'WhatsApp'),
        _Entry(Icons.hub_rounded, 'Provider WhatsApp', 'البوابة، رمز QR، اختبار الإرسال', Tone.success, _crud(whatsappProvidersConfig), group: 'WhatsApp'),
        _Entry(Icons.text_snippet_rounded, 'Template WhatsApp', 'قوالب الرسائل التلقائية', Tone.success, _crud(whatsappTemplatesConfig), group: 'WhatsApp'),
        _Entry(Icons.alarm_rounded, 'التذكيرات ورموز OTP', 'جدول تذكيرات فواتير واتساب', Tone.success, _settings(whatsappReminderSettings), group: 'WhatsApp'),
        _Entry(Icons.history_rounded, 'سجل واتساب', 'الرسائل المرسلة والفاشلة', Tone.success, _crud(whatsappHistoryConfig), group: 'WhatsApp'),
        _Entry(Icons.mail_rounded, 'Email SMTP', 'خادم البريد الإلكتروني والإشعارات', Tone.primary, _settings(emailSettings), group: 'Email'),
        _Entry(Icons.drafts_rounded, 'Template Email', 'قوالب البريد التلقائي', Tone.primary, _crud(emailTemplatesConfig), group: 'Email'),
        _Entry(Icons.outbox_rounded, 'سجل البريد الإلكتروني', 'رسائل البريد المرسلة والفاشلة', Tone.primary, _crud(emailHistoryConfig), group: 'Email'),
        _Entry(Icons.send_rounded, 'Telegram Backup', 'النسخ الاحتياطي والتقارير إلى تيليجرام', Tone.accent, _settings(telegramSettings), group: 'Telegram'),
        _Entry(Icons.smart_toy_rounded, 'Bot Telegram', 'أوامر فحص المشتركين والإشارة', Tone.accent, _settings(telegramBotSettings), group: 'Telegram'),
      ],
    ),
  ];

  static const _globalOnly = {
    'VPN Server', 'VPN Client', 'Server', 'Cloudflare Tunnel', 'IP Pool RADIUS', 'FreeRADIUS',
    'النسخ الاحتياطي لقاعدة البيانات', 'النظام والتحديثات', 'المهام المجدولة', 'الموظفون والفريق',
    'الإشعارات', 'Build APK', 'تسويات المحصّلين', 'المحصّل', 'الفنيون الميدانيون',
  };

  static bool _visible(AdminUser? user, _Entry entry) {
    if (user == null) return false;
    final name = entry.label;
    if (_globalOnly.contains(name)) return user.isSuperAdmin;
    if (const {'تحديث التطبيق', 'الملف الشخصي والمظهر', 'أمان الحساب (2FA)'}.contains(name)) return true;
    final key = adminRoutePermissions[_guidePaths[name]] ?? _permissions[name];
    return key != null && user.can(key);
  }

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AuthProvider>().user;
    // Only what this account's role can open (same keys as the web sidebar).
    final categories = [
      for (final c in _sections) (c, [for (final e in c.entries) if (_visible(user, e)) e]),
    ].where((c) => c.$2.isNotEmpty).toList();

    final q = _query.trim().toLowerCase();
    final searching = q.isNotEmpty;
    final results = <(_Category, _Entry)>[
      if (searching)
        for (final (c, entries) in categories)
          for (final e in entries)
            if ('${e.label} ${e.hint} ${e.group} ${c.title}'.toLowerCase().contains(q)) (c, e),
    ];

    return Scaffold(
      appBar: AppBar(title: const Text('المزيد')),
      body: Column(
        children: [
          SearchField(
            hint: 'ابحث في القائمة، مثل: الكروت، الراوتر، واتساب',
            controller: _search,
            onChanged: (v) => setState(() => _query = v),
          ),
          Expanded(
            child: searching
                ? _SearchResults(
                    results: results,
                    query: _query.trim(),
                    onClear: () => setState(() {
                      _query = '';
                      _search.clear();
                    }),
                  )
                : ListView(
                    padding: EdgeInsets.fromLTRB(Gap.page, Gap.md, Gap.page, listBottomPadding(context)),
                    children: [
                      if (user?.can('invoices.view') == true) ...[
                        Card(clipBehavior: Clip.antiAlias, child: _Row(entry: _invoices)),
                        const SizedBox(height: Gap.sm),
                      ],
                      Card(clipBehavior: Clip.antiAlias, child: _Row(entry: _guide)),
                      const SizedBox(height: Gap.md),
                      for (final (c, entries) in categories) ...[
                        _CategoryCard(
                          category: c,
                          entries: entries,
                          open: _open.contains(c.title),
                          onToggle: () => setState(() => _open.contains(c.title) ? _open.remove(c.title) : _open.add(c.title)),
                        ),
                        const SizedBox(height: Gap.sm),
                      ],
                      const SizedBox(height: Gap.md),
                      const _LogoutButton(),
                    ],
                  ),
          ),
        ],
      ),
    );
  }
}

/// Sign-out sits on the menu itself (outside every category) so it is one
/// tap from the tab bar instead of buried under Profil & Tampilan.
class _LogoutButton extends StatelessWidget {
  const _LogoutButton();

  Future<void> _logout(BuildContext context) async {
    final auth = context.read<AuthProvider>();
    final ok = await confirmAction(
      context,
      title: 'خروج',
      message: 'تحتاج لتسجيل الدخول مجددًا لفتح التطبيق.',
      confirmLabel: 'خروج',
      destructive: true,
    );
    if (!ok || !context.mounted) return;
    Navigator.of(context).popUntil((r) => r.isFirst);
    auth.logout();
  }

  @override
  Widget build(BuildContext context) {
    final danger = context.tone(Tone.danger);
    return OutlinedButton.icon(
      onPressed: () => _logout(context),
      style: OutlinedButton.styleFrom(
        foregroundColor: danger,
        side: BorderSide(color: danger.withValues(alpha: 0.5)),
      ),
      icon: const Icon(Icons.logout_rounded, size: 18),
      label: const Text('خروج'),
    );
  }
}

/// One web-sidebar category: a header with its icon and entry count that
/// expands to the entries, grouped under their sub-headings.
class _CategoryCard extends StatelessWidget {
  const _CategoryCard({required this.category, required this.entries, required this.open, required this.onToggle});
  final _Category category;
  final List<_Entry> entries;
  final bool open;
  final VoidCallback onToggle;

  @override
  Widget build(BuildContext context) {
    final children = <Widget>[];
    String? lastGroup;
    for (final e in entries) {
      if (e.group != lastGroup && e.group.isNotEmpty) {
        children.add(Padding(
          padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.md, Gap.lg, Gap.xs),
          child: Text(
            e.group.toUpperCase(),
            style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, letterSpacing: 0.6, color: context.colors.onSurfaceVariant),
          ),
        ));
      } else if (lastGroup != null) {
        children.add(const Divider(indent: 68, height: 1));
      }
      lastGroup = e.group;
      children.add(_Row(entry: e));
    }
    return Card(
      clipBehavior: Clip.antiAlias,
      child: Column(
        children: [
          InkWell(
            onTap: onToggle,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.sm, Gap.md, Gap.sm),
              child: Row(
                children: [
                  RoleIconTile(icon: category.icon, color: context.tone(category.tone), size: 36),
                  const SizedBox(width: Gap.md),
                  Expanded(child: Text(category.title, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800))),
                  Text('${entries.length}', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: context.colors.onSurfaceVariant)),
                  const SizedBox(width: Gap.xs),
                  Icon(open ? Icons.expand_less_rounded : Icons.expand_more_rounded, color: context.colors.onSurfaceVariant),
                ],
              ),
            ),
          ),
          if (open) ...[const Divider(height: 1), ...children, const SizedBox(height: Gap.sm)],
        ],
      ),
    );
  }
}

class _SearchResults extends StatelessWidget {
  const _SearchResults({required this.results, required this.query, required this.onClear});
  final List<(_Category, _Entry)> results;
  final String query;
  final VoidCallback onClear;

  @override
  Widget build(BuildContext context) {
    if (results.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(Gap.page),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.search_off_rounded, size: 40, color: context.colors.outline),
              const SizedBox(height: Gap.sm),
              Text('Menu "$query" غير موجود', style: const TextStyle(fontWeight: FontWeight.w700)),
              const SizedBox(height: Gap.xs),
              Text(
                'جرّب اسمًا آخر أو امسح البحث لعرض جميع الأقسام.',
                textAlign: TextAlign.center,
                style: TextStyle(color: context.colors.onSurfaceVariant),
              ),
              const SizedBox(height: Gap.md),
              OutlinedButton(onPressed: onClear, child: const Text('مسح البحث')),
            ],
          ),
        ),
      );
    }
    return ListView(
      padding: EdgeInsets.fromLTRB(Gap.page, Gap.md, Gap.page, listBottomPadding(context)),
      children: [
        Padding(
          padding: const EdgeInsets.only(left: 2, bottom: Gap.sm),
          child: Text(
            'تم العثور على ${results.length} قائمة',
            style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: context.colors.onSurfaceVariant),
          ),
        ),
        Card(
          clipBehavior: Clip.antiAlias,
          child: Column(
            children: [
              for (var i = 0; i < results.length; i++) ...[
                if (i > 0) const Divider(indent: 68, height: 1),
                _Row(entry: results[i].$2, trail: [results[i].$1.title, results[i].$2.group].where((s) => s.isNotEmpty).join(' > ')),
              ],
            ],
          ),
        ),
      ],
    );
  }
}

/// The permission each menu entry's API checks (the same key the web
/// sidebar uses for that page), so a role only sees what it can open.
/// Unmapped entries are hidden unless explicitly allowed by _visible.
const _permissions = <String, String>{
  'التسجيلات الجديدة': 'registrations.view',
  'الاعتمادات': 'registrations.approve',
  'طلبات الإيقاف المؤقت': 'customers.view',
  'باقات PPPoE': 'customers.view',
  'المناطق': pppoeAreasViewPermission,
  'الخدمات الإضافية': 'customers.view',
  'فنيو التركيب': 'customers.view',
  'IP Pool RADIUS': 'settings.view',
  'المدفوعات اليدوية': 'invoices.view',
  'إثبات الدفع من المحصّل': 'keuangan.view',
  'تسويات المحصّلين': 'keuangan.view',
  'شحن الرصيد': 'invoices.approve',
  'سجل المعاملات': 'keuangan.view',
  'المصاريف التشغيلية': 'keuangan.view',
  'تصنيفات المالية': 'keuangan.categories',
  'الإحالات': 'customers.view',
  'بوابات الدفع': 'settings.payment',
  'الحسابات البنكية': 'settings.payment',
  'التقرير': 'reports.view',
  'ملخص الكروت': 'reports.view',
  'تقارير الوكلاء': 'reports.view',
  'كروت الهوتسبوت': 'vouchers.view',
  'باقات الهوتسبوت': 'hotspot.view',
  'قوالب الكروت': 'vouchers.view',
  'طلبات الكروت الإلكترونية': 'invoices.view',
  'الوكلاء': 'hotspot.view',
  'إيداعات الوكلاء': 'invoices.approve',
  'خريطة الشبكة': 'network.view',
  'الجلسات النشطة': 'sessions.view',
  'جرد أجهزة الشبكة': 'routers.view',
  'ستارلينك': 'network.view',
  'الراوترات / NAS': 'routers.view',
  'Server': 'network.view',
  'VPN Server': 'routers.view',
  'VPN Client': 'routers.view',
  'FreeRADIUS': 'settings.view',
  'المهام المجدولة': 'settings.cron',
  'النسخ الاحتياطي لقاعدة البيانات': 'settings.view',
  'Cloudflare Tunnel': 'settings.view',
  'النظام والتحديثات': 'settings.view',
  'Build APK': 'settings.view',
  'إرسال إشعار جماعي': 'notifications.manage',
  'إرسال عبر واتساب': 'whatsapp.send',
  'Provider WhatsApp': 'whatsapp.providers',
  'Template WhatsApp': 'whatsapp.templates',
  'التذكيرات ورموز OTP': 'whatsapp.view',
  'سجل واتساب': 'whatsapp.view',
  'Email SMTP': 'settings.view',
  'Template Email': 'settings.view',
  'سجل البريد الإلكتروني': 'settings.view',
  'Telegram Backup': 'settings.view',
  'Bot Telegram': 'settings.view',
  'الإشعارات': 'notifications.view',
  'الموظفون والفريق': 'users.view',
  'المحصّل': 'users.view',
  'الفنيون الميدانيون': 'users.view',
  'سجل النشاط': 'settings.view',
  'ملف الشركة': 'settings.view',
  'تذييل البوابات': 'settings.view',
  'لافتات العروض': 'settings.view',
  'برنامج الإحالة': 'settings.view',
  'الخريطة': 'settings.view',
};

/// The web page each menu entry mirrors, for the دليل الاستخدام button of the
/// screen it opens. Entries without a web counterpart have none.
const _guidePaths = <String, String>{
  'التسجيلات الجديدة': '/admin/pppoe/registrations',
  'الاعتمادات': '/admin/pppoe/approvals',
  'طلبات الإيقاف المؤقت': '/admin/suspend-requests',
  'باقات PPPoE': '/admin/pppoe/profiles',
  'المناطق': '/admin/pppoe/areas',
  'الخدمات الإضافية': '/admin/pppoe/addons',
  'فنيو التركيب': '/admin/pppoe/installers',
  'IP Pool RADIUS': '/admin/ippool',
  'المدفوعات اليدوية': '/admin/manual-payments',
  'إثبات الدفع من المحصّل': '/admin/payment-proofs',
  'تسويات المحصّلين': '/admin/collector-settlements',
  'سجل المعاملات': '/admin/keuangan',
  'المصاريف التشغيلية': '/admin/keuangan/pengeluaran',
  'تصنيفات المالية': '/admin/keuangan',
  'الإحالات': '/admin/referrals',
  'بوابات الدفع': '/admin/payment-gateway',
  'الحسابات البنكية': '/admin/payment/bank-accounts',
  'التقرير': '/admin/laporan',
  'ملخص الكروت': '/admin/hotspot/rekap-voucher',
  'تقارير الوكلاء': '/admin/hotspot/agent-report',
  'كروت الهوتسبوت': '/admin/hotspot/voucher',
  'باقات الهوتسبوت': '/admin/hotspot/profile',
  'قوالب الكروت': '/admin/hotspot/template',
  'طلبات الكروت الإلكترونية': '/admin/hotspot/evoucher',
  'الوكلاء': '/admin/hotspot/agent',
  'إيداعات الوكلاء': '/admin/hotspot/agent/deposits',
  'خريطة الشبكة': '/admin/network/unified-map',
  'الجلسات النشطة': '/admin/sessions/pppoe',
  'جرد أجهزة الشبكة': '/admin/network/inventory',
  'ستارلينك': '/admin/network/starlink',
  'الراوترات / NAS': '/admin/network/routers',
  'VPN Server': '/admin/network/vpn-server',
  'VPN Client': '/admin/network/vpn-client',
  'FreeRADIUS': '/admin/freeradius/status',
  'المهام المجدولة': '/admin/settings/cron',
  'النسخ الاحتياطي لقاعدة البيانات': '/admin/settings/database',
  'Cloudflare Tunnel': '/admin/settings/cloudflare-tunnel',
  'النظام والتحديثات': '/admin/system',
  'Build APK': '/admin/download-apk',
  'إرسال إشعار جماعي': '/admin/notifications/push',
  'إرسال عبر واتساب': '/admin/settings/whatsapp',
  'Provider WhatsApp': '/admin/settings/whatsapp',
  'Template WhatsApp': '/admin/settings/whatsapp',
  'التذكيرات ورموز OTP': '/admin/settings/whatsapp',
  'سجل واتساب': '/admin/settings/whatsapp',
  'Email SMTP': '/admin/settings/email',
  'Template Email': '/admin/settings/email',
  'سجل البريد الإلكتروني': '/admin/settings/email',
  'Telegram Backup': '/admin/settings/telegram',
  'Bot Telegram': '/admin/settings/telegram-bot',
  'الإشعارات': '/admin/notifications',
  'الموظفون والفريق': '/admin/management',
  'المحصّل': '/admin/collectors',
  'الفنيون الميدانيون': '/admin/technicians',
  'سجل النشاط': '/admin/logs/activity',
  'ملف الشركة': '/admin/settings/company',
  'تذييل البوابات': '/admin/settings/footer',
  'لافتات العروض': '/admin/settings/promo-banner',
  'برنامج الإحالة': '/admin/settings/referral',
  'أمان الحساب (2FA)': '/admin/settings/security',
};

class _Row extends StatelessWidget {
  const _Row({required this.entry, this.trail});
  final _Entry entry;

  /// Where this entry lives (category > group); shown in search results.
  final String? trail;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: () {
        final path = _guidePaths[entry.label];
        Navigator.of(context).push(MaterialPageRoute(
          builder: path == null ? entry.builder : (ctx) => GuideScope(path: path, child: entry.builder(ctx)),
        ));
      },
      child: Padding(
        padding: const EdgeInsets.fromLTRB(Gap.lg, Gap.sm, Gap.md, Gap.sm),
        child: Row(
          children: [
            RoleIconTile(icon: entry.icon, color: context.tone(entry.tone), size: 34),
            const SizedBox(width: Gap.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(entry.label, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 1),
                  Text(
                    trail == null ? entry.hint : '${entry.hint}\n$trail',
                    maxLines: trail == null ? 1 : 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 12, color: context.colors.onSurfaceVariant),
                  ),
                ],
              ),
            ),
            Icon(Icons.chevron_right_rounded, color: context.colors.onSurfaceVariant),
          ],
        ),
      ),
    );
  }
}

/// Entry point for the web "Kirim WhatsApp" page: single or broadcast.
class WhatsappSendScreen extends StatelessWidget {
  const WhatsappSendScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('إرسال عبر واتساب')),
      body: ListView(
        padding: EdgeInsets.fromLTRB(Gap.page, Gap.page, Gap.page, listBottomPadding(context)),
        children: [
          EntityTile(
            icon: Icons.person_rounded,
            tone: Tone.success,
            title: 'رسالة إلى رقم واحد',
            subtitle: 'إرسال سريع إلى أي رقم',
            onTap: () => sendWhatsappSingle(context),
          ),
          const SizedBox(height: Gap.sm),
          EntityTile(
            icon: Icons.groups_rounded,
            tone: Tone.success,
            title: 'رسالة جماعية للمشتركين',
            subtitle: 'تصفية حسب الحالة والباقة والراوتر',
            onTap: () => sendWhatsappBroadcast(context),
          ),
        ],
      ),
    );
  }
}
