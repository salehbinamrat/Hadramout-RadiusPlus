import 'package:flutter/material.dart';

import '../../core/api/api_client.dart';
import '../../core/crud/crud_list_screen.dart';
import '../../core/crud/lookups.dart';
import '../../core/formatters.dart';
import '../../core/forms/field_spec.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';

final _api = ApiClient.instance;

Widget _activePill(Json i, {String key = 'isActive'}) =>
    i[key] == false ? const StatusPill(label: 'غير نشط', tone: Tone.neutral) : const StatusPill(label: 'نشط', tone: Tone.success);

const _validityUnits = [('HOURS', 'ساعات'), ('DAYS', 'أيام'), ('MONTHS', 'أشهر')];

/// Paket PPPoE — mirrors /admin/pppoe/profiles.
CrudConfig pppoeProfilesConfig() {
  String speed(Json p) => '${p['downloadSpeed'] ?? '-'}/${p['uploadSpeed'] ?? '-'} Mbps';
  bool isBurst(Object? rl) => rl is String && rl.trim().split(RegExp(r'\s+')).length >= 3;

  Json payload(Json v, Json? item) {
    final dl = v['downloadSpeed'] ?? 0;
    final ul = v['uploadSpeed'] ?? 0;
    final name = (v['name'] as String?) ?? '';
    return {
      ...v,
      'groupName': (v['groupName'] as String?)?.isNotEmpty == true ? v['groupName'] : name,
      'rateLimit': (v['rateLimit'] as String?)?.isNotEmpty == true ? v['rateLimit'] : '${dl}M/${ul}M',
      'ppnRate': v['ppnActive'] == true ? (v['ppnRate'] ?? 11) : null,
    };
  }

  return CrudConfig(
    title: 'باقات PPPoE',
    noun: 'الباقة',
    icon: Icons.speed_rounded,
    fetch: (_) => _api.get('/api/pppoe/profiles'),
    listKey: 'profiles',
    titleOf: (p) => str(p, 'name') ?? '-',
    subtitleOf: (p) =>
        '${speed(p)} · ${p['validityValue'] ?? 1} ${_validityUnits.firstWhere((u) => u.$1 == p['validityUnit'], orElse: () => ('', '')).$2.toLowerCase()}',
    metaOf: (p) => [
      if (p['syncedToRadius'] == true) 'متزامن مع RADIUS' else 'غير متزامن مع RADIUS',
      if (p['_count'] is Map) '${(p['_count'] as Map)['users'] ?? 0} مشترك',
    ].join(' · '),
    trailingOf: (context, p) => AmountTrailing(amount: formatCurrency(numOf(p, 'price')), pill: p['isActive'] == false ? _activePill(p) : null),
    sectionsOf: (context, p) => [
      DetailSection(
        title: 'السعر',
        rows: [
          InfoRow('سعر البيع', formatCurrency(numOf(p, 'price'))),
          InfoRow('HPP', p['hpp'] == null ? null : formatCurrency(numOf(p, 'hpp'))),
          InfoRow('PPN', p['ppnActive'] == true ? '${p['ppnRate'] ?? 11}%' : 'لا'),
        ],
      ),
      DetailSection(
        title: 'الخدمة',
        rows: [
          InfoRow('السرعة', speed(p)),
          InfoRow('Rate limit', str(p, 'rateLimit'), copyable: true),
          InfoRow('مدة الصلاحية', '${p['validityValue']} ${_validityUnits.firstWhere((u) => u.$1 == p['validityUnit'], orElse: () => ('', '-')).$2}'),
          InfoRow('مجموعة RADIUS', str(p, 'groupName'), copyable: true),
          InfoRow('ملف MikroTik', str(p, 'mikrotikProfileName')),
          InfoRow('نطاق IP في RADIUS', str(p, 'radiusPoolName')),
          InfoRow('IP Pool MikroTik', str(p, 'ipPoolName')),
          InfoRow('حدود نطاق العناوين', str(p, 'ipPoolRange')),
          InfoRow('Local address', str(p, 'localAddress')),
          InfoRow('جهاز واحد', p['sharedUser'] == true ? 'نعم' : 'لا'),
          InfoRow('الحالة', p['isActive'] == false ? 'غير نشط' : 'نشط'),
          InfoRow('الوصف', str(p, 'description')),
        ],
      ),
    ],
    fields: (item) => [
      const FieldSpec('name', 'اسم الباقة', required: true, hint: 'مثال: باقة 20 ميجا'),
      const FieldSpec('description', 'الوصف'),
      const FieldSpec.section('السعر'),
      const FieldSpec('price', 'سعر البيع', type: FieldType.integer, required: true, min: 0),
      const FieldSpec('hpp', 'سعر التكلفة (ر.ي)', type: FieldType.integer, min: 0),
      const FieldSpec('ppnActive', 'تفعيل الضريبة (PPN)', type: FieldType.toggle),
      FieldSpec('ppnRate', 'نسبة الضريبة (%)', type: FieldType.integer, initial: 11, visibleIf: (v) => v['ppnActive'] == true),
      const FieldSpec.section('السرعة ومدة الصلاحية'),
      const FieldSpec('downloadSpeed', 'Download (Mbps)', type: FieldType.integer, required: true, initial: 10, min: 0),
      const FieldSpec('uploadSpeed', 'Upload (Mbps)', type: FieldType.integer, required: true, initial: 10, min: 0),
      const FieldSpec(
        'rateLimit',
        'Rate limit MikroTik (burst)',
        hint: '10M/10M 20M/20M 8M/8M 8',
        helper: 'اتركه فارغًا لاستخدام السرعة أعلاه. املأه فقط عند استخدام Burst أو الأولوية.',
      ),
      const FieldSpec('validityValue', 'مدة الصلاحية', type: FieldType.integer, required: true, initial: 1, min: 1),
      const FieldSpec('validityUnit', 'وحدة مدة الصلاحية', type: FieldType.select, options: _validityUnits, initial: 'MONTHS', required: true),
      const FieldSpec.section('RADIUS'),
      const FieldSpec('groupName', 'مجموعة RADIUS', helper: 'اتركه فارغًا لاستخدام اسم الباقة.'),
      FieldSpec('radiusPoolName', 'نطاق IP في RADIUS', type: FieldType.select, loadOptions: Lookups.ipPools, helper: 'اتركه فارغًا: يُحدد تلقائيًا من فئة السرعة.'),
      const FieldSpec('sharedUser', 'جهاز واحد لكل حساب', type: FieldType.toggle, initial: true),
      const FieldSpec('isActive', 'الباقة نشطة', type: FieldType.toggle, initial: true),
    ],
    initialOf: (p) => {...p, 'rateLimit': isBurst(p['rateLimit']) ? p['rateLimit'] : null},
    create: (v) => _api.post('/api/pppoe/profiles', data: payload(v, null)),
    update: (item, v) => _api.put('/api/pppoe/profiles', data: {'id': item['id'], ...payload(v, item)}),
    delete: CrudRoutes.deleteWithQueryId('/api/pppoe/profiles'),
    deleteMessage: (p) => 'سيتم حذف الباقة "${p['name']}". لا يمكن حذف الباقة المستخدمة حاليًا من قِبل المشتركين.',
    itemActions: [
      CommonActions.confirmPost('مزامنة مع RADIUS', Icons.sync_rounded, (_) => '/api/pppoe/profiles/sync-radius', body: (p) => {'id': p['id']}),
      CommonActions.form(
        'تمت المزامنة مع MikroTik',
        Icons.router_rounded,
        fields: (p) => [
          const FieldSpec.note('إنشاء/تحديث ملف PPP ونطاق IP على الراوتر المحدد.'),
          FieldSpec('routerIds', 'Router', type: FieldType.multiSelect, required: true, loadOptions: Lookups.routers),
          const FieldSpec('ipPoolName', 'اسم نطاق IP في MikroTik'),
          const FieldSpec('localAddress', 'Local address', hint: '10.10.10.1'),
          const FieldSpec('poolRanges', 'حدود نطاق العناوين', hint: '10.10.10.2-10.10.10.254'),
        ],
        initial: (p) => {
          'routerIds': [if (p['lastRouterId'] != null) p['lastRouterId']],
          'ipPoolName': p['ipPoolName'],
          'localAddress': p['localAddress'],
          'poolRanges': p['ipPoolRange'],
        },
        submitLabel: 'متزامن',
        submit: (p, v) => _api.postLong('/api/pppoe/profiles/sync-mikrotik', data: {'id': p['id'], ...v}),
        success: 'تمت مزامنة الباقة مع MikroTik.',
      ),
    ],
    toolbar: [
      CommonActions.confirmPost(
        'مزامنة الكل مع RADIUS',
        Icons.sync_rounded,
        (_) => '/api/pppoe/profiles/sync-radius',
        confirm: 'ستُعاد كتابة جميع الباقات في جدول RADIUS (radgroupreply).',
        long: true,
      ),
    ],
  );
}

// The server scopes the list and subscriber counts. Area definitions are
// shared, so even branch accounts that edit subscribers only get to browse.
const pppoeAreasViewPermission = 'customers.view';

CrudConfig pppoeAreasConfig() => CrudConfig(
  title: 'المناطق',
  noun: 'المنطقة',
  icon: Icons.map_rounded,
  tone: Tone.accent,
  writePermission: 'global',
  fetch: (_) => _api.get('/api/pppoe/areas'),
  listKey: 'areas',
  titleOf: (a) => str(a, 'name') ?? '-',
  subtitleOf: (a) => str(a, 'description'),
  metaOf: (a) => a['_count'] is Map ? '${(a['_count'] as Map)['users'] ?? 0} مشترك' : null,
  statusOf: (a) => _activePill(a),
  fields: (_) => const [
    FieldSpec('name', 'اسم المنطقة', required: true),
    FieldSpec('description', 'الوصف', type: FieldType.multiline),
    FieldSpec('isActive', 'المنطقة نشطة', type: FieldType.toggle, initial: true),
  ],
  create: CrudRoutes.postTo('/api/pppoe/areas'),
  update: CrudRoutes.putWithBodyId('/api/pppoe/areas'),
  delete: CrudRoutes.deleteWithQueryId('/api/pppoe/areas'),
  deleteMessage: (a) => 'سيتم حذف المنطقة "${a['name']}". لا يمكن حذف منطقة لا يزال بها مشتركون.',
);

/// فنّي التركيب (pemasang) — mirrors /admin/pppoe/installers. There is no
/// delete: an installer is deactivated so its customers keep the history.
CrudConfig installersConfig() => CrudConfig(
  title: 'فنّي التركيب',
  noun: 'فنّي التركيب',
  icon: Icons.engineering_rounded,
  tone: Tone.accent,
  fetch: (_) => _api.get('/api/pppoe/installers'),
  listKey: 'installers',
  titleOf: (i) => str(i, 'name') ?? '-',
  subtitleOf: (i) => '${i['customerCount'] ?? 0} مشترك',
  statusOf: (i) => _activePill(i),
  filters: const [('', 'الكل'), ('active', 'نشط'), ('inactive', 'غير نشط')],
  filterOf: (i) => i['isActive'] == false ? 'inactive' : 'active',
  fields: (item) => [
    const FieldSpec('name', 'اسم فني التركيب', required: true),
    if (item != null) const FieldSpec('isActive', 'نشط', type: FieldType.toggle, initial: true, helper: 'فني التركيب غير النشط لا يظهر كخيار جديد، بينما يبقى محفوظًا للمشتركين السابقين.'),
  ],
  create: CrudRoutes.postTo('/api/pppoe/installers'),
  update: (i, v) => _api.patch('/api/pppoe/installers/${i['id']}', data: {'name': v['name'], if (v['isActive'] != null) 'isActive': v['isActive']}),
  toolbar: [
    CrudAction('استيراد من بيانات التركيبات الجديدة', Icons.auto_fix_high_rounded, (ctx, _) async {
      final ok = await confirmAction(
        ctx,
        title: 'الاستيراد من بيانات التركيبات الجديدة؟',
        message: 'سيُعيَّن الفني المسجِّل كفني تركيب للمشتركين الجدد الذين ليس لديهم فني تركيب، دون تعديل البقية.',
        confirmLabel: 'المحتوى',
      );
      if (!ok || !ctx.mounted) return false;
      final done = await runAction(ctx, () => _api.post('/api/pppoe/installers/import-technicians'), success: 'تم استيراد فنيي التركيب من بيانات التركيبات الجديدة.');
      return done;
    }),
  ],
);

/// Add-on layanan — mirrors /admin/pppoe/addons.
CrudConfig addonTypesConfig() => CrudConfig(
  title: 'الخدمات الإضافية',
  noun: 'Add-on',
  icon: Icons.extension_rounded,
  tone: Tone.violet,
  fetch: (_) => _api.get('/api/addon-types'),
  listKey: 'addons',
  titleOf: (a) => str(a, 'name') ?? '-',
  subtitleOf: (a) => a['isRecurring'] == true ? 'شهري' : 'دفعة واحدة',
  metaOf: (a) => str(a, 'description'),
  trailingOf: (context, a) => AmountTrailing(amount: formatCurrency(numOf(a, 'price')), pill: _activePill(a)),
  fields: (_) => const [
    FieldSpec('name', 'اسم الإضافة', required: true, hint: 'مثال: IP عام ثابت'),
    FieldSpec('description', 'الوصف'),
    FieldSpec('price', 'السعر', type: FieldType.integer, required: true, min: 0),
    FieldSpec('isRecurring', 'تُفوتر شهريًا', type: FieldType.toggle, initial: true, helper: 'إيقاف = تُفوتر مرة واحدة فقط.'),
    FieldSpec('isActive', 'نشط', type: FieldType.toggle, initial: true),
  ],
  create: CrudRoutes.postTo('/api/addon-types'),
  update: CrudRoutes.putById('/api/addon-types'),
  delete: CrudRoutes.deleteById('/api/addon-types'),
);

/// IP Pool RADIUS — mirrors /admin/ippool (pools).
CrudConfig ipPoolsConfig() => CrudConfig(
  title: 'نطاق IP في RADIUS',
  noun: 'IP Pool',
  icon: Icons.lan_rounded,
  tone: Tone.accent,
  fetch: (_) => _api.get('/api/admin/ippool'),
  listKey: 'data',
  titleOf: (p) => str(p, 'pool_name') ?? '-',
  subtitleOf: (p) => '${p['start_ip'] ?? '-'} – ${p['end_ip'] ?? '-'}',
  metaOf: (p) => '${p['total_ips'] ?? 0} عنوان IP',
  sectionsOf: (context, p) => [
    DetailSection(
      rows: [
        InfoRow('اسم النطاق (Pool)', str(p, 'pool_name'), copyable: true),
        InfoRow('أول عنوان IP', str(p, 'start_ip')),
        InfoRow('آخر عنوان IP', str(p, 'end_ip')),
        InfoRow('عدد عناوين IP', str(p, 'total_ips')),
      ],
    ),
  ],
  header: (context, items) => Card(
    child: ListTile(
      leading: const Icon(Icons.account_tree_rounded),
      title: const Text('ربط نطاق العناوين بالمجموعة', style: TextStyle(fontWeight: FontWeight.w700)),
      subtitle: const Text('تحديد أي مجموعة RADIUS تستخدم أي نطاق IP'),
      trailing: const Icon(Icons.chevron_right_rounded),
      onTap: () => CrudListScreen.open(context, ipPoolMappingsConfig()),
    ),
  ),
  fields: (_) => const [
    FieldSpec('pool_name', 'اسم النطاق (Pool)', required: true, hint: 'مثال pool-20mbps'),
    FieldSpec(
      'network',
      'الشبكة (أول ثلاثة أجزاء)',
      required: true,
      hint: '10.20.30',
      helper: 'بدون الخانة الأخيرة. تُنشأ العناوين من البداية حتى النهاية.',
    ),
    FieldSpec('start', 'المقطع الأول', type: FieldType.integer, required: true, initial: 2, min: 1, max: 254),
    FieldSpec('end', 'المقطع الأخير', type: FieldType.integer, required: true, initial: 254, min: 1, max: 254),
  ],
  create: CrudRoutes.postTo('/api/admin/ippool'),
  delete: (p) => _api.delete('/api/admin/ippool', query: {'poolName': p['pool_name']}),
  deleteMessage: (p) => 'سيتم حذف جميع العناوين (${p['total_ips'] ?? ''}) في النطاق "${p['pool_name']}".',
  itemActions: [
    CommonActions.form(
      'توسيع نطاق العناوين',
      Icons.add_box_rounded,
      fields: (p) => const [
        FieldSpec.note('إضافة نطاق عناوين IP إلى المجموعة، ويمكن أن يكون من شبكة أخرى.'),
        FieldSpec('network', 'الشبكة (أول ثلاثة أجزاء)', required: true, hint: '10.20.31'),
        FieldSpec('start', 'المقطع الأول', type: FieldType.integer, required: true, initial: 2, min: 1, max: 254),
        FieldSpec('end', 'المقطع الأخير', type: FieldType.integer, required: true, initial: 254, min: 1, max: 254),
      ],
      submitLabel: 'إضافة',
      submit: (p, v) => _api.put('/api/admin/ippool/expand', data: {'pool_name': p['pool_name'], ...v}),
      success: 'تم توسيع نطاق العناوين.',
    ),
  ],
);

CrudConfig ipPoolMappingsConfig() => CrudConfig(
  title: 'Mapping IP Pool',
  noun: 'Mapping',
  icon: Icons.account_tree_rounded,
  tone: Tone.accent,
  fetch: (_) => _api.get('/api/admin/ippool/mappings/list'),
  listKey: 'data',
  titleOf: (m) => str(m, 'groupname') ?? '-',
  subtitleOf: (m) => 'Pool: ${m['pool_name'] ?? '-'}',
  fields: (_) => [
    const FieldSpec('groupname', 'مجموعة RADIUS', required: true, helper: 'مطابق لمجموعة RADIUS في الباقة.'),
    FieldSpec('pool_name', 'IP Pool', type: FieldType.select, required: true, loadOptions: Lookups.ipPools),
  ],
  create: CrudRoutes.postTo('/api/admin/ippool/mappings'),
  delete: CrudRoutes.deleteById('/api/admin/ippool/mappings'),
);
