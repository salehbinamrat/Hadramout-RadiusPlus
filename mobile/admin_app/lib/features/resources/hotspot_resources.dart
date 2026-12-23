import 'dart:math' as math;

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:share_plus/share_plus.dart';

import '../../core/api/api_client.dart';
import '../../core/crud/crud_list_screen.dart';
import '../../core/crud/lookups.dart';
import '../../core/files.dart';
import '../../core/formatters.dart';
import '../../core/forms/field_spec.dart';
import '../../core/forms/form_screen.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/guides/guides.dart';
import '../print/voucher_print.dart';

final _api = ApiClient.instance;

Widget _activePill(Json i) =>
    i['isActive'] == false ? const StatusPill(label: 'غير نشط', tone: Tone.neutral) : const StatusPill(label: 'نشط', tone: Tone.success);

const _units = {'MINUTES': 'دقيقة', 'HOURS': 'ساعة', 'DAYS': 'يوم', 'MONTHS': 'شهر'};
String validityText(Json? p) => p == null ? '-' : '${p['validityValue'] ?? '-'} ${_units[p['validityUnit']] ?? p['validityUnit'] ?? ''}';

String _bytes(num b) {
  if (b >= 1 << 30) return '${(b / (1 << 30)).toStringAsFixed(b % (1 << 30) == 0 ? 0 : 1)} GB';
  return '${(b / (1 << 20)).round()} MB';
}

/// Profil Hotspot — mirrors /admin/hotspot/profile.
CrudConfig hotspotProfilesConfig() {
  Json payload(Json v) {
    final quota = v.remove('usageQuotaValue') as num?;
    final unit = v.remove('usageQuotaUnit') ?? 'MB';
    final dl = v.remove('speedDownload') ?? 0;
    final ul = v.remove('speedUpload') ?? 0;
    final burst = (v.remove('speedBurst') as String?)?.trim();
    return {
      ...v,
      'speed': burst != null && burst.isNotEmpty ? burst : '${dl}M/${ul}M',
      'usageQuota': quota == null || quota <= 0 ? null : (quota * (unit == 'GB' ? 1 << 30 : 1 << 20)).floor(),
      'usageDuration': (v['usageDuration'] as num?) == null || (v['usageDuration'] as num) <= 0 ? null : v['usageDuration'],
    };
  }

  Json initial(Json p) {
    final speed = (p['speed'] as String?) ?? '';
    final parts = speed.trim().split(RegExp(r'\s+'));
    final simple = parts.first.split('/');
    num? mbps(String s) {
      final n = num.tryParse(s.replaceAll(RegExp(r'[^0-9.]'), ''));
      if (n == null) return null;
      return s.toLowerCase().endsWith('k') ? n / 1024 : n;
    }

    final quota = p['usageQuota'] is num ? p['usageQuota'] as num : num.tryParse('${p['usageQuota'] ?? ''}');
    final gb = quota != null && quota >= (1 << 30) && quota % (1 << 30) == 0;
    return {
      ...p,
      'commissionPercent': p['commissionBps'] == null ? null : numOf(p,'commissionBps') / 100,
      'speedDownload': simple.isNotEmpty ? mbps(simple[0]) : null,
      'speedUpload': simple.length > 1 ? mbps(simple[1]) : null,
      'speedBurst': parts.length >= 3 ? speed : null,
      'usageQuotaValue': quota == null ? null : (gb ? quota / (1 << 30) : quota / (1 << 20)).round(),
      'usageQuotaUnit': gb ? 'GB' : 'MB',
    };
  }

  return CrudConfig(
    title: 'باقات Hotspot',
    noun: 'الباقة',
    icon: Icons.wifi_rounded,
    tone: Tone.accent,
    fetch: (_) => _api.get('/api/hotspot/profiles'),
    listKey: 'profiles',
    titleOf: (p) => str(p, 'name') ?? '-',
    subtitleOf: (p) => '${p['speed'] ?? '-'} · ${validityText(p)}',
    metaOf: (p) => [
      'سعر التكلفة ${formatCurrency(numOf(p, 'costPrice'))}',
      if (p['commissionBps'] != null) "عمولة ${numOf(p,'commissionBps') / 100}%",
      if (numOf(p, 'resellerFee') > 0) 'عمولة الوكيل ${formatCurrency(numOf(p, 'resellerFee'))}',
      if (p['usageQuota'] != null) 'حجم البيانات ${_bytes(numOf(p, 'usageQuota'))}',
    ].join(' · '),
    trailingOf: (context, p) => AmountTrailing(amount: formatCurrency(numOf(p, 'sellingPrice')), pill: p['isActive'] == false ? _activePill(p) : null),
    sectionsOf: (context, p) => [
      DetailSection(
        title: 'السعر',
        rows: [
          InfoRow('سعر البيع', formatCurrency(numOf(p, 'sellingPrice'))),
          InfoRow('سعر التكلفة', formatCurrency(numOf(p, 'costPrice'))),
          InfoRow('عمولة الوكيل', formatCurrency(numOf(p, 'resellerFee'))),
        ],
      ),
      DetailSection(
        title: 'الخدمة',
        rows: [
          InfoRow('السرعة', str(p, 'speed'), copyable: true),
          InfoRow('مدة الصلاحية', validityText(p)),
          InfoRow('حجم البيانات', p['usageQuota'] == null ? 'غير محدود' : _bytes(numOf(p, 'usageQuota'))),
          InfoRow('زمن الاستخدام', p['usageDuration'] == null ? 'غير محدود' : '${p['usageDuration']} ${_units[p['usageDurationUnit']] ?? ''}'),
          InfoRow('الأجهزة المتزامنة', str(p, 'sharedUsers')),
          InfoRow('مجموعة الباقة', str(p, 'groupProfile'), copyable: true),
          InfoRow('متاح للبيع للوكيل', p['agentAccess'] == true ? 'نعم' : 'لا'),
          InfoRow('متاح في الكروت الإلكترونية', p['eVoucherAccess'] == true ? 'نعم' : 'لا'),
        ],
      ),
    ],
    fields: (p) => [
      const FieldSpec('name', 'اسم الباقة', required: true, hint: 'مثال: يوم واحد بسرعة 5 Mbps'),
      const FieldSpec.section('السعر'),
      const FieldSpec('sellingPrice', 'سعر بيع الكرت', type: FieldType.integer, required: true, min: 0),
      FieldSpec('commissionPercent', 'عمولة الوكيل من سعر البيع %', type: FieldType.decimal,
        required: true, initial: p == null ? 0 : null, min: 0, max: 100, hint: '10',
        helper: 'مثال 10% من 1000 ر.ي تساوي 100 ر.ي وصافي التكلفة 900 ر.ي. حتى منزلتين عشريتين.'),
      const FieldSpec.section('السرعة'),
      const FieldSpec('speedDownload', 'سرعة التنزيل (Mbps)', type: FieldType.decimal, initial: 5, required: true),
      const FieldSpec('speedUpload', 'سرعة الرفع (Mbps)', type: FieldType.decimal, initial: 5, required: true),
      const FieldSpec('speedBurst', 'حد السرعة الكامل (Burst)', hint: '5M/5M 10M/10M 4M/4M 8', helper: 'اتركه فارغًا لاستخدام السرعات أعلاه.'),
      const FieldSpec.section('الصلاحية وحدود الاستخدام'),
      const FieldSpec('validityValue', 'مدة الصلاحية', type: FieldType.integer, required: true, min: 1),
      const FieldSpec(
        'validityUnit',
        'الوحدة',
        type: FieldType.select,
        required: true,
        initial: 'HOURS',
        options: [('MINUTES', 'دقائق'), ('HOURS', 'ساعات'), ('DAYS', 'أيام'), ('MONTHS', 'أشهر')],
      ),
      const FieldSpec('usageQuotaValue', 'حجم البيانات', type: FieldType.integer, min: 0, helper: 'اتركه فارغًا لعدم تحديد حد.'),
      const FieldSpec('usageQuotaUnit', 'وحدة البيانات', type: FieldType.select, initial: 'MB', options: [('MB', 'MB'), ('GB', 'GB')]),
      const FieldSpec('usageDuration', 'حد زمن الاستخدام', type: FieldType.integer, min: 0, helper: 'إجمالي زمن الاتصال الفعلي. اتركه فارغًا لعدم تحديد حد.'),
      const FieldSpec(
        'usageDurationUnit',
        'وحدة زمن الاستخدام',
        type: FieldType.select,
        initial: 'HOURS',
        options: [('MINUTES', 'دقائق'), ('HOURS', 'ساعات'), ('DAYS', 'أيام')],
      ),
      const FieldSpec('sharedUsers', 'الأجهزة المتزامنة', type: FieldType.integer, initial: 1, min: 1),
      const FieldSpec('groupProfile', 'مجموعة باقات RADIUS', initial: 'salfanetradius'),
      const FieldSpec.section('المبيعات'),
      const FieldSpec('agentAccess', 'متاح للبيع للوكيل', type: FieldType.toggle, initial: true),
      const FieldSpec('eVoucherAccess', 'متاح للبيع الإلكتروني', type: FieldType.toggle, initial: true),
      if (p != null) const FieldSpec('isActive', 'باقة نشطة', type: FieldType.toggle, initial: true),
    ],
    initialOf: initial,
    create: (v) => _api.post('/api/hotspot/profiles', data: payload(v)),
    update: (p, v) => _api.put('/api/hotspot/profiles', data: {'id': p['id'], ...payload(v)}),
    delete: CrudRoutes.deleteWithQueryId('/api/hotspot/profiles'),
    deleteMessage: (p) => 'سيتم حذف الباقة "${p['name']}" وفق سياسة النظام.',
    itemActions: [
      CommonActions.confirmPost('مزامنة إعدادات الباقة', Icons.sync_rounded, (_) => '/api/hotspot/profiles/sync', body: (p) => {'profileId': p['id']}, long: true),
    ],
    toolbar: [
      CommonActions.confirmPost(
        'مزامنة جميع الباقات',
        Icons.sync_rounded,
        (_) => '/api/hotspot/profiles/sync',
        confirm: 'تُزامن إعدادات الباقات مع RADIUS والراوترات المحلية المعنية.',
        long: true,
      ),
    ],
  );
}

/// Template cetak voucher — mirrors /admin/hotspot/template.
/// Template colour lives in one CSS line, `.vc-theme { --vc-warna: …; --vc-teks: … }`
/// (same convention as the web editor's colour picker).
final _themeRe = RegExp(r'(\.vc-theme\s*\{[^}]*?--vc-warna:\s*)(#[0-9a-fA-F]{3,8})([^}]*?--vc-teks:\s*)(#[0-9a-fA-F]{3,8})');

const _voucherSwatches = [
  ('#1d4ed8', 'أزرق'),
  ('#0f766e', 'فيروزي'),
  ('#15803d', 'أخضر'),
  ('#ea580c', 'برتقالي'),
  ('#ff8c00', 'برتقالي فاتح'),
  ('#dc2626', 'أحمر'),
  ('#db2777', 'وردي'),
  ('#7c3aed', 'بنفسجي'),
  ('#111111', 'أسود'),
];

String? voucherTemplateColor(String html) => _themeRe.firstMatch(html)?.group(2)?.toLowerCase();

String _readableTextOn(String hex) {
  var h = hex.replaceFirst('#', '');
  if (h.length == 3) h = h.split('').map((c) => '$c$c').join();
  double ch(int i) {
    final c = int.parse(h.substring(i, i + 2), radix: 16) / 255;
    return c <= 0.03928 ? c / 12.92 : math.pow((c + 0.055) / 1.055, 2.4).toDouble();
  }

  return 0.2126 * ch(0) + 0.7152 * ch(2) + 0.0722 * ch(4) > 0.179 ? '#111111' : '#ffffff';
}

String setVoucherTemplateColor(String html, String hex) => html.replaceFirstMapped(_themeRe, (m) => '${m[1]}$hex${m[3]}${_readableTextOn(hex)}');

/// The original orange card (hard-coded #ff8c00) predates the colour line;
/// same in-place conversion as the web editor's enableVoucherColor.
bool _canEnableVoucherColor(String html) =>
    voucherTemplateColor(html) == null && RegExp('#ff8c00', caseSensitive: false).hasMatch(html) && html.contains('voucher-card');

String _enableVoucherColor(String html) {
  const themeLine = '/* تعديل لون الخلفية عبر --vc-warna ولون النص عبر --vc-teks. */\n.vc-theme { --vc-warna: #ff8c00; --vc-teks: #ffffff; }\n';
  var out = html
      .replaceAll('class="voucher-card ', 'class="vc-theme voucher-card ')
      .replaceAll(RegExp(r'background:\s*#ff8c00;\s*color:\s*#fff;', caseSensitive: false), 'background: var(--vc-warna); color: var(--vc-teks);')
      .replaceAll(RegExp(r'color:\s*#ff8c00;', caseSensitive: false), 'color: color-mix(in srgb, var(--vc-warna) 80%, #000000);')
      .replaceAll(RegExp(r'1px dashed #ffa500;', caseSensitive: false), '1px dashed var(--vc-warna);')
      .replaceAll(RegExp(r'background:\s*#fffaf0;', caseSensitive: false), 'background: color-mix(in srgb, var(--vc-warna) 8%, #ffffff);');
  out = out.contains('<style>')
      ? out.replaceFirst('<style>', '<style>\n$themeLine')
      : out.replaceFirstMapped(RegExp(r'(\{include file="rad-template-header\.tpl"\}\n?)'), (m) => '${m[1]}<style>\n$themeLine</style>\n');
  return out;
}

/// Built-in models served by the backend (GET /api/voucher-templates/presets).
Map<String, Json> _templatePresets = {};

Future<FieldOptions> _loadTemplatePresets() async {
  final list = extractList(await _api.get('/api/voucher-templates/presets'), listKey: 'presets');
  _templatePresets = {for (final p in list) '${p['key']}': p};
  return [for (final p in list) ('${p['key']}', '${p['name']} · ${p['perA4']}/A4')];
}

CrudConfig voucherTemplatesConfig() => CrudConfig(
  title: 'قوالب الكروت',
  noun: 'القالب',
  icon: Icons.print_rounded,
  tone: Tone.violet,
  fetch: (_) => _api.get('/api/voucher-templates'),
  titleOf: (t) => str(t, 'name') ?? '-',
  subtitleOf: (t) => t['isDefault'] == true ? 'يستخدم تلقائيًا عند الطباعة' : null,
  statusOf: _activePill,
  sectionsOf: (context, t) => [
    DetailSection(
      rows: [
        InfoRow('القالب الافتراضي', t['isDefault'] == true ? 'نعم' : 'لا'),
        InfoRow('الحالة', t['isActive'] == false ? 'غير نشط' : 'نشط'),
        InfoRow('طول HTML', '${(t['htmlTemplate'] as String?)?.length ?? 0} حرفًا'),
      ],
    ),
  ],
  fields: (t) => [
    if (t == null)
      const FieldSpec(
        'preset',
        'البدء من قالب جاهز',
        type: FieldType.select,
        loadOptions: _loadTemplatePresets,
        helper: 'يُستخدم محتوى القالب الجاهز إذا تُرك حقل HTML فارغًا.',
      ),
    const FieldSpec('name', 'اسم القالب', required: true),
    FieldSpec(
      'htmlTemplate',
      'قالب HTML',
      type: FieldType.multiline,
      required: t != null,
      helper:
          "المتغيرات: {\$vs['code']}, {\$vs['secret']}, {\$vs['validity']}, {\$vs['quota']}, {\$vs['router_name']}, {number_format(\$vs['total'], 0, ',', '.')}. للتعديلات الكبيرة استخدم محرر الويب.",
    ),
    const FieldSpec('isDefault', 'تعيين كقالب افتراضي للطباعة', type: FieldType.toggle),
    const FieldSpec('isActive', 'نشط', type: FieldType.toggle, initial: true),
  ],
  create: (v) {
    final preset = _templatePresets[v.remove('preset')];
    if (isBlank(v['htmlTemplate'])) {
      if (preset == null) throw ApiException('اختر قالبًا جاهزًا أو أدخل محتوى HTML.');
      v['htmlTemplate'] = preset['htmlTemplate'];
    }
    return _api.post('/api/voucher-templates', data: v);
  },
  update: CrudRoutes.putById('/api/voucher-templates'),
  delete: CrudRoutes.deleteById('/api/voucher-templates'),
  metaOf: (t) => voucherTemplateColor('${t['htmlTemplate'] ?? ''}') == null ? null : 'اللون ${voucherTemplateColor('${t['htmlTemplate']}')}',
  itemActions: [
    CrudAction('تعديل اللون', Icons.palette_rounded, (ctx, t) async {
      var html = '${t['htmlTemplate'] ?? ''}';
      if (_canEnableVoucherColor(html)) html = _enableVoucherColor(html);
      final current = voucherTemplateColor(html);
      if (current == null) {
        await showDialog<void>(
          context: ctx,
          builder: (dc) => AlertDialog(
            title: const Text('لا يمكن تغيير اللون'),
            content: const Text('هذا القالب لا يدعم متغيرات الألوان. اختر استبداله بقالب جاهز إذا أردت تعديل لونه.'),
            actions: [TextButton(onPressed: () => Navigator.of(dc).pop(), child: const Text('فهمت'))],
          ),
        );
        return false;
      }
      return openForm(
        ctx,
        title: 'لون ${t['name'] ?? 'القالب'}',
        fields: [
          FieldSpec('swatch', 'اختر اللون', type: FieldType.select, options: [for (final (hex, name) in _voucherSwatches) (hex, '$name  $hex')]),
          FieldSpec(
            'hex',
            'أو أدخل رمز اللون',
            hint: '#1d4ed8',
            helper: 'يستخدم عند إدخاله بصيغة #RRGGBB.',
            validator: (v, _) {
              final s = '${v ?? ''}'.trim();
              return s.isEmpty || RegExp(r'^#[0-9a-fA-F]{6}$').hasMatch(s) ? null : 'الصيغة المطلوبة #RRGGBB';
            },
          ),
        ],
        initial: {'swatch': _voucherSwatches.any((w) => w.$1 == current) ? current : null},
        success: 'تم تعديل لون القالب.',
        onSubmit: (v) {
          final hex = isBlank(v['hex']) ? '${v['swatch'] ?? ''}' : '${v['hex']}'.trim().toLowerCase();
          if (hex.isEmpty) throw ApiException('اختر لونًا أولاً.');
          return _api.put(
            '/api/voucher-templates/${t['id']}',
            data: {'name': t['name'], 'htmlTemplate': setVoucherTemplateColor(html, hex), 'isDefault': t['isDefault'], 'isActive': t['isActive']},
          );
        },
      );
    }, kind: ActionKind.primary),
    CommonActions.form(
      'استبدال بقالب جاهز',
      Icons.dashboard_customize_rounded,
      fields: (_) => const [
        FieldSpec.note('سيُستبدل محتوى HTML بقالب جاهز، مع بقاء الاسم والحالة.'),
        FieldSpec('preset', 'القالب الجاهز', type: FieldType.select, required: true, loadOptions: _loadTemplatePresets),
      ],
      submitLabel: 'استبدال',
      success: 'تم استبدال القالب.',
      submit: (t, v) {
        final preset = _templatePresets['${v['preset']}'];
        if (preset == null) throw ApiException('القالب الجاهز غير موجود.');
        return _api.put(
          '/api/voucher-templates/${t['id']}',
          data: {'name': t['name'], 'htmlTemplate': preset['htmlTemplate'], 'isDefault': t['isDefault'], 'isActive': t['isActive']},
        );
      },
    ),
  ],
  toolbar: [
    CommonActions.confirmPost(
      'إضافة القوالب الجاهزة',
      Icons.library_add_rounded,
      (_) => '/api/voucher-templates/presets',
      body: (_) => const {},
      confirm: 'إضافة القوالب الجاهزة غير الموجودة: قياسي 50/A4، كبير 21/A4، مختصر 50/A4، صغير 60/A4.',
    ),
  ],
);

/// Agent (reseller voucher) — mirrors /admin/hotspot/agent.
CrudConfig agentsConfig() => CrudConfig(
  title: 'الوكيل',
  noun: 'الوكيل',
  icon: Icons.storefront_rounded,
  tone: Tone.accent,
  fetch: (_) => _api.get('/api/hotspot/agents'),
  listKey: 'agents',
  titleOf: (a) => str(a, 'name') ?? '-',
  subtitleOf: (a) => str(a, 'phone'),
  metaOf: (a) => [
    str(mapOf(a, 'router'), 'name'),
    if (mapOf(a, 'stats') != null) '${mapOf(mapOf(a, 'stats'), 'currentMonth')?['count'] ?? 0} كرت مباع هذا الشهر',
  ].whereType<String>().join(' · '),
  trailingOf: (context, a) => AmountTrailing(amount: formatCurrency(numOf(a, 'balance')), pill: _activePill(a)),
  figureLabel: 'الرصيد',
  figureOf: (a) => formatCurrency(numOf(a, 'balance')),
  sectionsOf: (context, a) => [
    DetailSection(
      rows: [
        InfoRow('الهاتف', str(a, 'phone'), copyable: true),
        InfoRow('البريد الإلكتروني', str(a, 'email'), copyable: true),
        InfoRow('العنوان', str(a, 'address')),
        InfoRow('الراوتر', str(mapOf(a, 'router'), 'name') ?? 'جميع الراوترات'),
        InfoRow('الحد الأدنى للرصيد', a['minBalance'] == null ? null : formatCurrency(numOf(a, 'minBalance'))),
        InfoRow('تاريخ التسجيل', formatDateOrNull(dateOf(a, 'createdAt'))),
        InfoRow('الحالة', a['isActive'] == false ? 'غير نشط' : 'نشط'),
      ],
    ),
  ],
  fields: (a) => [
    const FieldSpec('name', 'اسم الوكيل', required: true),
    const FieldSpec('phone', 'رقم هاتف تسجيل دخول الوكيل', type: FieldType.phone, required: true, hint: '+967 7XX XXX XXX'),
    FieldSpec('password', a?['hasPassword'] == true ? 'تغيير كلمة المرور' : 'كلمة مرور الموزع',
        type: FieldType.password, required: a?['hasPassword'] != true, omitWhenEmpty: true,
        helper: 'من 12 حرفًا حتى 72 بايت. اتركها فارغة للاحتفاظ بكلمة المرور الحالية.'),
    const FieldSpec('requireOtp', 'طلب رمز واتساب بعد كلمة المرور', type: FieldType.toggle, initial: true,
        helper: 'عند التفعيل يتطلب الدخول مزود واتساب نشطًا وخدمة التحقق.'),
    const FieldSpec('email', 'البريد الإلكتروني', type: FieldType.email),
    const FieldSpec('address', 'العنوان', type: FieldType.multiline),
    FieldSpec('routerId', 'الراوتر', type: FieldType.select, loadOptions: Lookups.routers, helper: 'اتركه فارغًا لتكون كروت الوكيل عامة لجميع الراوترات.'),
    if (a != null) const FieldSpec('isActive', 'نشط', type: FieldType.toggle, initial: true),
  ],
  initialOf: (a) => {...a, 'routerId': mapOf(a, 'router')?['id'] ?? a['routerId']},
  create: CrudRoutes.postTo('/api/hotspot/agents'),
  update: CrudRoutes.putWithBodyId('/api/hotspot/agents'),
  delete: CrudRoutes.deleteWithQueryId('/api/hotspot/agents'),
  itemActions: [
    CrudAction('تعديل الرصيد', Icons.account_balance_wallet_rounded, (ctx, a) {
      final random = math.Random.secure();
      final key = List.generate(16, (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
      return openForm(
        ctx,
        title: 'تعديل الرصيد',
        fields: [
          FieldSpec.note('الرصيد الحالي ${formatCurrency(numOf(a, 'balance'))}.'),
          const FieldSpec(
            'type',
            'نوع العملية',
            type: FieldType.select,
            required: true,
            initial: 'add',
            options: [('add', 'إضافة رصيد'), ('subtract', 'خصم الرصيد')],
          ),
          const FieldSpec('amount', 'المبلغ', type: FieldType.integer, required: true, min: 1),
          const FieldSpec('note', 'ملاحظة'),
        ],
        submitLabel: 'حفظ',
        onSubmit: (v) => _api.post('/api/hotspot/agents/balance', data: {
          ...v, 'agentId': a['id'], 'expectedBalance': a['balance'], 'idempotencyKey': key,
        }),
        success: 'تم تحديث رصيد الوكيل.',
      );
    }, kind: ActionKind.primary),
    CrudAction('سجل المبيعات', Icons.receipt_long_rounded, (ctx, a) async {
      await Navigator.of(ctx).push(MaterialPageRoute(builder: (_) => AgentHistoryScreen(agent: a)));
      return false;
    }),
  ],
  bulkActions: [
    CrudAction('تفعيل', Icons.play_circle_outline_rounded, (ctx, sel) async {
      for (final a in (sel['items'] as List).cast<Json>()) {
        await _api.put('/api/hotspot/agents', data: {'id': a['id'], 'isActive': true});
      }
      return true;
    }),
    CrudAction('تعطيل', Icons.pause_circle_outline_rounded, (ctx, sel) async {
      for (final a in (sel['items'] as List).cast<Json>()) {
        await _api.put('/api/hotspot/agents', data: {'id': a['id'], 'isActive': false});
      }
      return true;
    }),
  ],
);

class AgentHistoryScreen extends StatefulWidget {
  const AgentHistoryScreen({super.key, required this.agent});
  final Json agent;

  @override
  State<AgentHistoryScreen> createState() => _AgentHistoryScreenState();
}

class _AgentHistoryScreenState extends State<AgentHistoryScreen> {
  DateTime _month = DateTime(DateTime.now().year, DateTime.now().month);
  Json? _data;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _data = null;
      _error = null;
    });
    try {
      final res = await _api.get('/api/hotspot/agents/${widget.agent['id']}/history', query: {'month': _month.month, 'year': _month.year});
      if (mounted) setState(() => _data = res is Map ? res.cast<String, dynamic>() : {});
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  void _shift(int months) {
    _month = DateTime(_month.year, _month.month + months);
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final list = extractList(_data, listKey: 'sales');
    return Scaffold(
      appBar: AppBar(title: Text('مبيعات ${widget.agent['name'] ?? ''}'), actions: const [GuideAction()]),
      body: ListView(
        padding: EdgeInsets.fromLTRB(Gap.page, Gap.sm, Gap.page, listBottomPadding(context)),
        children: [
          Row(
            children: [
              IconButton(tooltip: 'الشهر السابق', icon: const Icon(Icons.chevron_left_rounded), onPressed: () => _shift(-1)),
              Expanded(
                child: Center(
                  child: Text(formatDate(_month).split(' ').skip(1).join(' '), style: const TextStyle(fontWeight: FontWeight.w700)),
                ),
              ),
              IconButton(tooltip: 'الشهر التالي', icon: const Icon(Icons.chevron_right_rounded), onPressed: () => _shift(1)),
            ],
          ),
          if (_error != null) Text(_error!, style: TextStyle(color: context.tone(Tone.danger))),
          if (_data == null && _error == null)
            const Padding(
              padding: EdgeInsets.all(Gap.xl),
              child: Center(child: CircularProgressIndicator()),
            ),
          if (_data != null) ...[
            Card(
              child: Padding(
                padding: const EdgeInsets.all(Gap.lg),
                child: Row(
                  children: [
                    Expanded(
                      child: LabeledFigure(label: 'الكروت المباعة', value: '${_data!['count'] ?? list.length}', valueSize: 18),
                    ),
                    Expanded(
                      child: LabeledFigure(label: 'عمولة الوكيل', value: formatCurrency(numOf(_data, 'total')), valueSize: 18),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: Gap.md),
            for (final h in list)
              Padding(
                padding: const EdgeInsets.only(bottom: Gap.sm),
                child: EntityTile(
                  icon: Icons.confirmation_number_rounded,
                  tone: Tone.success,
                  title: str(h, 'voucherCode') ?? '-',
                  subtitle: str(h, 'profileName'),
                  meta: formatDateTimeOrNull(dateOf(h, 'createdAt')),
                  trailing: Text('+${formatCurrency(numOf(h, 'amount'))}', style: const TextStyle(fontWeight: FontWeight.w700)),
                ),
              ),
          ],
        ],
      ),
    );
  }
}

/// Voucher hotspot — mirrors /admin/hotspot/voucher.
CrudConfig vouchersConfig() {
  Json profileOf(Json v) => mapOf(v, 'profile') ?? const {};
  List<Json> sel(Json s) => (s['items'] as List).cast<Json>();

  String frozenTime(Json v) {
    final ms = v['frozenMs'];
    if (ms is! num) return 'لم تبدأ الصلاحية';
    final seconds = (ms / 1000).ceil();
    return [seconds ~/ 3600, seconds ~/ 60 % 60, seconds % 60].map((n) => n.toString().padLeft(2, '0')).join(':');
  }

  CrudAction control(String action, String label, IconData icon) => CrudAction(
    label,
    icon,
    (ctx, v) async {
      final reason = await askReason(ctx, title: "$label · ${v['code']}", confirmLabel: label, destructive: action != 'resume');
      if (reason == null || !ctx.mounted) return false;
      return runAction(ctx, () async {
        final reply = await _api.postLong('/api/hotspot/voucher/access', data: {
          'action': action, 'id': v['id'], 'revision': v['pauseRevision'], 'reason': reason,
        });
        if (reply is! Map || reply['paused'] != (action != 'resume') || reply['remaining'] is! int) {
          throw ApiException('تعذّر تأكيد حالة الكرت. حدّث القائمة.');
        }
        if (ctx.mounted) {
          showToast(ctx, action == 'resume' ? 'يمكن للمشترك تسجيل الدخول مجددًا.' :
            reply['remaining'] == 0 ? 'الكرت موقوف ولا توجد جلسات مفتوحة.' : 'الكرت موقوف. الفصل غير مؤكد، أعد المحاولة.');
        }
      });
    },
    anyPermission: const ['hotspot.manage'],
    visible: (v) => v['pauseRevision'] is int && (action == 'retry' || v['status'] != 'EXPIRED') &&
        ((v['pausedAt'] != null) == (action == 'resume' || action == 'retry')),
  );

  Json filtersOf(Json action) {
    final query = mapOf(action, 'query');
    if (query == null) throw ApiException('تعذر تحديد نطاق الكروت. حدّث القائمة.');
    return {
      if (query['search'] != null) 'search': query['search'],
      if (query['createdOn'] != null) 'createdOn': query['createdOn'],
      if (query['status'] != null) 'status': query['status'],
    };
  }

  return CrudConfig(
    title: 'كروت Hotspot',
    createPermission: 'vouchers.generate',
    deletePermission: 'vouchers.delete',
    noun: 'الكرت',
    icon: Icons.confirmation_number_rounded,
    fetch: (q) => _api.get('/api/hotspot/voucher', query: {...q}),
    listKey: 'vouchers',
    pageSize: 100,
    searchParam: 'search',
    searchHint: 'البحث برقم الكرت',
    createdOnFilter: true,
    filters: const [('all', 'الكل'), ('WAITING', 'غير مستخدم'), ('ACTIVE', 'نشط'), ('PAUSED', 'موقوف من الإدارة'), ('EXPIRED', 'منتهي الصلاحية')],
    fetchLimitNote: 'استخدم البحث للوصول إلى الكروت المطلوبة.',
    titleOf: (v) => str(v, 'code') ?? '-',
    subtitleOf: (v) => str(profileOf(v), 'name'),
    metaOf: (v) => [
      str(mapOf(v, 'agent'), 'name'),
      str(mapOf(v, 'router'), 'name'),
      if (v['pausedAt'] != null && v['pauseFreeze'] == true) 'المتبقي ${frozenTime(v)}',
      if (v['pausedAt'] != null && ['working', 'pending'].contains(v['disconnectState'])) 'الفصل غير مؤكد',
      if (v['expiresAt'] != null) 'انتهاء الصلاحية ${formatDateTimeOrNull(dateOf(v, 'expiresAt'))}',
    ].whereType<String>().join(' · '),
    toneOf: (v) => statusTone(str(v, 'status') ?? 'WAITING'),
    trailingOf: (context, v) => v['pausedAt'] != null
        ? Text(v['pauseFreeze'] == true ? 'معلّق' : 'موقوف')
        : StatusPill.status(str(v, 'status') ?? 'WAITING'),
    figureLabel: 'سعر البيع',
    figureOf: (v) => formatCurrency(numOf(profileOf(v), 'sellingPrice')),
    sectionsOf: (context, v) => [
      DetailSection(
        title: 'بيانات الدخول',
        rows: [
          InfoRow('رقم الكرت / اسم المستخدم', str(v, 'code'), copyable: true),
          InfoRow('كلمة المرور', str(v, 'password') ?? 'غير محفوظة', copyable: v['password'] != null),
          InfoRow('مدة الصلاحية', validityText(profileOf(v))),
        ],
      ),
      DetailSection(
        title: 'الاستخدام',
        rows: [
          InfoRow('أول تسجيل دخول', formatDateTimeOrNull(dateOf(v, 'firstLoginAt'))),
          InfoRow('منتهي', formatDateTimeOrNull(dateOf(v, 'expiresAt'))),
          InfoRow('آخر مستخدم', str(v, 'lastUsedBy')),
        ],
      ),
      DetailSection(
        title: 'بيانات الإصدار',
        rows: [
          InfoRow('الدفعة', str(v, 'batchCode'), copyable: true),
          InfoRow('الراوتر', str(mapOf(v, 'router'), 'name')),
          InfoRow('الوكيل', str(mapOf(v, 'agent'), 'name')),
          InfoRow('تاريخ الإنشاء', formatDateTimeOrNull(dateOf(v, 'createdAt'))),
        ],
      ),
    ],
    fields: (_) => [
      FieldSpec('profileId', 'الباقة', type: FieldType.select, required: true, loadOptions: Lookups.hotspotProfiles),
      // The form retains this value when a request times out and the operator retries.
      FieldSpec('batchCode', 'رقم الدفعة', readOnly: true,
        initial: 'APP-${DateTime.now().microsecondsSinceEpoch}-${math.Random.secure().nextInt(1 << 30)}',
        helper: 'عند انقطاع الاتصال أعد الإرسال من هذا النموذج حتى لا يتكرر الإصدار.'),
      const FieldSpec('quantity', 'عدد الكروت', type: FieldType.integer, required: true, initial: 10, min: 1, max: 25000),
      FieldSpec('routerId', 'نطاق استخدام الكروت', type: FieldType.select, required: true,
        loadOptions: () => Lookups.radiusRouters(includeAll: true),
        helper: 'يبقى الكرت في حضرموت. اختر الشبكة التي يُسمح بالدخول منها.'),
      const FieldSpec.note('للتخصيص بعد الإصدار، حدّد الكروت واختر تعديل الوكيل لمراجعة صافي الخصم قبل الطباعة.'),
      const FieldSpec.section('تنسيق رمز الكرت'),
      const FieldSpec('prefix', 'البادئة (حروف إنجليزية وأرقام)', helper: 'يُسمح بالحروف الإنجليزية والأرقام والرموز (- _ .) مثل HS-'),
      const FieldSpec('codeLength', 'طول الرمز', type: FieldType.integer, initial: 6, min: 4, max: 16),
      const FieldSpec(
        'codeType',
        'نوع الأحرف والأرقام',
        type: FieldType.select,
        initial: 'alpha-upper',
        options: [
          ('alpha-upper', 'حروف إنجليزية كبيرة (ABCD)'),
          ('alpha-lower', 'حروف إنجليزية صغيرة (abcd)'),
          ('alpha-mixed', 'حروف إنجليزية مختلطة (AbCd)'),
          ('alpha-camel', 'حروف متناوبة (aBcD)'),
          ('numeric', 'أرقام إنجليزية فقط (1234)'),
          ('clear', 'رموز واضحة للطباعة (AC46)'),
          ('alphanumeric-upper', 'حروف كبيرة وأرقام (AB12)'),
          ('alphanumeric-lower', 'حروف صغيرة وأرقام (ab12)'),
          ('alphanumeric-mixed', 'حروف مختلطة وأرقام (Ab12)'),
        ],
      ),
      const FieldSpec(
        'voucherType',
        'نمط الدخول وكلمة المرور',
        type: FieldType.select,
        initial: 'same',
        options: [
          ('username-only', 'اسم المستخدم فقط'),
          ('same', 'اسم المستخدم وكلمة المرور متطابقان'),
          ('different', 'اسم المستخدم وكلمة المرور مختلفان'),
        ],
      ),
      const FieldSpec.note('ربط الكرت بأول جهاز غير مدعوم في خدمة الإصدار الحالية.'),
    ],
    createLabel: 'إنشاء كروت',
    create: (v) async {
      if (v['lockMac'] == true) throw ApiException('ربط الكرت بأول جهاز غير مدعوم في خدمة الإصدار الحالية.');
      final router = v['routerId'];
      if (router is! String || router.trim().isEmpty) throw ApiException('حدّد نطاق استخدام الكروت.');
      final total = v['quantity'];
      if (total is! int || total < 1 || total > 25000) throw ApiException('راجع عدد الكروت.');
      // The first replay returns the last committed count, even after a lost response.
      var issued = 0;
      while (issued < total) {
        final part = issued ~/ 2000 + 1;
        final quantity = math.min(2000, total - issued);
        final data = await _api.postLong('/api/hotspot/voucher/issue/part', data: {
          ...v, 'routerId': router == '*' ? '' : router, 'allRadius': router == '*',
          'part': part, 'quantity': quantity, 'totalQuantity': total,
        });
        final next = data is Map ? data['issued'] : null;
        if (data is! Map || data['batchCode'] != v['batchCode'] || data['part'] != part ||
            data['count'] != quantity || data['totalQuantity'] != total || next is! int ||
            next < issued + quantity || next > total || (next < total && next % 2000 != 0) ||
            data['remaining'] != total - next) {
          throw ApiException('تعذّر تأكيد العدد. أعد الإرسال من نفس النموذج.');
        }
        issued = next;
      }
    },
    canEdit: (_) => false,
    delete: CrudRoutes.deleteById('/api/hotspot/voucher'),
    deleteMessage: (v) => 'سيتم حذف الكرت ${v['code']} من النظام وRADIUS.',
    itemActions: [
      control('pause', 'تعليق وتجميد المدة', Icons.pause_circle_outline),
      control('stop', 'إيقاف دون تجميد', Icons.stop_circle_outlined),
      control('resume', 'إعادة التفعيل', Icons.play_circle_outline),
      control('retry', 'إعادة محاولة الفصل', Icons.refresh),
      CrudAction('مشاركة', Icons.share_rounded, (ctx, v) async {
        final p = profileOf(v);
        await Share.share(
          'كرت إنترنت ${str(p, 'name') ?? ''}\nرقم الكرت: ${v['code']}${v['password'] != null ? '\nكلمة المرور: ${v['password']}' : ''}\nمدة الصلاحية: ${validityText(p)}',
        );
        return false;
      }, visible: (v) => v['pausedAt'] == null),
      CrudAction('طباعة', Icons.print_rounded, (ctx, v) async {
        await showVoucherPrintSheet(ctx, [v]);
        return false;
      }, visible: (v) => v['pausedAt'] == null),
      CrudAction('إرسال عبر واتساب', Icons.chat_rounded, (ctx, v) => _sendWa(ctx, [v]), visible: (v) => v['pausedAt'] == null, anyPermission: const ['whatsapp.send']),
      CrudAction(
        'حذف الدفعة كاملة',
        Icons.delete_sweep_rounded,
        (ctx, v) async {
          final ok = await confirmAction(
            ctx,
            title: 'حذف الدفعة ${v['batchCode']}?',
            message: 'سيتوقف حذف الدفعة بالكامل إذا تضمنت كروتًا مستخدمة أو مرتبطة بطلبات أو مبيعات.',
            confirmLabel: 'حذف الدفعة',
            destructive: true,
          );
          if (!ok || !ctx.mounted) return false;
          return runAction(ctx, () => _api.delete('/api/hotspot/voucher', query: {'batchCode': v['batchCode']}), success: 'تم حذف الدفعة.');
        },
        kind: ActionKind.danger,
        anyPermission: const ['vouchers.delete'],
        visible: (v) => v['batchCode'] != null,
      ),
    ],
    bulkActions: [
      CrudAction('طباعة', Icons.print_rounded, (ctx, s) async {
        await showVoucherPrintSheet(ctx, sel(s));
        return false;
      }),
      CrudAction('إرسال عبر واتساب', Icons.chat_rounded, (ctx, s) => _sendWa(ctx, sel(s)), anyPermission: const ['whatsapp.send']),
      CrudAction(
        'تعديل الباقة / الراوتر / الوكيل',
        Icons.edit_rounded,
        (ctx, s) => openForm(
          ctx,
          title: 'تعديل ${sel(s).length} كرت',
          fields: [
            const FieldSpec.note('اترك الحقول التي لا تريد تعديلها فارغة.'),
            FieldSpec('profileId', 'الباقة', type: FieldType.select, loadOptions: Lookups.hotspotProfiles),
            FieldSpec('routerId', 'الراوتر', type: FieldType.select, loadOptions: Lookups.radiusRouters),
            const FieldSpec('clearRouter', 'إلغاء تخصيص الراوتر', type: FieldType.toggle),
            FieldSpec('agentId', 'الوكيل', type: FieldType.select, loadOptions: Lookups.agents),
            const FieldSpec('clearAgent', 'إلغاء تخصيص الوكيل', type: FieldType.toggle),
          ],
          success: 'تم تحديث الكروت.',
          onSubmit: (v) async {
            const path = '/api/hotspot/voucher';
            final body = {
              'ids': [for (final x in sel(s)) x['id']],
              for (final e in v.entries) if (!isBlank(e.value) && e.value != false) e.key: e.value,
            };
            final preview = await _api.patch(path, data: {...body, 'preview': true});
            if (preview is! Map || preview['snapshot'] is! String || !ctx.mounted) {
              throw ApiException('تعذّرت معاينة النقل.');
            }
            final confirmed = await confirmAction(ctx, title: 'مراجعة التعديل',
              message: (preview['charge'] == null ? '' : "سيخصم صافي التخصيص من رصيد الوكيل بمبلغ ${preview['charge']} ر.ي وتستحق العمولة فورًا. ") +
                  "عدد الكروت ${preview['count']} · تغيير الباقة ${preview['moving']} · السعر ${preview['price'] ?? 'دون تغيير'}",
              confirmLabel: 'تأكيد');
            if (!confirmed) throw ApiException('لم يتم التعديل.');
            await _api.patch(path, data: {...body, 'snapshot': preview['snapshot']});
          },
        ),
        anyPermission: const ['hotspot.manage'],
      ),
      CrudAction('حذف', Icons.delete_outline_rounded, (ctx, s) async {
        final ok = await confirmAction(
          ctx,
          title: 'حذف ${sel(s).length} كرت؟',
          message: 'سيتم حذف الكروت المحددة من النظام وفق سياسة RADIUS.',
          confirmLabel: 'حذف',
          destructive: true,
        );
        if (!ok || !ctx.mounted) return false;
        return runAction(
          ctx,
          () => _api.postLong(
            '/api/hotspot/voucher/delete-multiple',
            data: {
              'voucherIds': [for (final x in sel(s)) x['id']],
            },
          ),
          success: 'تم حذف الكروت.',
        );
      }, kind: ActionKind.danger, anyPermission: const ['vouchers.delete']),
    ],
    toolbar: [
      CrudAction('باقات Hotspot', Icons.wifi_rounded, (ctx, _) async {
        await CrudListScreen.open(ctx, hotspotProfilesConfig());
        return true;
      }, anyPermission: const ['hotspot.view']),
      CrudAction('قوالب الطباعة', Icons.print_rounded, (ctx, _) async {
        await CrudListScreen.open(ctx, voucherTemplatesConfig());
        return false;
      }),
      CrudAction('طلبات الكروت الإلكترونية', Icons.shopping_bag_rounded, (ctx, _) async {
        await CrudListScreen.open(ctx, evoucherOrdersConfig());
        return false;
      }, anyPermission: const ['invoices.view']),
      CrudAction('استيراد الكروت', Icons.upload_file_rounded, (ctx, _) async {
        var imported = 0;
        final ok = await openForm(
          ctx,
          title: 'استيراد الكروت',
          submitLabel: 'معاينة الكروت',
          fields: [
            const FieldSpec.note('اختر باقة واحدة للكروت الجديدة والمستخدمة. تحصل كل إضافة على رصيد كامل عند أول دخول.'),
            FieldSpec('profileId', 'الباقة', type: FieldType.select, required: true, loadOptions: Lookups.hotspotProfiles),
            FieldSpec('routerId', 'راوتر RADIUS', type: FieldType.select, required: true, loadOptions: Lookups.radiusRouters),
            const FieldSpec('voucherType', 'عند غياب كلمة المرور', type: FieldType.select, required: true, initial: 'same',
              options: [('same', 'كلمة المرور هي رقم الكرت'), ('username_only', 'الدخول بالرقم فقط')]),
            const FieldSpec('batchCode', 'رمز الدفعة (اختياري)', hint: 'تلقائي'),
            const FieldSpec('source', 'المصدر', type: FieldType.select, initial: 'file', required: true,
              options: [('file', 'ملف Excel أو PDF نصي أو CSV'), ('paste', 'لصق الكروت')]),
            FieldSpec('text', 'رقم في كل سطر أو عمودان من Excel', type: FieldType.multiline, required: true,
              preserveWhitespace: true, visibleIf: (v) => v['source'] == 'paste'),
            const FieldSpec.note('حتى 2000 كرت و4 ميغابايت. استخدم XLSX واحفظ الأرقام كنص لحماية الأصفار الأولى.'),
          ],
          onSubmit: (v) async {
            PlatformFile? selected;
            if (v['source'] == 'file') {
              try {
                final picked = await FilePicker.platform.pickFiles(
                  type: FileType.custom, allowedExtensions: ['xlsx', 'pdf', 'csv', 'tsv', 'txt'],
                );
                selected = picked?.files.single;
              } catch (_) {
                throw ApiException('تعذّر فتح الملف. يمكنك لصق الأرقام مباشرة.');
              }
              if (selected == null || selected.path == null) throw ApiException('لم يتم اختيار ملف.');
              if (selected.size > 4 * 1024 * 1024) throw ApiException('الحد الأقصى 4 ميغابايت.');
            }
            if (!ctx.mounted) return;
            final file = selected;
            Future<dynamic> send(String action, {String? batch, String? snapshot}) async {
              if (file == null) {
                return _api.post('/api/hotspot/voucher/import', data: {
                  'action': action, 'text': v['text'], 'voucherType': v['voucherType'],
                  'profileId': v['profileId'], 'routerId': v['routerId'],
                  'batchCode': batch ?? v['batchCode'] ?? '',
                  if (snapshot != null) 'snapshot': snapshot,
                });
              }
              return _api.upload('/api/hotspot/voucher/import', file.path!, filename: file.name, fields: {
                'action': action, 'profileId': v['profileId'], 'routerId': v['routerId'], 'voucherType': v['voucherType'],
                'batchCode': batch ?? v['batchCode'] ?? '',
                if (snapshot != null) 'snapshot': snapshot,
              });
            }

            final review = await send('preview');
            if (!ctx.mounted) return;
            if (review is! Map || review['count'] is! int || review['batchCode'] is! String || review['snapshot'] is! String) {
              throw ApiException('تعذّرت معاينة الدفعة. تحقق من إصدار الخادم.');
            }
            final count = review['count'] as int;
            if (count == 0) throw ApiException('لا توجد أرقام جديدة. راجع الكروت المسجّلة.');
            final confirm = await confirmAction(
              ctx,
              title: 'استيراد $count كرت؟',
              message: 'الباقة ${review['profile']} · ${review['router']}\n'
                  'المكرر ${review['repeated']} · المحجوز ${review['occupied']}\n'
                  'كلمة مرور مستقلة ${review['passwords']} · رقم فقط ${review['usernameOnly']}\n'
                  'يبدأ كل كرت جديد برصيد الباقة كاملًا دون نقل الاستهلاك السابق. ستبقى الكروت الموجودة دون تغيير.',
              confirmLabel: 'استيراد',
            );
            if (!confirm || !ctx.mounted) return;
            final saved = await send('commit', batch: review['batchCode'] as String, snapshot: review['snapshot'] as String);
            if (saved is! Map || saved['saved'] != true || saved['count'] != count || saved['batchCode'] != review['batchCode']) {
              throw ApiException('تعذّر تأكيد الحفظ. راجع قائمة الكروت.');
            }
            imported = count;
          },
        );
        if (ok && imported > 0 && ctx.mounted) showToast(ctx, 'تم استيراد $imported كرت.');
        return ok && imported > 0;
      }, anyPermission: const ['vouchers.generate']),
      CrudAction('نموذج استيراد Excel', Icons.grid_on_rounded, (ctx, _) async {
        await downloadAndShare(ctx, '/api/hotspot/voucher/import', 'Hadramout-vouchers.xlsx');
        return false;
      }),
      CrudAction('نموذج استيراد CSV', Icons.grid_on_rounded, (ctx, _) async {
        await downloadAndShare(ctx, '/api/hotspot/voucher/bulk', 'template-voucher.csv', query: {'type': 'template'});
        return false;
      }),
      CrudAction('تصدير Excel', Icons.ios_share_rounded, (ctx, _) async {
        await downloadAndShare(
          ctx,
          '/api/hotspot/voucher/export',
          'voucher-${DateTime.now().toIso8601String().substring(0, 10)}.xlsx',
          query: {'format': 'excel'},
        );
        return false;
      }),
      CommonActions.confirmPost(
        'إعادة مزامنة الكروت مع RADIUS',
        Icons.sync_rounded,
        (_) => '/api/hotspot/voucher/resync',
        anyPermission: const ['hotspot.manage'],
        confirm: 'تُعاد مزامنة الكروت المؤهلة مع جداول RADIUS المركزية فقط، دون نسخها إلى حسابات الراوتر المحلية.',
        long: true,
      ),
      CommonActions.confirmPost('تحديث الحالة', Icons.update_rounded, (_) => '/api/hotspot/voucher/sync-status', long: true, anyPermission: const ['hotspot.manage', 'vouchers.generate']),
      CrudAction('معاينة حذف المنتهية', Icons.auto_delete_rounded, (ctx, action) async {
        const path = '/api/hotspot/voucher/delete-expired/scoped';
        final filters = filtersOf(action);
        if (filters['status'] != null && filters['status'] != 'EXPIRED') {
          showToast(ctx, 'اختر حالة المنتهية أو الكل لمعاينة الحذف.');
          return false;
        }
        filters['status'] = 'EXPIRED';
        final preview = await _api.post(path, data: {'action': 'preview', 'filters': filters});
        if (!ctx.mounted) return false;
        if (preview is! Map || preview['count'] is! int || preview['snapshot'] is! String || preview['protectedCount'] is! int) {
          throw ApiException('تعذرت معاينة الكروت المنتهية. حدّث القائمة.');
        }
        final count = preview['count'] as int;
        final retained = preview['protectedCount'] as int;
        if (count == 0) {
          showToast(ctx, 'لا توجد كروت منتهية مؤهلة للحذف. عدد الكروت المحفوظة لسجلاتها $retained.');
          return false;
        }
        final ok = await confirmAction(
          ctx,
          title: 'حذف $count كرت منتهٍ؟',
          message: 'يشمل الحذف كل الشبكات المصرح بها وجميع الصفحات المطابقة ${filters['search'] == null ? 'دون بحث' : 'للبحث ${filters['search']}'}${filters['createdOn'] == null ? '' : ' بتاريخ إنشاء ${filters['createdOn']} بتوقيت عدن'}. سيُحتفظ بـ $retained كرت مرتبط بالاستخدام أو السجلات المالية.',
          confirmLabel: 'حذف نهائي',
          destructive: true,
        );
        if (!ok || !ctx.mounted) return false;
        return runAction(
          ctx,
          () => _api.postLong(path, data: {'action': 'delete', 'filters': filters, 'snapshot': preview['snapshot']}),
          success: 'تم حذف $count كرت منتهٍ.',
        );
      }, kind: ActionKind.danger, anyPermission: const ['vouchers.delete']),
    ],
  );
}

Future<bool> _sendWa(BuildContext ctx, List<Json> vouchers) {
  return openForm(
    ctx,
    title: 'إرسال ${vouchers.length} كرت',
    submitLabel: 'إرسال',
    fields: const [FieldSpec('phone', 'رقم واتساب المستلم', type: FieldType.phone, required: true, hint: '+967 7XX XXX XXX')],
    success: 'تم إرسال الكروت عبر واتساب.',
    onSubmit: (v) => _api.post(
      '/api/hotspot/voucher/send-whatsapp',
      data: {
        'phone': v['phone'],
        'vouchers': [
          for (final x in vouchers)
            {
              'code': x['code'],
              'profileName': mapOf(x, 'profile')?['name'],
              'price': numOf(mapOf(x, 'profile'), 'sellingPrice'),
              'validity': validityText(mapOf(x, 'profile')),
            },
        ],
      },
    ),
  );
}

/// Pesanan e-voucher online — mirrors /admin/hotspot/evoucher.
CrudConfig evoucherOrdersConfig() => CrudConfig(
  title: 'طلبات الكروت الإلكترونية',
  noun: 'الطلب',
  icon: Icons.shopping_bag_rounded,
  tone: Tone.violet,
  fetch: (_) => _api.get('/api/admin/evoucher/orders'),
  listKey: 'orders',
  filters: const [('all', 'الكل'), ('PENDING', 'قيد الانتظار'), ('PAID', 'مدفوع'), ('CANCELLED', 'إلغاء'), ('EXPIRED', 'منتهي الصلاحية')],
  filterOf: (o) => str(o, 'status'),
  initialFilter: 'all',
  titleOf: (o) => str(o, 'customerName') ?? str(o, 'orderNumber') ?? '-',
  subtitleOf: (o) => [str(o, 'orderNumber'), str(mapOf(o, 'profile'), 'name')].whereType<String>().join(' · '),
  metaOf: (o) => [str(o, 'customerPhone'), formatDateTimeOrNull(dateOf(o, 'createdAt'))].whereType<String>().join(' · '),
  toneOf: (o) => statusTone(str(o, 'status') ?? ''),
  trailingOf: (context, o) => AmountTrailing(amount: formatCurrency(numOf(o, 'totalAmount')), pill: StatusPill.status(str(o, 'status') ?? '')),
  sectionsOf: (context, o) => [
    DetailSection(
      rows: [
        InfoRow('رقم الطلب', str(o, 'orderNumber'), copyable: true),
        InfoRow('المشترك', str(o, 'customerName')),
        InfoRow('الهاتف', str(o, 'customerPhone'), copyable: true),
        InfoRow('البريد الإلكتروني', str(o, 'customerEmail')),
        InfoRow('الباقة', str(mapOf(o, 'profile'), 'name')),
        InfoRow('العدد', str(o, 'quantity')),
        InfoRow('الإجمالي', formatCurrency(numOf(o, 'totalAmount'))),
        InfoRow('طريقة الدفع', str(o, 'paymentMethod') ?? str(o, 'paymentGateway')),
        InfoRow('مدفوع', formatDateTimeOrNull(dateOf(o, 'paidAt'))),
        InfoRow('الكرت', (o['vouchers'] as List?)?.whereType<Map>().map((v) => v['code']).join(', '), copyable: true),
      ],
    ),
  ],
  itemActions: [
    CommonActions.confirmPost(
      'إعادة إرسال كرت',
      Icons.send_rounded,
      (o) => '/api/admin/evoucher/orders/${o['id']}/resend',
      confirm: 'سيُعاد إرسال الكرت إلى المشترك.',
      visible: (o) => o['status'] == 'PAID',
    ),
    CommonActions.confirmPost(
      'إلغاء الطلب',
      Icons.cancel_rounded,
      (o) => '/api/admin/evoucher/orders/${o['id']}/cancel',
      confirm: 'سيتم إلغاء الطلب.',
      kind: ActionKind.danger,
      visible: (o) => o['status'] == 'PENDING',
    ),
  ],
  bulkActions: [
    CrudAction('حذف', Icons.delete_outline_rounded, (ctx, s) async {
      final items = (s['items'] as List).cast<Json>();
      if (items.isEmpty || items.length > 500 || items.any((o) => o['canDelete'] != true)) {
        showToast(ctx, 'حدّد حتى 500 طلب ملغى أو منتهٍ بلا محاولة دفع أو كروت وضمن صلاحياتك.');
        return false;
      }
      final ids = [for (final o in items) o['id']];
      final ok = await confirmAction(
        ctx,
        title: 'حذف ${ids.length} طلب؟',
        message: 'سيُحذف سجل الطلبات المحددة نهائيًا.',
        confirmLabel: 'حذف',
        destructive: true,
      );
      if (!ok || !ctx.mounted) return false;
      return runAction(ctx, () => _api.post('/api/admin/evoucher/orders/bulk-delete', data: {'orderIds': ids}), success: 'تم حذف الطلبات.');
    }, kind: ActionKind.danger),
  ],
);
