import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api/api_client.dart';
import '../../core/crud/crud_list_screen.dart';
import '../../core/files.dart';
import '../../core/formatters.dart';
import '../../core/forms/field_spec.dart';
import '../../core/forms/form_screen.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/widgets/state_views.dart';
import '../../core/guides/guides.dart';

final _api = ApiClient.instance;

Json _map(dynamic res) => res is Map ? res.cast<String, dynamic>() : <String, dynamic>{};
String? _msg(dynamic res) => res is Map ? (res['message'] ?? res['msg'])?.toString() : null;

Future<String> Function(XFile) _uploadTo(String path) => (file) async {
  final res = await _api.upload(path, file.path, filename: file.name);
  final url = res is Map ? res['url']?.toString() : null;
  if (url == null) throw ApiException(_map(res)['error']?.toString() ?? 'فشل الرفع');
  return url;
};

const timezones = [
  ('Asia/Aden', 'توقيت اليمن · عدن / حضرموت (UTC+3)'),
];

Future<Json> _company() async => _map(await _api.get('/api/company'));

/// Profil perusahaan — /admin/settings/company.
SettingsFormScreen companySettings() => SettingsFormScreen(
  title: 'ملف الشركة',
  load: _company,
  fields: (_) => [
    FieldSpec('logo', 'الشعار', type: FieldType.image, uploader: _uploadTo('/api/upload/logo')),
    const FieldSpec('name', 'اسم الشركة', required: true),
    const FieldSpec('email', 'البريد الإلكتروني', type: FieldType.email),
    const FieldSpec('phone', 'هاتف / واتساب خدمة العملاء', type: FieldType.phone, hint: '+967 7XX XXX XXX'),
    const FieldSpec('adminPhone', 'هاتف الإدارة (للإشعارات)', type: FieldType.phone),
    const FieldSpec('address', 'العنوان', type: FieldType.multiline),
    const FieldSpec('baseUrl', 'رابط التطبيق', type: FieldType.url, helper: 'يُستخدم في روابط الدفع والإشعارات. مثال: https://billing.hadramout.ye'),
    const FieldSpec('timezone', 'المنطقة الزمنية', type: FieldType.select, options: timezones, helper: 'تغيير المنطقة الزمنية يتطلب إعادة تشغيل الخدمة.'),
    const FieldSpec('poweredBy', 'عبارة حقوق التشغيل'),
    const FieldSpec('customerIdPrefix', 'بادئة رقم المشترك', hint: 'SLF', helper: 'حروف كبيرة وأرقام، حتى 8 خانات.'),
    const FieldSpec(
      'invoiceGenerateDays',
      'إصدار الفاتورة قبل الاستحقاق بـ (أيام)',
      type: FieldType.integer,
      min: 1,
      max: 28,
      helper: 'تُصدر الفاتورة قبل تاريخ الاستحقاق بهذا العدد من الأيام.',
    ),
  ],
  save: (v, current) {
    final prefix = (v['customerIdPrefix'] as String? ?? '').toUpperCase().replaceAll(RegExp(r'[^A-Z0-9\-]'), '');
    return _api.post('/api/company', data: {...current, ...v, 'customerIdPrefix': prefix.length > 8 ? prefix.substring(0, 8) : prefix});
  },
  secondary: [
    FormAction('إعادة تشغيل الخدمة', Icons.restart_alt_rounded, (_) async {
      final res = _map(await _api.postLong('/api/settings/restart-services', data: {'services': 'all', 'delay': 2000}));
      return res['success'] == true
          ? (res['autoRestarted'] == true ? 'جارٍ إعادة تشغيل الخدمة. أعد فتح التطبيق بعد قليل.' : (str(res, 'message') ?? 'تم التطبيق.'))
          : 'إعادة التشغيل التلقائية غير متاحة: ${res['message'] ?? ''} شغّل pm2 restart all على الخادم.';
    }),
  ],
);

/// Footer tiap portal — /admin/settings/footer.
SettingsFormScreen footerSettings() => SettingsFormScreen(
  title: 'Footer Portal',
  load: _company,
  fields: (_) => const [
    FieldSpec('footerAdmin', 'Footer panel admin'),
    FieldSpec('footerCustomer', 'Footer portal مشترك'),
    FieldSpec('footerTechnician', 'تذييل تطبيق الفنيين'),
    FieldSpec('footerAgent', 'Footer portal agent'),
    FieldSpec('footerCollector', 'تذييل تطبيق المحصّل'),
  ],
  save: (v, current) => _api.post('/api/company', data: {...current, ...v}),
);

/// Rekening bank untuk transfer manual — /admin/payment/bank-accounts. The
/// accounts live as a JSON array on the company row.
CrudConfig bankAccountsConfig() {
  Future<void> write(List<Json> accounts) async {
    final c = await _company();
    await _api.post('/api/company', data: {...c, 'bankAccounts': accounts});
  }

  Future<List<Json>> current() async => extractList(await _company(), listKey: 'bankAccounts');

  return CrudConfig(
    title: 'الحسابات البنكية',
    noun: 'الحساب البنكي',
    icon: Icons.account_balance_rounded,
    tone: Tone.success,
    searchable: false,
    fetch: (_) => _company(),
    parse: (res) {
      final list = extractList(res, listKey: 'bankAccounts');
      return [
        for (var i = 0; i < list.length; i++) {...list[i], '_i': i},
      ];
    },
    idKey: '_i',
    titleOf: (b) => str(b, 'bankName') ?? '-',
    subtitleOf: (b) => str(b, 'accountNumber'),
    metaOf: (b) => 'a.n. ${b['accountName'] ?? '-'}',
    fields: (_) => const [
      FieldSpec('bankName', 'اسم البنك', required: true, hint: 'بنك الكريمي'),
      FieldSpec('accountNumber', 'رقم الحساب', type: FieldType.phone, required: true),
      FieldSpec('accountName', 'باسم', required: true),
    ],
    create: (v) async => write([...await current(), v]),
    update: (b, v) async {
      final list = await current();
      list[b['_i'] as int] = v;
      await write(list);
    },
    delete: (b) async {
      final list = await current()
        ..removeAt(b['_i'] as int);
      await write(list);
    },
  );
}

/// Payment gateway hub — /admin/payment-gateway.
class PaymentGatewayScreen extends StatelessWidget {
  const PaymentGatewayScreen({super.key});

  static const _gateways = [
    ('midtrans', 'Midtrans', [('midtransClientKey', 'Client key', true), ('midtransServerKey', 'Server key', true)]),
    ('xendit', 'Xendit', [('xenditApiKey', 'API key', true), ('xenditWebhookToken', 'Webhook token', false)]),
    ('duitku', 'Duitku', [('duitkuMerchantCode', 'Merchant code', true), ('duitkuApiKey', 'API key', true)]),
    ('tripay', 'Tripay', [('tripayMerchantCode', 'Merchant code', true), ('tripayApiKey', 'API key', true), ('tripayPrivateKey', 'Private key', true)]),
  ];

  SettingsFormScreen _gateway(String provider, String label, List<(String, String, bool)> keys) => SettingsFormScreen(
    title: label,
    load: () async {
      final list = extractList(await _api.get('/api/payment-gateway/config'));
      final row = list.firstWhere((g) => g['provider'] == provider, orElse: () => {});
      return {...row, 'environment': row['${provider}Environment'] ?? 'sandbox', 'isActive': row['isActive'] == true};
    },
    fields: (_) => [
      const FieldSpec('isActive', 'تفعيل هذه البوابة', type: FieldType.toggle),
      const FieldSpec(
        'environment',
        'Mode',
        type: FieldType.select,
        required: true,
        options: [('sandbox', 'تجريبي (Sandbox)'), ('production', 'إنتاجي (Production)')],
      ),
      for (final (key, label, required) in keys) FieldSpec(key, label, type: key.endsWith('Code') ? FieldType.text : FieldType.password, required: required),
    ],
    save: (v, _) => _api.post(
      '/api/payment-gateway/config',
      data: {'provider': provider, for (final (key, _, _) in keys) key: v[key], '${provider}Environment': v['environment'], 'isActive': v['isActive']},
    ),
  );

  @override
  Widget build(BuildContext context) {
    Widget tile(IconData icon, String title, String subtitle, VoidCallback onTap) => Padding(
      padding: const EdgeInsets.only(bottom: Gap.sm),
      child: EntityTile(icon: icon, tone: Tone.success, title: title, subtitle: subtitle, onTap: onTap),
    );
    return Scaffold(
      appBar: AppBar(title: const Text('بوابة الدفع'), actions: const [GuideAction()]),
      body: ListView(
        padding: EdgeInsets.fromLTRB(Gap.page, Gap.sm, Gap.page, listBottomPadding(context)),
        children: [
          for (final (provider, label, keys) in _gateways)
            tile(Icons.credit_card_rounded, label, 'مفاتيح الربط ووضع التشغيل', () => SettingsFormScreen.open(context, _gateway(provider, label, keys))),
          tile(Icons.receipt_long_rounded, 'سجل Webhook', 'إشعارات الدفع الواردة', () => CrudListScreen.open(context, webhookLogsConfig())),
          tile(Icons.account_balance_rounded, 'الحسابات البنكية', 'حسابات التحويل اليدوي', () => CrudListScreen.open(context, bankAccountsConfig())),
        ],
      ),
    );
  }
}

CrudConfig webhookLogsConfig() => CrudConfig(
  title: 'سجل إشعارات الدفع',
  noun: 'إشعار',
  icon: Icons.receipt_long_rounded,
  fetch: (q) => _api.get('/api/payment-gateway/webhook-logs', query: {...q}),
  listKey: 'logs',
  pageSize: 100,
  searchParam: 'orderId',
  searchHint: 'بحث في order ID',
  filters: const [('all', 'الكل'), ('true', 'ناجح'), ('false', 'فشل')],
  filterParam: 'success',
  titleOf: (l) => str(l, 'orderId') ?? '-',
  subtitleOf: (l) => [str(l, 'gateway'), str(l, 'status')].whereType<String>().join(' · '),
  metaOf: (l) => formatDateTimeOrNull(dateOf(l, 'createdAt')),
  toneOf: (l) => l['success'] == true ? Tone.success : Tone.danger,
  statusOf: (l) => StatusPill(label: l['success'] == true ? 'OK' : 'فشل', tone: l['success'] == true ? Tone.success : Tone.danger),
  sectionsOf: (context, l) => [
    DetailSection(
      rows: [
        InfoRow('Gateway', str(l, 'gateway')),
        InfoRow('Order ID', str(l, 'orderId'), copyable: true),
        InfoRow('الحالة', str(l, 'status')),
        InfoRow('المبلغ', l['amount'] == null ? null : formatCurrency(numOf(l, 'amount'))),
        InfoRow('Error', str(l, 'errorMessage') ?? str(l, 'error')),
        InfoRow('Payload', str(l, 'payload'), copyable: true),
      ],
    ),
  ],
);

/// Isolir — /admin/settings/isolation.
SettingsFormScreen isolationSettings() => SettingsFormScreen(
  title: 'إعدادات العزل',
  load: () async => mapOf(_map(await _api.get('/api/settings/isolation')), 'data') ?? {},
  fields: (_) => const [
    FieldSpec('isolationEnabled', 'تفعيل العزل التلقائي', type: FieldType.toggle),
    FieldSpec('gracePeriodDays', 'فترة السماح (أيام)', type: FieldType.integer, min: 0, max: 30, helper: 'عدد الأيام بعد الاستحقاق قبل العزل.'),
    FieldSpec.section('شبكة العزل'),
    FieldSpec('isolationIpPool', 'نطاق IP للعزل', hint: '192.168.200.0/24'),
    FieldSpec('isolationServerIp', 'IP server billing'),
    FieldSpec('isolationRateLimit', 'حد سرعة العزل', hint: '64k/64k'),
    FieldSpec('isolationRedirectUrl', 'رابط صفحة العزل', type: FieldType.url),
    FieldSpec('isolationAllowDns', 'السماح بطلبات DNS', type: FieldType.toggle),
    FieldSpec('isolationAllowPayment', 'السماح بالوصول إلى صفحة الدفع', type: FieldType.toggle),
    FieldSpec.section('الإشعارات'),
    FieldSpec('isolationMessage', 'رسالة العزل', type: FieldType.multiline),
    FieldSpec('isolationNotifyWhatsapp', 'إرسال عبر واتساب عند العزل', type: FieldType.toggle),
    FieldSpec('isolationNotifyEmail', 'إرسال بريد إلكتروني عند العزل', type: FieldType.toggle),
  ],
  save: (v, _) => _api.put('/api/settings/isolation', data: v),
  secondary: [
    FormAction('Script MikroTik', Icons.code_rounded, (v) async {
      final res = _map(
        await _api.get(
          '/api/admin/settings/isolation/mikrotik-script',
          query: {
            if (!isBlank(v['isolationServerIp'])) 'billingIp': v['isolationServerIp'],
            if (!isBlank(v['isolationIpPool'])) 'isolationIp': v['isolationIpPool'],
          },
        ),
      );
      final script = str(res, 'script');
      if (script == null) return 'السكربت غير متوفر.';
      await Clipboard.setData(ClipboardData(text: script));
      await Share.share(script, subject: 'سكربت العزل لـ MikroTik');
      return 'نُسخت الأوامر. ألصقها في طرفية MikroTik.';
    }),
  ],
);

CrudConfig isolationTemplatesConfig() => CrudConfig(
  title: 'Template معزول',
  noun: 'Template',
  icon: Icons.text_snippet_rounded,
  tone: Tone.warning,
  fetch: (_) => _api.get('/api/settings/isolation/templates'),
  listKey: 'data',
  titleOf: (t) => str(t, 'name') ?? '-',
  subtitleOf: (t) => const {'whatsapp': 'WhatsApp', 'email': 'البريد الإلكتروني', 'html_page': 'صفحة العزل (HTML)'}[t['type']] ?? str(t, 'type'),
  metaOf: (t) => str(t, 'subject'),
  statusOf: (t) => t['isActive'] == false ? const StatusPill(label: 'غير نشط', tone: Tone.neutral) : const StatusPill(label: 'نشط', tone: Tone.success),
  sectionsOf: (context, t) => [
    DetailSection(rows: [InfoRow('الموضوع', str(t, 'subject')), InfoRow('المحتوى', str(t, 'message'))]),
  ],
  fields: (t) => [
    const FieldSpec('name', 'الاسم', required: true),
    FieldSpec(
      'type',
      'النوع',
      type: FieldType.select,
      required: true,
      readOnly: t != null,
      initial: 'whatsapp',
      options: const [('whatsapp', 'WhatsApp'), ('email', 'البريد الإلكتروني'), ('html_page', 'صفحة العزل (HTML)')],
    ),
    FieldSpec('subject', 'موضوع البريد الإلكتروني', visibleIf: (v) => v['type'] == 'email'),
    const FieldSpec(
      'message',
      'المحتوى',
      type: FieldType.multiline,
      required: true,
      helper: 'المتغيرات المتاحة {{customerName}}, {{username}}, {{expiredDate}}, {{paymentLink}}, {{companyName}}, {{companyPhone}}.',
    ),
    const FieldSpec('isActive', 'نشط', type: FieldType.toggle, initial: true),
  ],
  create: CrudRoutes.postTo('/api/settings/isolation/templates'),
  update: CrudRoutes.putById('/api/settings/isolation/templates'),
  delete: CrudRoutes.deleteById('/api/settings/isolation/templates'),
);

/// Banner promo portal pelanggan — /admin/settings/promo-banner.
CrudConfig promoBannersConfig() => CrudConfig(
  title: 'لافتات العروض',
  noun: 'Banner',
  icon: Icons.photo_rounded,
  tone: Tone.violet,
  searchable: false,
  fetch: (_) => _api.get('/api/settings/promo-banners'),
  listKey: 'banners',
  titleOf: (b) => str(b, 'title') ?? 'Banner ${b['order'] ?? ''}',
  subtitleOf: (b) => str(b, 'linkUrl'),
  metaOf: (b) => 'الترتيب ${b['order'] ?? 0}',
  statusOf: (b) => b['isActive'] == false ? const StatusPill(label: 'غير نشط', tone: Tone.neutral) : const StatusPill(label: 'عرض', tone: Tone.success),
  sectionsOf: (context, b) => [
    ProofImage(source: str(b, 'imageUrl'), baseUrl: ApiClient.instance.baseUrl, title: 'الصورة'),
    DetailSection(rows: [InfoRow('Link', str(b, 'linkUrl'), copyable: true), InfoRow('الترتيب', str(b, 'order'))]),
  ],
  fields: (_) => [
    FieldSpec('imageUrl', 'صورة اللافتة', type: FieldType.image, required: true, uploader: _uploadTo('/api/upload/banner')),
    const FieldSpec('title', 'العنوان'),
    const FieldSpec('linkUrl', 'الرابط عند النقر', type: FieldType.url),
    const FieldSpec('order', 'الترتيب', type: FieldType.integer, initial: 0, min: 0),
    const FieldSpec('isActive', 'إظهار', type: FieldType.toggle, initial: true),
  ],
  create: CrudRoutes.postTo('/api/settings/promo-banners'),
  update: CrudRoutes.putWithBodyId('/api/settings/promo-banners'),
  delete: CrudRoutes.deleteWithQueryId('/api/settings/promo-banners'),
);

/// Program referral — /admin/settings/referral.
SettingsFormScreen referralSettings() => SettingsFormScreen(
  title: 'برنامج دعوة الأصدقاء',
  load: () async => mapOf(_map(await _api.get('/api/admin/referrals/config')), 'config') ?? {},
  fields: (_) => [
    const FieldSpec('enabled', 'تفعيل برنامج الإحالة', type: FieldType.toggle),
    const FieldSpec('rewardAmount', 'مكافأة المُحيل (ر.ي)', type: FieldType.integer, min: 0),
    const FieldSpec(
      'rewardType',
      'تُمنح المكافأة عند',
      type: FieldType.select,
      options: [('FIRST_PAYMENT', 'أول دفعة'), ('REGISTRATION', 'التسجيل')],
    ),
    const FieldSpec('rewardBoth', 'المشترك الجديد يحصل على مكافأة أيضًا', type: FieldType.toggle),
    FieldSpec('referredAmount', 'مكافأة المشترك الجديد (ر.ي)', type: FieldType.integer, min: 0, visibleIf: (v) => v['rewardBoth'] == true),
  ],
  save: (v, _) => _api.put('/api/admin/referrals/config', data: {...v, 'referredAmount': v['referredAmount'] ?? 0}),
);

/// Peta — default map center/zoom and routing (/api/settings/map).
SettingsFormScreen mapSettings() => SettingsFormScreen(
  title: 'إعدادات الخريطة',
  load: () async {
    final res = _map(await _api.get('/api/settings/map'));
    return mapOf(res, 'data') ?? mapOf(res, 'settings') ?? res;
  },
  fields: (_) => const [
    FieldSpec('defaultLat', 'خط العرض لمركز الخريطة', type: FieldType.decimal),
    FieldSpec('defaultLon', 'خط الطول لمركز الخريطة', type: FieldType.decimal),
    FieldSpec('defaultZoom', 'مستوى التكبير المبدئي', type: FieldType.integer, min: 1, max: 20),
    FieldSpec(
      'mapTheme',
      'نمط الخريطة',
      type: FieldType.select,
      options: [('street', 'طريق'), ('satellite', 'القمر الصناعي'), ('topo', 'التضاريس'), ('dark', 'داكن')],
    ),
    FieldSpec('followRoad', 'تتبّع مسار الطريق بالكابل', type: FieldType.toggle),
    FieldSpec('osrmApiUrl', 'OSRM API URL', type: FieldType.url),
  ],
  save: (v, _) => _api.put('/api/settings/map', data: v),
);

/// 2FA akun sendiri — /admin/settings/security.
class TwoFactorSettingsScreen extends StatefulWidget {
  const TwoFactorSettingsScreen({super.key});

  @override
  State<TwoFactorSettingsScreen> createState() => _TwoFactorSettingsScreenState();
}

class _TwoFactorSettingsScreenState extends State<TwoFactorSettingsScreen> {
  bool? _enabled;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final res = _map(await _api.get('/api/admin/profile/2fa'));
      if (mounted) setState(() => _enabled = res['enabled'] == true);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _enable() async {
    Json setup;
    try {
      setup = _map(await _api.get('/api/admin/profile/2fa', query: {'action': 'setup'}));
    } on ApiException catch (e) {
      if (mounted) showToast(context, e.message);
      return;
    }
    if (!mounted) return;
    final secret = str(setup, 'secret') ?? '';
    final url = str(setup, 'otpauthUrl');
    final proceed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('إضافة إلى تطبيق المصادقة'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('أضف الحساب في Google Authenticator أو Authy بهذا المفتاح، أو افتحه مباشرة في التطبيق.'),
            const SizedBox(height: Gap.md),
            SelectableText(
              secret,
              style: const TextStyle(fontFamily: 'monospace', fontWeight: FontWeight.w700, fontSize: 15),
            ),
            TextButton.icon(
              onPressed: () => Clipboard.setData(ClipboardData(text: secret)),
              icon: const Icon(Icons.copy_rounded, size: 16),
              label: const Text('نسخ المفتاح'),
            ),
            if (url != null)
              TextButton.icon(
                onPressed: () => launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication),
                icon: const Icon(Icons.open_in_new_rounded, size: 16),
                label: const Text('فتح في تطبيق المصادقة'),
              ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('التالي')),
        ],
      ),
    );
    if (proceed != true || !mounted) return;
    final ok = await openForm(
      context,
      title: 'تفعيل التحقق الثنائي 2FA',
      submitLabel: 'تفعيل',
      fields: const [
        FieldSpec.note('أدخل الرمز المكون من 6 أرقام الظاهر في تطبيق المصادقة.'),
        FieldSpec('code', 'رمز من 6 أرقام', type: FieldType.phone, required: true),
      ],
      onSubmit: (v) => _api.post('/api/admin/profile/2fa', data: {'secret': secret, 'code': '${v['code']}'.trim()}),
      success: 'تم تفعيل المصادقة الثنائية. سيتطلب تسجيل الدخول القادم رمز تحقق.',
    );
    if (ok) _load();
  }

  Future<void> _disable() async {
    final ok = await openForm(
      context,
      title: 'تعطيل التحقق بخطوتين',
      submitLabel: 'تعطيل',
      fields: const [
        FieldSpec('password', 'كلمة مرور الحساب', type: FieldType.password, required: true),
        FieldSpec('code', 'رمز تطبيق المصادقة', type: FieldType.phone, required: true),
      ],
      onSubmit: (v) => _api.delete('/api/admin/profile/2fa', data: {'password': v['password'], 'code': '${v['code']}'.trim()}),
      success: 'تم تعطيل التحقق بخطوتين.',
    );
    if (ok) _load();
  }

  @override
  Widget build(BuildContext context) {
    final on = _enabled;
    return Scaffold(
      appBar: AppBar(title: const Text('أمان الحساب'), actions: const [GuideAction()]),
      bottomNavigationBar: on == null
          ? null
          : ActionBar(
              actions: [
                on
                    ? ActionSpec('تعطيل التحقق بخطوتين', Icons.lock_open_rounded, _disable, kind: ActionKind.danger)
                    : ActionSpec('تفعيل التحقق الثنائي 2FA', Icons.lock_rounded, _enable),
              ],
            ),
      body: on == null
          ? (_error != null ? ErrorView(message: _error!, onRetry: _load) : const LoadingView())
          : ListView(
              padding: EdgeInsets.fromLTRB(Gap.page, Gap.page, Gap.page, listBottomPadding(context)),
              children: [
                DetailHeader(
                  icon: on ? Icons.verified_user_rounded : Icons.gpp_maybe_rounded,
                  tone: on ? Tone.success : Tone.warning,
                  title: 'التحقق بخطوتين (2FA)',
                  subtitle: on
                      ? 'نشط — يتطلب تسجيل الدخول رمزًا من تطبيق المصادقة.'
                      : 'غير نشط. فعّله لحماية الحساب وعدم الاكتفاء بكلمة المرور.',
                  status: StatusPill(label: on ? 'نشط' : 'غير نشط', tone: on ? Tone.success : Tone.warning),
                ),
              ],
            ),
    );
  }
}

/// Jadwal cron — /admin/settings/cron.
CrudConfig cronConfig() => CrudConfig(
  title: 'المهام المجدولة (Cron)',
  noun: 'الجدول',
  icon: Icons.schedule_rounded,
  tone: Tone.accent,
  fetch: (_) => _api.get('/api/cron/schedules'),
  listKey: 'schedules',
  idKey: 'jobType',
  titleOf: (j) => str(j, 'name') ?? str(j, 'jobType') ?? '-',
  subtitleOf: (j) => '${j['schedule']}${j['hasOverride'] == true ? ' (diubah)' : ''}',
  metaOf: (j) => str(j, 'description'),
  statusOf: (j) => j['enabled'] == false ? const StatusPill(label: 'متوقف', tone: Tone.neutral) : const StatusPill(label: 'نشط', tone: Tone.success),
  sectionsOf: (context, j) => [
    DetailSection(
      rows: [
        InfoRow('الرمز', str(j, 'jobType'), copyable: true),
        InfoRow('الجدول', str(j, 'schedule')),
        InfoRow('الإعداد الافتراضي', '${j['defaultSchedule']} · ${j['defaultScheduleLabel']}'),
        InfoRow('آخر تعديل', formatDateTimeOrNull(dateOf(j, 'updatedAt'))),
        InfoRow('الوصف', str(j, 'description')),
      ],
    ),
  ],
  fields: (_) => const [
    FieldSpec(
      'schedule',
      'تعبير الجدولة',
      required: true,
      hint: '*/5 * * * *',
      helper: 'دقيقة ساعة يوم شهر يوم-أسبوع. يتطلب إعادة تشغيل Cron لتطبيق التغيير.',
    ),
    FieldSpec('enabled', 'نشط', type: FieldType.toggle, initial: true),
  ],
  update: (j, v) => _api.put('/api/cron/schedules', data: {'jobType': j['jobType'], ...v}),
  itemActions: [
    CommonActions.confirmPost(
      'تشغيل الآن',
      Icons.play_arrow_rounded,
      (_) => '/api/cron',
      body: (j) => {'type': j['jobType']},
      long: true,
      confirm: 'ستُشغّل المهمة الآن. هذا الإجراء متاح للمدير العام فقط.',
    ),
    CrudAction('استعادة الإعدادات الافتراضية', Icons.settings_backup_restore_rounded, (ctx, j) async {
      final ok = await confirmAction(ctx, title: 'استعادة الجدول الافتراضي؟', message: 'سيعود الجدول إلى ${j['defaultSchedule']}.', confirmLabel: 'استعادة');
      if (!ok || !ctx.mounted) return false;
      return runAction(ctx, () => _api.delete('/api/cron/schedules', query: {'jobType': j['jobType']}), success: 'تمت استعادة الجدول الافتراضي.');
    }, visible: (j) => j['hasOverride'] == true),
  ],
  toolbar: [
    CrudAction('سجل التنفيذ', Icons.history_rounded, (ctx, _) async {
      await CrudListScreen.open(ctx, cronHistoryConfig());
      return false;
    }),
  ],
);

CrudConfig cronHistoryConfig() => CrudConfig(
  title: 'سجل المهام المجدولة',
  noun: 'تنفيذ',
  icon: Icons.history_rounded,
  fetch: (_) => _api.get('/api/cron'),
  listKey: 'history',
  titleOf: (h) => str(h, 'jobType') ?? '-',
  subtitleOf: (h) => formatDateTimeOrNull(dateOf(h, 'startedAt')),
  metaOf: (h) => str(h, 'error') ?? str(h, 'result'),
  toneOf: (h) => h['status'] == 'error' ? Tone.danger : (h['status'] == 'running' ? Tone.warning : Tone.success),
  statusOf: (h) =>
      StatusPill(label: str(h, 'status') ?? '-', tone: h['status'] == 'error' ? Tone.danger : (h['status'] == 'running' ? Tone.warning : Tone.success)),
  sectionsOf: (context, h) => [
    DetailSection(
      rows: [
        InfoRow('Job', str(h, 'jobType')),
        InfoRow('البدء', formatDateTimeOrNull(dateOf(h, 'startedAt'))),
        InfoRow('مكتمل', formatDateTimeOrNull(dateOf(h, 'completedAt'))),
        InfoRow('المدة', h['duration'] == null ? null : '${h['duration']} ms'),
        InfoRow('النتيجة', str(h, 'result')),
        InfoRow('Error', str(h, 'error')),
      ],
    ),
  ],
);

/// Backup database — /admin/settings/database.
/// Database health from /api/backup/health: the web Database page's
/// status panel (size, tables, connections, last backup, uptime).
class _DatabaseHealthCard extends StatelessWidget {
  const _DatabaseHealthCard();

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<dynamic>(
      future: _api.get('/api/backup/health'),
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) {
          return const Padding(padding: EdgeInsets.all(Gap.md), child: Center(child: CircularProgressIndicator(strokeWidth: 2)));
        }
        final h = snap.data is Map ? mapOf((snap.data as Map).cast<String, dynamic>(), 'health') : null;
        if (snap.hasError || h == null) {
          return Card(
            child: Padding(
              padding: const EdgeInsets.all(Gap.lg),
              child: Text('تعذر قراءة حالة قاعدة البيانات.', style: TextStyle(color: context.colors.onSurfaceVariant)),
            ),
          );
        }
        final status = str(h, 'status') ?? '-';
        final tone = switch (status) {
          'healthy' => Tone.success,
          'warning' => Tone.warning,
          _ => Tone.danger,
        };
        return DetailSection(
          title: 'حالة قاعدة البيانات',
          rows: [
            InfoRow('الحالة', switch (status) { 'healthy' => 'سليمة', 'warning' => 'تحتاج انتباهًا', _ => 'بها مشكلة' }, valueColor: context.tone(tone)),
            InfoRow('الحجم', str(h, 'size')),
            InfoRow('عدد الجداول', str(h, 'tables')),
            InfoRow('الاتصال', str(h, 'connections')),
            InfoRow('آخر نسخة احتياطية', formatDateTimeOrNull(dateOf(h, 'lastBackup')) ?? 'لم يحدث بعد'),
            InfoRow('Uptime', str(h, 'uptime')),
          ],
        );
      },
    );
  }
}

CrudConfig databaseBackupsConfig() {
  String size(num b) => b >= 1 << 20 ? '${(b / (1 << 20)).toStringAsFixed(1)} MB' : '${(b / 1024).round()} KB';
  return CrudConfig(
    title: 'Backup Database',
    noun: 'Backup',
    icon: Icons.backup_rounded,
    tone: Tone.accent,
    searchable: false,
    fetch: (_) => _api.get('/api/backup'),
    listKey: 'backups',
    header: (context, _) => const _DatabaseHealthCard(),
    titleOf: (b) => str(b, 'filename') ?? '-',
    subtitleOf: (b) => '${size(numOf(b, 'filesize'))} · ${str(b, 'type') ?? 'manual'}',
    metaOf: (b) => formatDateTimeOrNull(dateOf(b, 'createdAt')),
    statusOf: (b) => b['status'] == null ? null : StatusPill.status(str(b, 'status')!),
    createLabel: 'إنشاء نسخة احتياطية',
    fields: (_) => const [FieldSpec.note('سيتم إنشاء نسخة احتياطية كاملة لقاعدة البيانات على الخادم الآن. قد يستغرق ذلك بضع دقائق للبيانات الكبيرة.')],
    create: (_) => _api.postLong('/api/backup/create'),
    delete: CrudRoutes.deleteById('/api/backup/delete'),
    itemActions: [
      CrudAction('تنزيل / مشاركة', Icons.download_rounded, (ctx, b) async {
        await downloadAndShare(ctx, '/api/backup/download/${b['id']}', str(b, 'filename') ?? 'backup.sql');
        return false;
      }),
      CommonActions.confirmPost('إرسال إلى تيليجرام', Icons.send_rounded, (_) => '/api/telegram/send-backup', body: (b) => {'backupId': b['id']}, long: true),
    ],
    toolbar: [
      CrudAction('اختبار استعادة نسخة', Icons.settings_backup_restore_rounded, (ctx, _) async {
        final ok = await confirmAction(
          ctx,
          title: 'اختبار الاستعادة المعزول؟',
          message: 'تُختبر النسخة في قاعدة مؤقتة. تبقى بيانات الخادم كما هي. تتطلب الاستعادة الفعلية نافذة صيانة.',
          confirmLabel: 'اختر نسخة SQL أو GZ أو ENC',
        );
        if (!ok || !ctx.mounted) return false;
        final res = await pickAndUpload(ctx, '/api/backup/restore', backupFormat: BackupFormat.database, field: 'preview');
        if (res != null && ctx.mounted) showToast(ctx, _msg(res) ?? 'راجع نتيجة اختبار الاستعادة في سجل العمليات.');
        return res != null;
      }, kind: ActionKind.danger, anyPermission: const ['settings.edit']),
      CrudAction('Backup via Telegram', Icons.telegram, (ctx, _) async {
        await SettingsFormScreen.open(ctx, _telegramBackupSettings());
        return false;
      }),
    ],
  );
}

SettingsFormScreen _telegramBackupSettings() => SettingsFormScreen(
  title: 'نسخ احتياطي إلى تيليجرام',
  load: () async {
    final res = _map(await _api.get('/api/backup/telegram/settings'));
    return mapOf(res, 'settings') ?? res;
  },
  fields: (_) => const [
    FieldSpec('enabled', 'نسخ احتياطي تلقائي إلى تيليجرام', type: FieldType.toggle),
    FieldSpec('botToken', 'Bot token', type: FieldType.password),
    FieldSpec('chatId', 'Chat ID'),
    FieldSpec('backupTopicId', 'Topic ID backup'),
    FieldSpec('healthTopicId', 'معرّف موضوع حالة النظام'),
    FieldSpec(
      'schedule',
      'الجدول',
      type: FieldType.select,
      options: [('daily', 'يومي'), ('12h', 'كل 12 ساعة'), ('6h', 'كل 6 ساعات'), ('weekly', 'أسبوعي')],
    ),
    FieldSpec('scheduleTime', 'الساعة', type: FieldType.time),
    FieldSpec('keepLastN', 'عدد النسخ الأخيرة المطلوب حفظها', type: FieldType.integer, min: 1),
  ],
  save: (v, _) => _api.put('/api/backup/telegram/settings', data: v),
  secondary: [FormAction('اختبار', Icons.send_rounded, (_) async => _msg(await _api.post('/api/backup/telegram/test')))],
);

/// Cloudflare Tunnel — /admin/settings/cloudflare-tunnel.
class CloudflareTunnelScreen extends StatefulWidget {
  const CloudflareTunnelScreen({super.key});

  @override
  State<CloudflareTunnelScreen> createState() => _CloudflareTunnelScreenState();
}

class _CloudflareTunnelScreenState extends State<CloudflareTunnelScreen> {
  Json? _s;
  String? _error;
  String? _busy;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final res = _map(await _api.get('/api/admin/cloudflare-tunnel'));
      if (mounted) setState(() => _s = res);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _action(String action, String label, {bool confirm = false}) async {
    if (confirm) {
      final ok = await confirmAction(context, title: '$label?', message: 'سيتم تنفيذ ($label) على خدمة cloudflared في الخادم.', confirmLabel: label);
      if (!ok || !mounted) return;
    }
    setState(() => _busy = action);
    String? msg;
    final done = await runAction(context, () async => msg = _msg(await _api.postLong('/api/admin/cloudflare-tunnel', data: {'action': action})));
    if (!mounted) return;
    setState(() => _busy = null);
    if (done) {
      showToast(context, msg ?? 'اكتمل $label.');
      _load();
    }
  }

  Future<void> _configure() async {
    final cfg = mapOf(_s, 'tunnelConfig') ?? {};
    final ok = await openForm(
      context,
      title: 'إعدادات النفق',
      fields: const [
        FieldSpec('tunnelDomain', 'النطاق العام', required: true, hint: 'billing.example.org'),
        FieldSpec('tunnelToken', 'Tunnel token', type: FieldType.password, helper: 'من Cloudflare Zero Trust → Tunnels. اتركه فارغًا إن لم ترغب بتغييره.'),
        FieldSpec('localPort', 'المنفذ المحلي', type: FieldType.select, initial: '8080', options: [('8080', '8080 (موصى به)'), ('80', '80 (HTTP مباشر)')]),
      ],
      initial: {'tunnelDomain': cfg['domain'] ?? _s?['baseUrl'], 'localPort': '${cfg['localPort'] ?? 8080}'},
      onSubmit: (v) => _api.postLong('/api/admin/cloudflare-tunnel', data: {'action': 'save_config', ...v}),
      success: 'حُفظت إعدادات النفق.',
    );
    if (ok) _load();
  }

  @override
  Widget build(BuildContext context) {
    final s = _s;
    Widget btn(String action, String label, IconData icon, {bool confirm = false}) => OutlinedButton.icon(
      onPressed: _busy != null ? null : () => _action(action, label, confirm: confirm),
      icon: _busy == action ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : Icon(icon, size: 18),
      label: Text(label),
    );
    return Scaffold(
      appBar: AppBar(
        title: const Text('Cloudflare Tunnel'),
        actions: [const GuideAction(), IconButton(tooltip: 'إعادة تحميل', icon: const Icon(Icons.refresh_rounded), onPressed: _load)],
      ),
      bottomNavigationBar: s == null ? null : ActionBar(actions: [ActionSpec('الإعدادات', Icons.tune_rounded, _configure)]),
      body: s == null
          ? (_error != null ? ErrorView(message: _error!, onRetry: _load) : const LoadingView())
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                padding: EdgeInsets.fromLTRB(Gap.page, Gap.sm, Gap.page, listBottomPadding(context)),
                children: [
                  DetailHeader(
                    icon: Icons.cloud_rounded,
                    tone: s['serviceStatus'] == 'active' ? Tone.success : Tone.warning,
                    title: s['installed'] == true ? 'cloudflared ${s['version'] ?? ''}' : 'cloudflared غير مثبت بعد',
                    subtitle: str(s, 'baseUrl'),
                    status: StatusPill(label: str(s, 'serviceStatus') ?? '-', tone: s['serviceStatus'] == 'active' ? Tone.success : Tone.warning),
                  ),
                  DetailSection(
                    title: 'الحالة',
                    rows: [
                      InfoRow('الخدمة', str(s, 'serviceStatus')),
                      InfoRow('التشغيل التلقائي', s['serviceEnabled'] == true ? 'نعم' : 'لا'),
                      InfoRow('الاتصال', s['connections'] is List ? '${(s['connections'] as List).length} edge' : str(s, 'connections')),
                      InfoRow('APP URL (.env)', str(s, 'envAppUrl')),
                      InfoRow('NEXTAUTH URL', str(s, 'envNextauthUrl')),
                    ],
                  ),
                  const SizedBox(height: Gap.lg),
                  Wrap(
                    spacing: Gap.sm,
                    runSpacing: Gap.sm,
                    children: [
                      if (s['installed'] != true) btn('install', 'تثبيت', Icons.download_rounded, confirm: true),
                      btn('install_service', 'تثبيت الخدمة', Icons.miscellaneous_services_rounded, confirm: true),
                      btn('start', 'Start', Icons.play_arrow_rounded),
                      btn('stop', 'Stop', Icons.stop_rounded, confirm: true),
                      btn('restart', 'إعادة تشغيل', Icons.restart_alt_rounded),
                      btn('enable', 'التشغيل التلقائي on', Icons.toggle_on_rounded),
                      btn('disable', 'التشغيل التلقائي off', Icons.toggle_off_rounded),
                      btn('switch_nginx_port', 'تغيير منفذ Nginx', Icons.swap_horiz_rounded, confirm: true),
                    ],
                  ),
                ],
              ),
            ),
    );
  }
}

/// النظام — versi & تحديثات (/admin/system).
class SystemUpdateScreen extends StatefulWidget {
  const SystemUpdateScreen({super.key});

  @override
  State<SystemUpdateScreen> createState() => _SystemUpdateScreenState();
}

class _SystemUpdateScreenState extends State<SystemUpdateScreen> {
  Json? _info;
  Json? _changes;
  Json? _status;
  String? _error;
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final r = await Future.wait([_api.get('/api/admin/system/info'), _api.get('/api/admin/system/changelog')]);
      if (mounted) {
        setState(() {
          _info = _map(r[0]);
          _changes = _map(r[1]);
          _error = null;
        });
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _update() async {
    final ok = await confirmAction(
      context,
      title: 'تحديث النظام؟',
      message: 'سيقوم الخادم بسحب آخر تحديث وإعادة البناء والتشغيل. قد يتعذر الوصول إلى اللوحة لبضع دقائق.',
      confirmLabel: 'تحديث',
    );
    if (!ok || !mounted) return;
    final done = await runAction(context, () => _api.post('/api/admin/system/changelog', data: {'action': 'update'}), success: 'بدأ التحديث.');
    if (!done) return;
    _poll?.cancel();
    _poll = Timer.periodic(const Duration(seconds: 5), (_) async {
      try {
        final s = mapOf(_map(await _api.get('/api/admin/system/changelog', query: {'action': 'status'})), 'status') ?? const {'phase': 'idle'};
        if (!mounted) return;
        setState(() => _status = s);
        if (s['phase'] == 'done' || s['phase'] == 'error' || s['phase'] == 'idle') {
          _poll?.cancel();
          _load();
        }
      } on ApiException catch (_) {
        // Server is restarting; keep polling.
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final info = _info;
    final commits = extractList(_changes, listKey: 'commits');
    final hasUpdate = info?['hasUpdate'] == true || _changes?['hasUpdate'] == true;
    return Scaffold(
      appBar: AppBar(
        title: const Text('النظام والتحديثات'),
        actions: [const GuideAction(), IconButton(tooltip: 'إعادة تحميل', icon: const Icon(Icons.refresh_rounded), onPressed: _load)],
      ),
      bottomNavigationBar: hasUpdate && _poll == null ? ActionBar(actions: [ActionSpec('تحديث الآن', Icons.system_update_rounded, _update)]) : null,
      body: info == null
          ? (_error != null ? ErrorView(message: _error!, onRetry: _load) : const LoadingView())
          : ListView(
              padding: EdgeInsets.fromLTRB(Gap.page, Gap.sm, Gap.page, listBottomPadding(context)),
              children: [
                DetailHeader(
                  icon: Icons.memory_rounded,
                  tone: hasUpdate ? Tone.warning : Tone.success,
                  title: 'الإصدار ${info['version'] ?? '-'}',
                  subtitle: '${info['gitBranch'] ?? '-'} · ${info['commit'] ?? '-'}',
                  status: StatusPill(
                    label: hasUpdate ? '${info['behindCount'] ?? commits.length} تحديثات' : 'الأحدث',
                    tone: hasUpdate ? Tone.warning : Tone.success,
                  ),
                ),
                if (_status != null)
                  DetailSection(
                    title: 'عملية التحديث',
                    rows: [InfoRow('المرحلة', str(_status, 'phase')), InfoRow('الخطوة', str(_status, 'step')), InfoRow('التفاصيل', str(_status, 'detail'))],
                  ),
                DetailSection(
                  title: 'بصمة الإصدار المثبّت',
                  rows: [
                    InfoRow('الرسائل', str(info, 'commitMessage')),
                    InfoRow('التاريخ', formatDateTimeOrNull(dateOf(info, 'commitDate'))),
                    InfoRow('إجمالي التعديلات (Commits)', str(info, 'totalCommits')),
                  ],
                ),
                if (commits.isNotEmpty)
                  DetailSection(
                    title: 'التغييرات المتاحة',
                    rows: [for (final c in commits.take(30)) InfoRow(_short(str(c, 'hash')), str(c, 'subject') ?? str(c, 'message'))],
                  ),
              ],
            ),
    );
  }
}

String _short(String? hash) => hash == null || hash.isEmpty ? '-' : (hash.length > 7 ? hash.substring(0, 7) : hash);

/// Build APK per portal — /admin/download-apk.
class ApkBuilderScreen extends StatefulWidget {
  const ApkBuilderScreen({super.key});

  @override
  State<ApkBuilderScreen> createState() => _ApkBuilderScreenState();
}

class _ApkBuilderScreenState extends State<ApkBuilderScreen> {
  static const _roles = [
    ('admin', 'Admin', Icons.admin_panel_settings_rounded),
    ('customer', 'المشترك', Icons.person_rounded),
    ('technician', 'الفني', Icons.engineering_rounded),
    ('agent', 'Agent', Icons.storefront_rounded),
    ('collector', 'المحصّل', Icons.badge_rounded),
  ];
  Json? _env;
  final Map<String, Json> _status = {};
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _load();
    _poll = Timer.periodic(const Duration(seconds: 10), (_) {
      if (_status.values.any((s) => s['status'] == 'building')) _loadStatuses();
    });
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      _env = _map(await _api.get('/api/admin/apk/trigger'));
    } on ApiException catch (_) {}
    await _loadStatuses();
  }

  Future<void> _loadStatuses() async {
    for (final (role, _, _) in _roles) {
      try {
        _status[role] = _map(await _api.get('/api/admin/apk/status', query: {'role': role}));
      } on ApiException catch (_) {}
    }
    if (mounted) setState(() {});
  }

  Future<void> _build(String role, String label) async {
    final ok = await openForm(
      context,
      title: 'Build APK $label',
      submitLabel: 'Build',
      fields: const [FieldSpec('url', 'رابط الخادم في ملف APK', type: FieldType.url, helper: 'اتركه فارغًا لاستخدام رابط التطبيق الحالي.')],
      initial: {'url': _env?['defaultUrl']},
      onSubmit: (v) => _api.post('/api/admin/apk/trigger?role=$role${isBlank(v['url']) ? '' : '&url=${Uri.encodeQueryComponent(v['url'] as String)}'}'),
      success: 'بدأ البناء. يستغرق عادةً من 3 إلى 10 دقائق.',
    );
    if (ok) _loadStatuses();
  }

  @override
  Widget build(BuildContext context) {
    final ready = _env?['ready'] == true;
    return Scaffold(
      appBar: AppBar(title: const Text('Build APK'), actions: const [GuideAction()]),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: EdgeInsets.fromLTRB(Gap.page, Gap.sm, Gap.page, listBottomPadding(context)),
          children: [
            if (_env != null)
              DetailSection(
                title: 'بيئة البناء على الخادم',
                rows: [
                  InfoRow('جاهز للبناء', ready ? 'نعم' : 'يلزم تثبيت Java وAndroid SDK'),
                  InfoRow('Java', str(_env, 'javaVersion') ?? str(_env, 'java')),
                  InfoRow('Android SDK', str(_env, 'androidSdk') ?? str(_env, 'androidHome')),
                ],
              ),
            const SizedBox(height: Gap.lg),
            for (final (role, label, icon) in _roles) ...[
              EntityTile(
                icon: icon,
                tone: Tone.primary,
                title: 'تطبيق $label',
                subtitle: _status[role]?['status'] == 'building'
                    ? 'جارٍ البناء…'
                    : (_status[role]?['apkAvailable'] == true ? 'ملف APK متوفر' : 'لا يوجد ملف APK'),
                meta: formatDateTimeOrNull(dateOf(_status[role], 'finishedAt') ?? dateOf(_status[role], 'startedAt')),
                footer: Row(
                  children: [
                    if (_status[role]?['apkAvailable'] == true) ...[
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: () => downloadAndShare(context, '/api/admin/apk/file', 'hadramout-$role.apk', query: {'role': role}),
                          icon: const Icon(Icons.download_rounded, size: 18),
                          label: const Text('تنزيل'),
                        ),
                      ),
                      const SizedBox(width: Gap.sm),
                    ],
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: !ready || _status[role]?['status'] == 'building' ? null : () => _build(role, label),
                        icon: const Icon(Icons.build_rounded, size: 18),
                        label: const Text('Build'),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: Gap.sm),
            ],
            const SizedBox(height: Gap.md),
            Text('افتح رابط التنزيل على الهاتف للتثبيت.', style: TextStyle(fontSize: 12, color: context.colors.onSurfaceVariant)),
            TextButton(
              onPressed: () => launchUrl(Uri.parse(ApiClient.instance.baseUrl), mode: LaunchMode.externalApplication),
              child: const Text('فتح لوحة الويب'),
            ),
          ],
        ),
      ),
    );
  }
}
