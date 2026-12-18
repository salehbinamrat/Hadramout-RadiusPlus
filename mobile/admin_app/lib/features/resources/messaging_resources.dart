import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/api/api_client.dart';
import '../../core/crud/crud_list_screen.dart';
import '../../core/crud/lookups.dart';
import '../../core/formatters.dart';
import '../../core/forms/field_spec.dart';
import '../../core/forms/form_screen.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/guides/guides.dart';

final _api = ApiClient.instance;

Widget _activePill(Json i) =>
    i['isActive'] == false ? const StatusPill(label: 'غير نشط', tone: Tone.neutral) : const StatusPill(label: 'نشط', tone: Tone.success);

const _templateTitles = {
  'registration-confirmation': 'تأكيد التسجيل',
  'registration-approval': 'الموافقة على التسجيل',
  'admin-create-user': 'إنشاء حساب بواسطة الإدارة',
  'installation-invoice': 'فاتورة التركيب',
  'invoice-reminder': 'تذكير الفاتورة',
  'payment-success': 'تم الدفع بنجاح',
  'maintenance-outage': 'عطل في الشبكة',
  'maintenance-resolved': 'تم إصلاح العطل',
  'voucher-purchase': 'شراء كرت',
  'voucher-payment-link': 'رابط دفع الكرت',
  'manual-extension': 'تمديد يدوي',
  'manual-payment-approval': 'الموافقة على الدفع اليدوي',
  'manual-payment-rejection': 'رفض الدفع اليدوي',
};

const _variablesHelp =
    'المتغيرات العامة: {{customerName}}, {{username}}, {{phone}}, {{profileName}}, {{invoiceNumber}}, {{amount}}, '
    '{{dueDate}}, {{paymentLink}}, {{expiredDate}}, {{companyName}}, {{companyPhone}}. القائمة الكاملة حسب النوع متوفرة في لوحة الويب.';

/// Provider WhatsApp — mirrors /admin/whatsapp/providers.
CrudConfig whatsappProvidersConfig() => CrudConfig(
  title: 'Provider WhatsApp',
  noun: 'Provider',
  icon: Icons.hub_rounded,
  tone: Tone.success,
  fetch: (_) => _api.get('/api/whatsapp/providers'),
  titleOf: (p) => str(p, 'name') ?? '-',
  subtitleOf: (p) => '${(str(p, 'type') ?? '').toUpperCase()} · ${p['senderNumber'] ?? '-'}',
  metaOf: (p) => 'الأولوية ${p['priority'] ?? 0}${p['description'] != null ? ' · ${p['description']}' : ''}',
  statusOf: _activePill,
  sectionsOf: (context, p) => [
    DetailSection(
      rows: [
        InfoRow('النوع', (str(p, 'type') ?? '').toUpperCase()),
        InfoRow('API URL', str(p, 'apiUrl'), copyable: true),
        InfoRow('رقم المُرسِل', str(p, 'senderNumber'), copyable: true),
        InfoRow('الأولوية', str(p, 'priority')),
        InfoRow('الوصف', str(p, 'description')),
        InfoRow('الحالة', p['isActive'] == false ? 'غير نشط' : 'نشط'),
      ],
    ),
  ],
  fields: (p) => [
    const FieldSpec('name', 'الاسم', required: true),
    const FieldSpec(
      'type',
      'نوع البوابة',
      type: FieldType.select,
      required: true,
      initial: 'mpwa',
      options: [
        ('mpwa', 'MPWA'),
        ('baileys', 'Baileys (native)'),
        ('waha', 'WAHA'),
        ('gowa', 'GOWA'),
        ('fonnte', 'Fonnte'),
        ('wablas', 'Wablas'),
        ('kirimi', 'Kirimi.id'),
      ],
    ),
    const FieldSpec('apiUrl', 'API URL', type: FieldType.url),
    FieldSpec('apiKey', 'API key / token', type: FieldType.password, omitWhenEmpty: p != null, helper: p != null ? 'اتركه فارغًا إذا لم ترغب بالتغيير.' : null),
    const FieldSpec('senderNumber', 'رقم المُرسِل', type: FieldType.phone),
    const FieldSpec('priority', 'الأولوية', type: FieldType.integer, initial: 0, helper: 'الرقم الأصغر يُستخدم أولاً؛ والبقية تعمل كاحتياطي.'),
    const FieldSpec('description', 'الوصف'),
    const FieldSpec('isActive', 'نشط', type: FieldType.toggle, initial: true),
  ],
  initialOf: (p) => {...p, 'apiKey': null},
  create: CrudRoutes.postTo('/api/whatsapp/providers'),
  update: CrudRoutes.putById('/api/whatsapp/providers'),
  delete: CrudRoutes.deleteById('/api/whatsapp/providers'),
  itemActions: [
    CrudAction('فحص الاتصال', Icons.wifi_find_rounded, (ctx, p) async {
      final res = await _api.get('/api/whatsapp/providers/${p['id']}/status');
      final m = res is Map ? res.cast<String, dynamic>() : <String, dynamic>{};
      if (ctx.mounted) showToast(ctx, m['connected'] == true ? 'متصل${m['phone'] != null ? ' عبر ${m['phone']}' : ''}.' : 'غير متصل.');
      return false;
    }),
    CrudAction('Scan QR', Icons.qr_code_2_rounded, (ctx, p) async {
      await Navigator.of(ctx).push(MaterialPageRoute(builder: (_) => _QrScreen(provider: p)));
      return false;
    }, visible: (p) => const {'mpwa', 'waha', 'gowa', 'baileys'}.contains(p['type'])),
    CommonActions.form(
      'إرسال تجريبي',
      Icons.send_rounded,
      fields: (_) => const [FieldSpec('phone', 'رقم المستلم', type: FieldType.phone, required: true, hint: '+967 7XX XXX XXX')],
      submitLabel: 'إرسال',
      submit: (p, v) => _api.post('/api/whatsapp/providers/${p['id']}/test', data: v),
      success: 'تم إرسال رسالة الاختبار.',
    ),
    CommonActions.confirmPost(
      'إعادة تشغيل الجلسة',
      Icons.restart_alt_rounded,
      (p) => '/api/whatsapp/providers/${p['id']}/restart',
      confirm: 'سيتم إعادة تشغيل جلسة واتساب لهذا المزود.',
    ),
  ],
);

class _QrScreen extends StatefulWidget {
  const _QrScreen({required this.provider});
  final Json provider;

  @override
  State<_QrScreen> createState() => _QrScreenState();
}

class _QrScreenState extends State<_QrScreen> {
  Uint8List? _png;
  String? _message;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  /// The route answers with a PNG (WAHA/GOWA), or JSON: a base64 QR (MPWA)
  /// or a note that the session is already connected.
  Future<void> _load() async {
    setState(() {
      _loading = true;
      _message = null;
      _png = null;
    });
    try {
      final bytes = Uint8List.fromList(await _api.getBytes('/api/whatsapp/providers/${widget.provider['id']}/qr'));
      final isPng = bytes.length > 4 && bytes[0] == 0x89 && bytes[1] == 0x50;
      if (isPng) {
        _png = bytes;
      } else {
        final json = jsonDecode(utf8.decode(bytes));
        final m = json is Map ? json.cast<String, dynamic>() : <String, dynamic>{};
        final qr = (m['qr'] ?? m['qrcode'] ?? mapOf(m, 'mpwaResponse')?['qrcode'] ?? mapOf(m, 'mpwaResponse')?['qr'])?.toString();
        if (qr != null && qr.contains('base64,')) {
          _png = base64Decode(qr.split('base64,').last);
        } else {
          _message = m['alreadyConnected'] == true
              ? 'الجلسة متصلة بالفعل. لا حاجة لمسح الرمز.'
              : (str(m, 'message') ?? 'رمز QR غير متوفر بعد. حاول مرة أخرى بعد بضع ثوانٍ.');
        }
      }
    } on ApiException catch (e) {
      _message = e.message;
    } catch (_) {
      _message = 'استجابة QR غير معروفة.';
    }
    if (mounted) setState(() => _loading = false);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text('QR ${widget.provider['name'] ?? ''}'),
        actions: [const GuideAction(), IconButton(tooltip: 'إعادة تحميل', icon: const Icon(Icons.refresh_rounded), onPressed: _load)],
      ),
      body: ListView(
        padding: EdgeInsets.fromLTRB(Gap.page, Gap.page, Gap.page, listBottomPadding(context)),
        children: [
          const Text('افتح واتساب على هاتف الإرسال ← الأجهزة المرتبطة ← ربط جهاز، ثم امسح هذا الرمز.'),
          const SizedBox(height: Gap.lg),
          if (_loading)
            const Padding(
              padding: EdgeInsets.all(Gap.xl),
              child: Center(child: CircularProgressIndicator()),
            ),
          if (_png != null)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(Gap.lg),
                child: Image.memory(_png!, fit: BoxFit.contain),
              ),
            ),
          if (_message != null) Text(_message!, style: TextStyle(color: context.colors.onSurfaceVariant)),
        ],
      ),
    );
  }
}

/// Template WhatsApp — mirrors /admin/whatsapp/templates (edit only, one
/// template per notification type, like the web).
CrudConfig whatsappTemplatesConfig() => CrudConfig(
  title: 'Template WhatsApp',
  noun: 'Template',
  icon: Icons.text_snippet_rounded,
  tone: Tone.success,
  fetch: (_) => _api.get('/api/whatsapp/templates'),
  listKey: 'data',
  titleOf: (t) => _templateTitles[t['type']] ?? str(t, 'name') ?? '-',
  subtitleOf: (t) => str(t, 'type'),
  metaOf: (t) => (str(t, 'message') ?? '').replaceAll('\n', ' '),
  statusOf: _activePill,
  sectionsOf: (context, t) => [
    DetailSection(rows: [InfoRow('الرسائل', str(t, 'message'))]),
  ],
  fields: (_) => const [
    FieldSpec('name', 'الاسم', required: true),
    FieldSpec('message', 'نص الرسالة', type: FieldType.multiline, required: true, helper: _variablesHelp),
    FieldSpec('isActive', 'نشط (إرسال تلقائي)', type: FieldType.toggle, initial: true),
  ],
  update: (t, v) => _api.put('/api/whatsapp/templates/${t['id']}', data: {...v, 'type': t['type']}),
);

/// Pengingat & OTP — mirrors /admin/whatsapp/notifications.
SettingsFormScreen whatsappReminderSettings() => SettingsFormScreen(
  title: 'تذكير بالفاتورة',
  load: () async {
    final res = await _api.get('/api/whatsapp/reminder-settings');
    final s = res is Map ? (mapOf(res.cast<String, dynamic>(), 'settings') ?? {}) : <String, dynamic>{};
    final days = s['reminderDays'];
    return {...s, 'reminderDays': days is List ? days.join(', ') : (days ?? '-7, -5, -3, 0').toString()};
  },
  fields: (_) => const [
    FieldSpec('enabled', 'إرسال تذكير الفواتير تلقائيًا', type: FieldType.toggle, helper: 'يُستخدم هذا الجدول لواتساب والبريد الإلكتروني وإشعارات تطبيق المشترك.'),
    FieldSpec(
      'reminderDays',
      'أيام التذكير',
      required: true,
      hint: '-7, -3, 0, 1',
      helper: 'نسبةً لتاريخ الاستحقاق: -3 = قبل 3 أيام، 0 = يوم الاستحقاق، 1 = بعد يوم. النطاق من -30 إلى 30 مفصولة بفاصلة.',
    ),
    FieldSpec('reminderTime', 'ساعة الإرسال', type: FieldType.time, required: true, helper: 'يبدأ إرسال التذكيرات من هذه الساعة وليس قبلها.'),
    FieldSpec.section('الإرسال الجماعي'),
    FieldSpec('batchSize', 'عدد الرسائل في الدفعة', type: FieldType.integer, min: 1),
    FieldSpec('batchDelay', 'الفاصل بين الدفعات (بالثواني)', type: FieldType.integer, min: 0),
    FieldSpec('randomize', 'ترتيب إرسال عشوائي (لتجنب الحظر)', type: FieldType.toggle),
    FieldSpec.section('OTP login مشترك'),
    FieldSpec('otpEnabled', 'تفعيل رمز OTP عبر واتساب', type: FieldType.toggle),
    FieldSpec('otpExpiry', 'صلاحية رمز OTP (بالدقائق)', type: FieldType.integer, min: 1),
  ],
  save: (v, _) {
    final days = (v['reminderDays'] as String).split(RegExp(r'[,\s]+')).where((s) => s.isNotEmpty).map((s) => int.tryParse(s)).toList();
    if (days.any((d) => d == null)) throw ApiException('أيام التذكير يجب أن تكون أرقامًا مفصولة بفاصلة.');
    if (days.any((d) => d! < -30 || d > 30)) throw ApiException('أيام التذكير يجب أن تكون بين -30 و 30.');
    return _api.put('/api/whatsapp/reminder-settings', data: {...v, 'reminderDays': days});
  },
);

/// Kirim WhatsApp — single message and broadcast, mirrors /admin/whatsapp/send.
Future<bool> sendWhatsappSingle(BuildContext context) => openForm(
  context,
  title: 'إرسال رسالة واتساب',
  submitLabel: 'إرسال',
  fields: const [
    FieldSpec('phone', 'رقم المستلم', type: FieldType.phone, required: true, hint: '+967 7XX XXX XXX'),
    FieldSpec('message', 'الرسائل', type: FieldType.multiline, required: true),
  ],
  success: 'تم إرسال الرسالة.',
  onSubmit: (v) => _api.post('/api/whatsapp/send', data: v),
);

/// Two steps like the web: filter customers, then pick recipients and write
/// the message (optionally from a template).
Future<bool> sendWhatsappBroadcast(BuildContext context) async {
  Json? filters;
  final step1 = await openForm(
    context,
    title: 'Broadcast · اختر المشترك',
    submitLabel: 'التالي',
    fields: [
      const FieldSpec(
        'status',
        'الحالة',
        type: FieldType.select,
        options: [('active', 'نشط'), ('isolated', 'معزول'), ('blocked', 'محظور'), ('stop', 'متوقف')],
      ),
      FieldSpec('profileId', 'الباقة', type: FieldType.select, loadOptions: Lookups.pppoeProfiles),
      FieldSpec('routerId', 'Router', type: FieldType.select, loadOptions: Lookups.routers),
      const FieldSpec('address', 'العنوان يحتوي على'),
    ],
    onSubmit: (v) async => filters = v,
  );
  if (!step1 || filters == null || !context.mounted) return false;

  final res = await _api.get(
    '/api/users/list',
    query: {
      for (final e in filters!.entries)
        if (!isBlank(e.value)) e.key: e.value,
    },
  );
  final users = extractList(res, listKey: 'users');
  if (!context.mounted) return false;
  if (users.isEmpty) {
    showToast(context, 'لا يوجد مشترك مطابقة.');
    return false;
  }
  final templates = <String, String>{};
  return openForm(
    context,
    title: 'Broadcast · ${users.length} مشترك',
    submitLabel: 'إرسال',
    fields: [
      FieldSpec(
        'userIds',
        'المستلمون',
        type: FieldType.multiSelect,
        required: true,
        options: [for (final u in users) ('${u['id']}', '${u['name'] ?? u['username']} · ${u['phone'] ?? '-'}')],
      ),
      FieldSpec(
        'templateId',
        'استخدام قالب',
        type: FieldType.select,
        loadOptions: () async {
          final r = await _api.get('/api/whatsapp/templates');
          final list = extractList(r, listKey: 'data');
          for (final t in list) {
            templates['${t['id']}'] = '${t['message'] ?? ''}';
          }
          return [for (final t in list) ('${t['id']}', _templateTitles[t['type']] ?? '${t['name']}')];
        },
        helper: 'يُستخدم نص القالب إذا تُرك حقل الرسالة فارغًا.',
      ),
      const FieldSpec('message', 'الرسائل', type: FieldType.multiline, helper: 'يمكن استخدام {{customerName}}, {{username}}, {{profileName}} وغيرها.'),
    ],
    initial: {
      'userIds': [for (final u in users) '${u['id']}'],
    },
    onSubmit: (v) async {
      final message = isBlank(v['message']) ? templates['${v['templateId']}'] : v['message'];
      if (isBlank(message)) throw ApiException('اكتب رسالة أو اختر قالبًا.');
      final r = await _api.postLong(
        '/api/whatsapp/broadcast',
        data: {'userIds': v['userIds'], 'message': message, 'delay': 2000},
        timeout: const Duration(minutes: 10),
      );
      final m = r is Map ? r.cast<String, dynamic>() : <String, dynamic>{};
      if (context.mounted) showToast(context, 'تم إرسال ${m['successCount'] ?? 0}، فشل ${m['failCount'] ?? 0}.');
    },
  );
}

/// Riwayat pengiriman WhatsApp (read-only).
CrudConfig whatsappHistoryConfig() => CrudConfig(
  title: 'سجل واتساب',
  noun: 'الرسائل',
  icon: Icons.history_rounded,
  tone: Tone.success,
  fetch: (q) => _api.get('/api/whatsapp/history', query: {...q}),
  listKey: 'data',
  pageSize: 100,
  searchParam: 'search',
  searchHint: 'ابحث بالرقم أو نص الرسالة',
  filters: const [('all', 'الكل'), ('sent', 'تم الإرسال'), ('failed', 'فشل')],
  titleOf: (h) => str(h, 'phone') ?? '-',
  subtitleOf: (h) => (str(h, 'message') ?? '').replaceAll('\n', ' '),
  metaOf: (h) => [str(h, 'provider'), formatDateTimeOrNull(dateOf(h, 'sentAt') ?? dateOf(h, 'createdAt'))].whereType<String>().join(' · '),
  toneOf: (h) => h['status'] == 'failed' ? Tone.danger : Tone.success,
  statusOf: (h) => StatusPill(label: h['status'] == 'failed' ? 'فشل' : 'تم الإرسال', tone: h['status'] == 'failed' ? Tone.danger : Tone.success),
  sectionsOf: (context, h) => [
    DetailSection(
      rows: [
        InfoRow('الرقم', str(h, 'phone'), copyable: true),
        InfoRow('Provider', str(h, 'provider')),
        InfoRow('الوقت', formatDateTimeOrNull(dateOf(h, 'createdAt') ?? dateOf(h, 'sentAt'))),
        InfoRow('Error', str(h, 'error') ?? str(h, 'errorMessage')),
        InfoRow('الرسائل', str(h, 'message')),
      ],
    ),
  ],
);

/// SMTP & email notifications — mirrors /admin/settings/email (settings tab).
SettingsFormScreen emailSettings() => SettingsFormScreen(
  title: 'إعدادات البريد الإلكتروني',
  load: () async => ((await _api.get('/api/settings/email')) as Map).cast<String, dynamic>(),
  fields: (_) => const [
    FieldSpec('enabled', 'تفعيل إرسال البريد الإلكتروني', type: FieldType.toggle),
    FieldSpec.section('Server SMTP'),
    FieldSpec('smtpHost', 'Host SMTP', required: true),
    FieldSpec('smtpPort', 'Port', type: FieldType.integer, required: true),
    FieldSpec('smtpSecure', 'SSL/TLS (port 465)', type: FieldType.toggle),
    FieldSpec('smtpUser', 'Username', required: true),
    FieldSpec('smtpPassword', 'كلمة المرور / كلمة مرور التطبيق', type: FieldType.password, helper: 'اتركها ******** إن لم ترغب بتغييرها.'),
    FieldSpec('fromEmail', 'بريد المرسل', type: FieldType.email, required: true),
    FieldSpec('fromName', 'اسم المرسل'),
    FieldSpec.section('الإشعارات'),
    FieldSpec('notifyNewUser', 'مشترك جديد', type: FieldType.toggle),
    FieldSpec('notifyInvoice', 'فاتورة جديدة', type: FieldType.toggle),
    FieldSpec('notifyPayment', 'تم استلام الدفعة', type: FieldType.toggle),
    FieldSpec('notifyExpired', 'انتهت الصلاحية', type: FieldType.toggle),
    FieldSpec('reminderEnabled', 'تذكير الفاتورة', type: FieldType.toggle),
    FieldSpec('reminderTime', 'ساعة التذكير', type: FieldType.time),
    FieldSpec('reminderDays', 'أيام قبل الاستحقاق', hint: '7,3,1'),
  ],
  save: (v, _) => _api.post('/api/settings/email', data: v),
  secondary: [
    FormAction('إرسال تجريبي', Icons.forward_to_inbox_rounded, (v) async {
      final res = await _api.post('/api/settings/email/test', data: {'email': v['fromEmail']});
      return res is Map ? res['message']?.toString() ?? 'تم إرسال بريد اختبار إلى ${v['fromEmail']}.' : null;
    }),
  ],
);

CrudConfig emailTemplatesConfig() => CrudConfig(
  title: 'Template Email',
  noun: 'Template',
  icon: Icons.mail_rounded,
  fetch: (_) => _api.get('/api/settings/email/templates'),
  listKey: 'data',
  titleOf: (t) => _templateTitles[t['type']] ?? str(t, 'name') ?? '-',
  subtitleOf: (t) => str(t, 'subject'),
  metaOf: (t) => str(t, 'type'),
  statusOf: _activePill,
  sectionsOf: (context, t) => [
    DetailSection(
      rows: [
        InfoRow('الموضوع', str(t, 'subject')),
        InfoRow('النوع', str(t, 'type')),
        InfoRow('طول محتوى HTML', '${(t['htmlBody'] as String?)?.length ?? 0} حرفًا'),
      ],
    ),
  ],
  fields: (t) => [
    const FieldSpec('name', 'الاسم', required: true),
    FieldSpec(
      'type',
      'النوع',
      type: FieldType.select,
      required: true,
      readOnly: t != null,
      options: [for (final e in _templateTitles.entries) (e.key, e.value)],
    ),
    const FieldSpec('subject', 'الموضوع', required: true),
    const FieldSpec('htmlBody', 'المحتوى (HTML)', type: FieldType.multiline, required: true, helper: _variablesHelp),
    const FieldSpec('isActive', 'نشط', type: FieldType.toggle, initial: true),
  ],
  create: CrudRoutes.postTo('/api/settings/email/templates'),
  update: CrudRoutes.putById('/api/settings/email/templates'),
  delete: CrudRoutes.deleteById('/api/settings/email/templates'),
);

CrudConfig emailHistoryConfig() => CrudConfig(
  title: 'سجل البريد الإلكتروني',
  noun: 'Email',
  icon: Icons.outbox_rounded,
  fetch: (q) => _api.get('/api/email/history', query: {...q}),
  listKey: 'history',
  pageSize: 100,
  filters: const [('all', 'الكل'), ('sent', 'تم الإرسال'), ('failed', 'فشل')],
  titleOf: (h) => str(h, 'subject') ?? '-',
  subtitleOf: (h) => str(h, 'toEmail') ?? str(h, 'to'),
  metaOf: (h) => formatDateTimeOrNull(dateOf(h, 'sentAt') ?? dateOf(h, 'createdAt')),
  toneOf: (h) => h['status'] == 'failed' ? Tone.danger : Tone.primary,
  statusOf: (h) => StatusPill(label: h['status'] == 'failed' ? 'فشل' : 'تم الإرسال', tone: h['status'] == 'failed' ? Tone.danger : Tone.success),
  sectionsOf: (context, h) => [
    DetailSection(
      rows: [
        InfoRow('إلى', str(h, 'toEmail') ?? str(h, 'to'), copyable: true),
        InfoRow('الموضوع', str(h, 'subject')),
        InfoRow('الوقت', formatDateTimeOrNull(dateOf(h, 'sentAt') ?? dateOf(h, 'createdAt'))),
        InfoRow('Error', str(h, 'error')),
      ],
    ),
  ],
);

/// Telegram backup & health reports — mirrors /admin/settings/telegram.
SettingsFormScreen telegramSettings() => SettingsFormScreen(
  title: 'Telegram Backup',
  load: () async => ((await _api.get('/api/telegram/settings')) as Map).cast<String, dynamic>(),
  fields: (_) => const [
    FieldSpec('enabled', 'إرسال نسخ احتياطي تلقائي', type: FieldType.toggle),
    FieldSpec('botToken', 'Bot token', type: FieldType.password),
    FieldSpec('chatId', 'معرّف محادثة المجموعة', hint: '-100xxxxxxxxxx'),
    FieldSpec('backupTopicId', 'Topic ID backup'),
    FieldSpec('healthTopicId', 'معرّف موضوع تقرير الصحة (Topic ID)'),
    FieldSpec(
      'schedule',
      'الجدول',
      type: FieldType.select,
      options: [('daily', 'يومي'), ('12h', 'كل 12 ساعة'), ('6h', 'كل 6 ساعات'), ('weekly', 'أسبوعي')],
    ),
    FieldSpec('scheduleTime', 'ساعة النسخ الاحتياطي', type: FieldType.time),
    FieldSpec('keepLastN', 'عدد النسخ الاحتياطية الأخيرة المطلوب حفظها', type: FieldType.integer, min: 1),
  ],
  save: (v, _) => _api.post('/api/telegram/settings', data: v),
  secondary: [
    FormAction('اختبار', Icons.send_rounded, (v) async {
      final res = await _api.post('/api/telegram/test', data: v);
      return res is Map ? res['message']?.toString() : null;
    }),
    FormAction('اختبار النسخ الاحتياطي', Icons.backup_rounded, (_) async {
      final res = await _api.postLong('/api/telegram/test-backup');
      return res is Map ? res['message']?.toString() : null;
    }),
  ],
);

/// Telegram bot commands (/cek, /redaman) — mirrors /admin/settings/telegram-bot.
SettingsFormScreen telegramBotSettings() => SettingsFormScreen(
  title: 'Bot Telegram',
  load: () async => ((await _api.get('/api/telegram/bot-settings')) as Map).cast<String, dynamic>(),
  header: (context, s) {
    final hook = mapOf(s, 'webhook');
    final url = str(hook, 'url');
    final pending = hook?['pending_update_count'];
    final error = str(hook, 'last_error_message');
    final secret = str(s, 'webhookSecret');
    Widget copyRow(String label, String value) => Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(label, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: context.colors.onSurfaceVariant)),
              const SizedBox(height: 2),
              // عرض penuh dan bisa diblok: URL webhook panjang, jangan dipotong.
              SelectableText(value, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
            ],
          ),
        ),
        IconButton(
          tooltip: 'نسخ',
          icon: const Icon(Icons.copy_rounded, size: 18),
          onPressed: () {
            Clipboard.setData(ClipboardData(text: value));
            ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('نُسخ $label')));
          },
        ),
      ],
    );
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(Gap.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              url != null ? 'Webhook نشط' : 'Webhook غير مُعد بعد',
              style: TextStyle(fontWeight: FontWeight.w800, color: url != null ? context.tone(Tone.success) : context.colors.onSurfaceVariant),
            ),
            const SizedBox(height: 8),
            if (url != null) copyRow('رابط Webhook', url) else const Text('أدخل رمز البوت (Token) وفعّل البوت ثم اضغط إعداد Webhook.', style: TextStyle(fontSize: 13)),
            if (pending is num && pending > 0) Padding(padding: const EdgeInsets.only(top: 6), child: Text('قيد الانتظار: $pending تحديث', style: const TextStyle(fontSize: 13))),
            if (error != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text('Error: $error', style: TextStyle(fontSize: 13, color: context.colors.error))),
            if (secret != null) ...[const SizedBox(height: 6), copyRow('Webhook secret', secret)],
          ],
        ),
      ),
    );
  },
  fields: (_) => const [
    FieldSpec('enabled', 'تفعيل البوت', type: FieldType.toggle),
    FieldSpec('botToken', 'Bot token', type: FieldType.password),
    FieldSpec('allowedChatIds', 'معرّفات المحادثة المسموحة (Chat ID)', hint: '12345, -1009876', helper: 'افصل بينها بفاصلة. فارغ = جميع المحادثات.'),
    FieldSpec('enableStart', 'أمر /start', type: FieldType.toggle),
    FieldSpec('enableCekPelanggan', 'أمر الاستعلام عن مشترك', type: FieldType.toggle),
    FieldSpec('enableRedaman', 'أمر فحص الإشارة', type: FieldType.toggle),
  ],
  save: (v, _) => _api.post('/api/telegram/bot-settings', data: v),
  secondary: [
    FormAction('إعداد إشعارات الويب', Icons.link_rounded, (_) async {
      final res = await _api.put('/api/telegram/bot-settings', data: {'action': 'set'});
      return res is Map ? res['message']?.toString() : null;
    }),
    FormAction('فصل Webhook', Icons.link_off_rounded, (_) async {
      final res = await _api.put('/api/telegram/bot-settings', data: {'action': 'unset'});
      return res is Map ? res['message']?.toString() : null;
    }),
  ],
);
