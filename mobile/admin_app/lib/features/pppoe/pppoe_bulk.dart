import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_client.dart';
import '../../core/crud/lookups.dart';
import '../../core/files.dart';
import '../../core/formatters.dart';
import '../../core/forms/field_spec.dart';
import '../../core/forms/form_screen.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/guides/guides.dart';
import '../auth/auth_provider.dart';
import 'pppoe_user_form.dart' show confirmCustomerDeletion;

final _api = ApiClient.instance;

const _statusOptions = [('active', 'نشط'), ('isolated', 'معزول'), ('blocked', 'حظر'), ('stop', 'Stop')];

Future<bool> bulkChangeStatus(BuildContext context, List<String> ids) => openForm(
  context,
  title: 'تعديل الحالة (${ids.length})',
  submitLabel: 'تعديل',
  fields: const [
    FieldSpec('status', 'الحالة الجديدة', type: FieldType.select, required: true, options: _statusOptions),
    FieldSpec.note('يُحفظ التغيير أولًا ثم يُطلب فصل الجلسات المؤهلة. راجع الجلسات عند غياب التأكيد.'),
  ],
  onSubmit: (v) async {
    final result = await _api.put('/api/pppoe/users/bulk-status', data: {'userIds': ids, 'status': v['status']});
    if (result is! Map || result['success'] != true || result['updated'] != ids.length || result['status'] != v['status']) {
      throw ApiException('تعذّر تأكيد التعديل. حدّث القائمة قبل إعادة المحاولة.');
    }
    final coa = result['coa'];
    final confirmed = coa is Map ? coa['disconnected'] : null;
    final detail = confirmed is int && confirmed > 0 && confirmed <= ids.length
        ? 'وصل تأكيد فصل لمشتركين بعدد $confirmed. راجع الجلسات المتبقية.'
        : 'لم يصل تأكيد فصل. راجع الجلسات.';
    if (context.mounted) showToast(context, 'تغيّرت حالة ${ids.length} مشترك. $detail');
  },
);

/// Router, billing day and auto-isolation for many customers at once; only
/// fields the admin actually set are sent.
Future<bool> bulkEdit(BuildContext context, List<String> ids) => openForm(
  context,
  title: 'تعديل جماعي (${ids.length})',
  fields: [
    const FieldSpec.note('اترك الحقول التي لا تريد تعديلها فارغة.'),
    FieldSpec('routerId', 'Router', type: FieldType.select, loadOptions: () async => [('__none__', '— فصل عن الراوتر —'), ...await Lookups.routers()]),
    const FieldSpec('billingDay', 'يوم الفاتورة (1–28)', type: FieldType.integer, min: 1, max: 28),
    const FieldSpec('autoIsolationEnabled', 'العزل التلقائي', type: FieldType.select, options: [('true', 'نشط'), ('false', 'غير نشط')]),
  ],
  success: 'تم تعديل بيانات ${ids.length} مشترك.',
  onSubmit: (v) {
    final data = <String, dynamic>{'userIds': ids};
    if (!isBlank(v['routerId'])) data['routerId'] = v['routerId'] == '__none__' ? null : v['routerId'];
    if (!isBlank(v['billingDay'])) data['billingDay'] = v['billingDay'];
    if (!isBlank(v['autoIsolationEnabled'])) data['autoIsolationEnabled'] = v['autoIsolationEnabled'] == 'true';
    if (data.length == 1) throw ApiException('أدخل حقلًا واحدًا على الأقل لتعديله.');
    return _api.put('/api/pppoe/users/bulk-update', data: data);
  },
);

Future<bool> bulkDelete(BuildContext context, List<String> ids) async {
  if (ids.isEmpty || ids.length > 500 || ids.toSet().length != ids.length) {
    showToast(context, 'اختر من مشترك واحد إلى 500 مشترك دون تكرار.');
    return false;
  }
  final password = await confirmCustomerDeletion(
    context,
    'عدد المشتركين المحددين ${ids.length}. سيُحذف نهائيًا فقط من توقفت خدمتهم، مع حسابات RADIUS والجلسات والسجلات.',
  );
  if (password == null || !context.mounted) return false;
  // The batch route rechecks stopped status, even for a selection of one.
  return runAction(context, () async {
    final res = await _api.delete('/api/pppoe/users', data: {'userIds': ids, 'confirmPassword': password});
    final deleted = res is Map ? res['deleted'] : null;
    final failed = res is Map ? res['failed'] : null;
    if (res is! Map || res['success'] != true || deleted is! int || failed is! int || deleted < 0 || failed < 0 || deleted + failed != ids.length) {
      throw ApiException('تعذّر تأكيد نتيجة الحذف. حدّث القائمة قبل المتابعة.');
    }
    if (context.mounted) showToast(context, 'حُذف $deleted من أصل ${ids.length}. لم يُحذف $failed.');
  });
}

/// Toolbar tools of the web customer list (sync, migrate, audit, import,
/// export).
class PppoeTools {
  static Future<bool> syncAllToRadius(BuildContext context) => openForm(
    context,
    title: 'مزامنة جماعية مع RADIUS',
    submitLabel: 'متزامن',
    fields: [
      const FieldSpec.note('إعادة كتابة حسابات وباقات المشتركين في جداول RADIUS دون تغيير وضع الراوتر.'),
      FieldSpec('routerId', 'Router', type: FieldType.select, loadOptions: Lookups.routers, helper: 'اتركه فارغًا لجميع الراوترات.'),
    ],
    onSubmit: (v) async {
      final res = await _api.postLong('/api/pppoe/users/bulk-sync-radius', data: {if (!isBlank(v['routerId'])) 'routerId': v['routerId']});
      if (context.mounted) showToast(context, (res is Map ? res['message']?.toString() : null) ?? 'اكتملت المزامنة.');
    },
  );

  static Future<bool> migrateRouterToRadius(BuildContext context) => openForm(
    context,
    title: 'ترحيل الراوتر إلى RADIUS',
    submitLabel: 'ترحيل',
    fields: [
      const FieldSpec.note(
        'ستتم مزامنة الحسابات المؤهلة وإعادة مصادقة الجلسات المؤكدة. لن تتغير حسابات MikroTik المحلية. تحقّق من إعداد الراوتر لمصادقة RADIUS قبل المتابعة.',
      ),
      FieldSpec('routerId', 'Router', type: FieldType.select, required: true, loadOptions: Lookups.routers),
    ],
    onSubmit: (v) async {
      final res = await _api.postLong('/api/pppoe/users/bulk-migrate-radius', data: v);
      if (context.mounted) showToast(context, (res is Map ? res['message']?.toString() : null) ?? 'اكتمل الترحيل.');
    },
  );

  static Future<void> exportUsers(BuildContext context) async {
    final filter = await showModalBottomSheet<String>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const ListTile(
              title: Text('تصدير المشتركين (CSV)', style: TextStyle(fontWeight: FontWeight.w700)),
            ),
            for (final (v, l) in const [('all', 'جميع المشتركين'), ('unpaid', 'غير مدفوعة'), ('paid', 'مدفوع'), ('isolated', 'معزول')])
              ListTile(leading: const Icon(Icons.description_rounded), title: Text(l), onTap: () => Navigator.pop(ctx, v)),
          ],
        ),
      ),
    );
    if (filter == null || !context.mounted) return;
    final stamp = DateTime.now().toIso8601String().substring(0, 10);
    await downloadAndShare(
      context,
      '/api/pppoe/users/bulk',
      'المشتركون-$filter-$stamp.csv',
      query: {'type': 'export', if (filter != 'all') 'paymentStatus': filter},
    );
  }

  static Future<void> downloadTemplate(BuildContext context) =>
      downloadAndShare(context, '/api/pppoe/users/bulk', 'قالب-استيراد-المشتركين.xlsx', query: {'type': 'template', 'format': 'xlsx'});

  static Future<bool> importFile(BuildContext context) async {
    final res = await pickAndUpload(context, '/api/pppoe/users/bulk', extensions: ['csv', 'xlsx', 'xls']);
    if (res == null || !context.mounted) return false;
    final results = res is Map ? mapOf(res.cast<String, dynamic>(), 'results') : null;
    final errors =
        (results?['errors'] as List?)?.whereType<Map>().map((e) => 'الصف ${e['line']} (${e['username']}): ${e['error']}').toList() ?? const <String>[];
    await showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('نتيجة الاستيراد'),
        content: SingleChildScrollView(
          child: Text(
            ['${results?['success'] ?? 0} جديد، ${results?['updated'] ?? 0} محدث، ${results?['failed'] ?? 0} فشل.', ...errors.take(30)].join('\n'),
          ),
        ),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('إغلاق'))],
      ),
    );
    return true;
  }

  /// Two steps like the web dialog: pick a router, preview its PPP secrets,
  /// choose which new ones to import and under which package.
  static Future<bool> importFromMikrotik(BuildContext context) async {
    Map<String, dynamic>? preview;
    String? routerId;
    final picked = await openForm(
      context,
      title: 'استيراد من MikroTik',
      submitLabel: 'عرض الحسابات',
      fields: [
        const FieldSpec.note('قراءة حسابات PPP في الراوتر، ثم اختيار الحسابات المراد استيرادها كمشتركين.'),
        FieldSpec('routerId', 'Router', type: FieldType.select, required: true, loadOptions: Lookups.routers),
      ],
      onSubmit: (v) async {
        routerId = v['routerId'] as String?;
        final res = await _api.get('/api/pppoe/users/sync-mikrotik', query: {'routerId': routerId});
        preview = res is Map ? mapOf(res.cast<String, dynamic>(), 'data') : null;
      },
    );
    if (!picked || preview == null || !context.mounted) return false;
    final secrets = ((preview!['secrets'] as List?) ?? const [])
        .whereType<Map>()
        .map((e) => e.cast<String, dynamic>())
        .where((s) => s['isNew'] == true)
        .toList();
    if (secrets.isEmpty) {
      showToast(context, 'جميع السجلات (${preview!['total'] ?? 0}) موجودة بالفعل في النظام.');
      return false;
    }
    return openForm(
      context,
      title: 'اختر الحسابات (${secrets.length} جديد)',
      submitLabel: 'استيراد',
      fields: [
        FieldSpec(
          'selectedUsernames',
          'الحسابات المراد استيرادها',
          type: FieldType.multiSelect,
          required: true,
          options: [
            for (final s in secrets) (s['username'].toString(), '${s['username']} · ${s['profile'] ?? '-'}${s['disabled'] == true ? ' (غير نشط)' : ''}'),
          ],
        ),
        FieldSpec('profileId', 'الباقة', type: FieldType.select, required: true, loadOptions: Lookups.pppoeProfiles),
      ],
      initial: {
        'selectedUsernames': [for (final s in secrets) s['username'].toString()],
      },
      success: 'تم استيراد الحساب كمشترك بنجاح.',
      onSubmit: (v) => _api.postLong('/api/pppoe/users/sync-mikrotik', data: {...v, 'routerId': routerId}),
    );
  }

  static Future<void> syncAudit(BuildContext context) async {
    String? routerId;
    Map<String, dynamic>? result;
    final ok = await openForm(
      context,
      title: 'Audit متزامن MikroTik',
      submitLabel: 'مقارنة',
      fields: [
        const FieldSpec.note('مقارنة بيانات المشتركين مع PPP Secret في الراوتر: المفقود، كلمة المرور، الباقة، والحالة المختلفة.'),
        FieldSpec('routerId', 'Router', type: FieldType.select, required: true, loadOptions: Lookups.routers),
      ],
      onSubmit: (v) async {
        routerId = v['routerId'] as String?;
        final res = await _api.get('/api/pppoe/users/sync-audit', query: {'routerId': routerId});
        result = res is Map ? res.cast<String, dynamic>() : null;
      },
    );
    if (!ok || result == null || !context.mounted) return;
    await Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => _AuditResultScreen(routerId: routerId!, result: result!),
      ),
    );
  }
}

class _AuditResultScreen extends StatefulWidget {
  const _AuditResultScreen({required this.routerId, required this.result});
  final String routerId;
  final Map<String, dynamic> result;

  @override
  State<_AuditResultScreen> createState() => _AuditResultScreenState();
}

class _AuditResultScreenState extends State<_AuditResultScreen> {
  late final List<Map<String, dynamic>> _diffs = ((widget.result['differences'] as List?) ?? const [])
      .whereType<Map>()
      .map((e) => e.cast<String, dynamic>())
      .toList();
  final Set<int> _selected = {};
  bool _fixing = false;

  static const _labels = {
    'missing_in_mikrotik': ('غير موجود في MikroTik', 'إنشاء حساب PPP', 'create_secret'),
    'missing_in_db': ('غير موجود في النظام', 'حذف حساب PPP', 'delete_secret'),
    'password_mismatch': ('كلمة المرور مختلفة', 'تطابق كلمة المرور', 'update_password'),
    'profile_mismatch': ('الباقة مختلفة', 'تطابق الباقة', 'update_profile'),
    'status_mismatch': ('الحالة مختلفة', 'تطابق الحالة', 'update_status'),
  };

  Future<void> _fix() async {
    final fixes = [
      for (final i in _selected) {'username': _diffs[i]['username'], 'action': _labels[_diffs[i]['type']]?.$3 ?? 'full_sync'},
    ];
    final ok = await confirmAction(
      context,
      title: 'إصلاح ${fixes.length} من الاختلافات؟',
      message: 'ستُطبّق التغييرات على MikroTik وفق بيانات النظام.',
      confirmLabel: 'إصلاح',
    );
    if (!ok || !mounted) return;
    setState(() => _fixing = true);
    String? msg;
    final done = await runAction(context, () async {
      final res = await _api.postLong('/api/pppoe/users/sync-audit', data: {'routerId': widget.routerId, 'fixes': fixes});
      msg = res is Map ? res['message']?.toString() : null;
    });
    if (!mounted) return;
    setState(() => _fixing = false);
    if (done) {
      showToast(context, msg ?? 'تم تطبيق التصحيح.');
      Navigator.pop(context);
    }
  }

  @override
  Widget build(BuildContext context) {
    final canEdit = context.watch<AuthProvider>().user?.can('customers.edit') == true;
    return Scaffold(
      appBar: AppBar(
        title: Text('نتائج المراجعة (${_diffs.length})'),
        actions: [
          const GuideAction(),
          if (canEdit && _diffs.isNotEmpty)
            TextButton(
              onPressed: () => setState(() => _selected.length == _diffs.length ? _selected.clear() : _selected.addAll(List.generate(_diffs.length, (i) => i))),
              child: Text(_selected.length == _diffs.length ? 'إلغاء التحديد' : 'تحديد الكل'),
            ),
        ],
      ),
      bottomNavigationBar: !canEdit || _selected.isEmpty ? null : _FixBar(count: _selected.length, busy: _fixing, onFix: _fix),
      body: _diffs.isEmpty
          ? Center(
              child: Text('بيانات النظام وMikroTik متطابقة بالفعل.', style: TextStyle(color: context.colors.onSurfaceVariant)),
            )
          : ListView.separated(
              padding: EdgeInsets.fromLTRB(Gap.page, Gap.sm, Gap.page, listBottomPadding(context)),
              itemCount: _diffs.length,
              separatorBuilder: (_, __) => const SizedBox(height: Gap.sm),
              itemBuilder: (context, i) {
                final d = _diffs[i];
                final label = _labels[d['type']];
                return EntityTile(
                  icon: Icons.compare_arrows_rounded,
                  tone: d['type'] == 'missing_in_db' ? Tone.danger : Tone.warning,
                  title: str(d, 'username') ?? '-',
                  subtitle: label?.$1 ?? str(d, 'type'),
                  meta: d['type'] == 'password_mismatch' ? null : str(d, 'message'),
                  trailing: !canEdit ? null : Checkbox(value: _selected.contains(i), onChanged: (on) => setState(() => on == true ? _selected.add(i) : _selected.remove(i))),
                  onTap: !canEdit ? null : () => setState(() => _selected.contains(i) ? _selected.remove(i) : _selected.add(i)),
                );
              },
            ),
    );
  }
}

class _FixBar extends StatelessWidget {
  const _FixBar({required this.count, required this.busy, required this.onFix});
  final int count;
  final bool busy;
  final VoidCallback onFix;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.all(Gap.md),
        child: FilledButton.icon(
          onPressed: busy ? null : onFix,
          icon: busy ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.build_rounded),
          label: Text('إصلاح العناصر المحددة وعددها $count'),
        ),
      ),
    );
  }
}
