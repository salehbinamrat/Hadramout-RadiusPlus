import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/api/api_client.dart';
import '../../core/crud/crud_list_screen.dart';
import '../../core/crud/lookups.dart';
import '../../core/formatters.dart';
import '../../core/forms/field_spec.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/entity_tile.dart';

final _api = ApiClient.instance;

const staffRoles = <(String, String)>[
  ('SUPER_ADMIN', 'Super Admin'),
  ('FINANCE', 'Finance'),
  ('CUSTOMER_SERVICE', 'Customer Service'),
  ('TECHNICIAN', 'فني'),
  ('MARKETING', 'Marketing'),
  ('VIEWER', 'Viewer'),
  ('COLLECTOR', 'محصّل'),
];
String roleLabel(String? r) => staffRoles.firstWhere((x) => x.$1 == r, orElse: () => (r ?? '', r ?? '-')).$2;

/// Roles given in الموظفون والفريق. Technicians are created in Teknisi Lapangan
/// (the account work orders belong to) and collectors in Kolektor, as on
/// the web; a technician admin account made earlier keeps its role.
const officeRoles = <(String, String)>[
  ('SUPER_ADMIN', 'Super Admin'),
  ('FINANCE', 'Finance'),
  ('CUSTOMER_SERVICE', 'Customer Service'),
  ('MARKETING', 'Marketing'),
  ('VIEWER', 'Viewer'),
];

Widget _activePill(Json i) =>
    i['isActive'] == false ? const StatusPill(label: 'غير نشط', tone: Tone.neutral) : const StatusPill(label: 'نشط', tone: Tone.success);

Future<FieldOptions> _permissionOptions() async {
  final res = await _api.get('/api/permissions');
  final grouped = res is Map ? res['permissions'] : null;
  if (grouped is! Map) return const [];
  return [
    for (final entry in grouped.entries)
      for (final p in (entry.value as List).whereType<Map>()) (p['key'].toString(), '${entry.key} · ${p['name'] ?? p['key']}'),
  ];
}

/// The web fills a new account's permissions from its role template; do
/// the same when the admin leaves the list empty.
Future<List<String>> _roleTemplate(String role) async {
  final res = await _api.get('/api/permissions/role-templates');
  final t = res is Map ? res['templates'] : null;
  return t is Map ? ((t[role] as List?) ?? const []).map((e) => e.toString()).toList() : const [];
}

/// الموظفون والفريق — mirrors /admin/management.
CrudConfig staffConfig() => CrudConfig(
  title: 'الموظفون والفريق',
  noun: 'حساب موظف',
  icon: Icons.badge_rounded,
  fetch: (_) => _api.get('/api/admin/users'),
  // Collectors are managed in Kolektor.
  parse: (res) => extractList(res, listKey: 'users').where((u) => u['role'] != 'COLLECTOR').toList(),
  header: (context, _) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Padding(
        padding: const EdgeInsets.only(bottom: Gap.sm),
        child: Text(
          'لموظفي المكتب. يُنشأ الفنيون من قائمة الفنيين الميدانيين، والمحصّلون من قائمة المحصّلين.',
          style: TextStyle(fontSize: 12.5, height: 1.4, color: context.colors.onSurfaceVariant),
        ),
      ),
      const LoginLinks(
        title: 'روابط تسجيل الدخول لكل بوابة',
        links: [
          ('الإدارة وموظفو المكتب', '/admin/login'),
          ('الفني', '/technician/login'),
          ('المحصّل', '/collector/login'),
          ('وكيل الكروت', '/agent'),
          ('المشترك', '/customer/login'),
        ],
      ),
    ],
  ),
  titleOf: (u) => str(u, 'name') ?? str(u, 'username') ?? '-',
  subtitleOf: (u) => '@${u['username']} · ${roleLabel(str(u, 'role'))}',
  metaOf: (u) =>
      [str(u, 'email'), str(u, 'phone'), if (u['lastLogin'] != null) 'Login ${formatDateTimeOrNull(dateOf(u, 'lastLogin'))}'].whereType<String>().join(' · '),
  toneOf: (u) => u['isActive'] == false ? Tone.neutral : (u['role'] == 'SUPER_ADMIN' ? Tone.accent : Tone.primary),
  statusOf: _activePill,
  filters: const [('all', 'الكل'), ...officeRoles],
  filterOf: (u) => str(u, 'role'),
  initialFilter: 'all',
  sectionsOf: (context, u) {
    final perms = (u['permissions'] as List?)?.map((e) => e.toString()).toList() ?? const [];
    final grouped = <String, List<String>>{};
    for (final p in perms) {
      final parts = p.split('.');
      grouped.putIfAbsent(parts.first, () => []).add(parts.length > 1 ? parts.sublist(1).join('.') : '');
    }
    return [
      DetailSection(
        title: 'الحساب',
        rows: [
          InfoRow('اسم المستخدم', str(u, 'username'), copyable: true),
          InfoRow('الدور', roleLabel(str(u, 'role'))),
          InfoRow('Email', str(u, 'email'), copyable: true),
          InfoRow('الهاتف', str(u, 'phone'), copyable: true),
          InfoRow('Area', str(mapOf(u, 'area'), 'name')),
          InfoRow('آخر تسجيل دخول', formatDateTimeOrNull(dateOf(u, 'lastLogin'))),
          InfoRow('الحالة', u['isActive'] == false ? 'غير نشط' : 'نشط'),
        ],
      ),
      DetailSection(
        title: 'الصلاحيات (${perms.length})',
        rows: [for (final e in grouped.entries) InfoRow(e.key, e.value.join(', ')), if (perms.isEmpty) const InfoRow('الصلاحيات', 'الافتراضية للدور')],
      ),
    ];
  },
  fields: (u) => [
    FieldSpec('username', 'اسم المستخدم', required: true, readOnly: u != null, helper: u != null ? 'لا يمكن تغيير اسم المستخدم.' : null),
    const FieldSpec('name', 'الاسم'),
    const FieldSpec('email', 'Email', type: FieldType.email),
    const FieldSpec('phone', 'الهاتف', type: FieldType.phone, hint: '+967 7XX XXX XXX'),
    FieldSpec(
      'password',
      u == null ? 'كلمة المرور' : 'كلمة مرور جديدة',
      type: FieldType.password,
      required: u == null,
      omitWhenEmpty: u != null,
      helper: u != null ? 'اتركه فارغًا إذا لم ترغب بالتغيير.' : null,
    ),
    FieldSpec(
      'role',
      'الدور',
      type: FieldType.select,
      required: true,
      initial: 'CUSTOMER_SERVICE',
      options: u?['role'] == 'TECHNICIAN' ? const [...officeRoles, ('TECHNICIAN', 'فني (حساب قديم)')] : officeRoles,
    ),
    if (u != null) const FieldSpec('isActive', 'الحساب نشط', type: FieldType.toggle, initial: true),
    FieldSpec(
      'permissions',
      'الصلاحيات',
      type: FieldType.multiSelect,
      loadOptions: _permissionOptions,
      helper: 'اتركه فارغًا لاستخدام الصلاحيات الافتراضية للدور.',
    ),
  ],
  initialOf: (u) => {...u, 'areaId': mapOf(u, 'area')?['id'] ?? u['areaId'], 'password': null},
  create: (v) async {
    final perms = (v['permissions'] as List?) ?? const [];
    await _api.post('/api/admin/users', data: {...v, 'permissions': perms.isEmpty ? await _roleTemplate(v['role'] as String) : perms});
  },
  update: (u, v) async {
    final perms = (v['permissions'] as List?) ?? const [];
    await _api.put('/api/admin/users/${u['id']}', data: {...v, 'permissions': perms.isEmpty ? await _roleTemplate(v['role'] as String) : perms});
  },
  delete: CrudRoutes.deleteById('/api/admin/users'),
  deleteMessage: (u) => 'سيتم حذف الحساب @${u['username']} ولن يتمكن من تسجيل الدخول مجددًا.',
);

/// Kolektor — mirrors /admin/collectors (admin accounts with role COLLECTOR).
CrudConfig collectorsConfig() => CrudConfig(
  title: 'المحصّل',
  noun: 'المحصّل',
  icon: Icons.badge_rounded,
  tone: Tone.warning,
  fetch: (_) => _api.get('/api/admin/users'),
  parse: (res) => extractList(res, listKey: 'users').where((u) => u['role'] == 'COLLECTOR').toList(),
  header: (context, _) => const LoginLinks(title: 'روابط تسجيل دخول المحصّل', links: [('المحصّل', '/collector/login')]),
  titleOf: (u) => str(u, 'name') ?? str(u, 'username') ?? '-',
  subtitleOf: (u) {
    final routers = (u['collectorRouterIds'] as List?)?.length ?? 0;
    return [
      str(u, 'username'),
      mapOf(u, 'area')?['name'],
      if (routers > 0) '$routers router',
    ].whereType<String>().join(' · ');
  },
  metaOf: (u) => str(u, 'phone'),
  statusOf: _activePill,
  fields: (u) => [
    FieldSpec('username', 'اسم المستخدم', required: true, readOnly: u != null),
    const FieldSpec('name', 'الاسم', required: true),
    const FieldSpec('phone', 'الهاتف', type: FieldType.phone, hint: '+967 7XX XXX XXX'),
    const FieldSpec('email', 'Email', type: FieldType.email),
    // Area, routers, or both; the server refuses a collector with neither.
    const FieldSpec('areaId', 'منطقة التحصيل', type: FieldType.select, loadOptions: Lookups.areas, helper: 'اتركه فارغًا لجميع المناطق في الراوتر المحدد.'),
    const FieldSpec(
      'collectorRouterIds',
      'Router / NAS',
      type: FieldType.multiSelect,
      loadOptions: Lookups.routers,
      helper: 'اتركه فارغًا لجميع الراوترات في تلك المنطقة.',
    ),
    FieldSpec('password', u == null ? 'كلمة المرور' : 'كلمة مرور جديدة', type: FieldType.password, required: u == null, omitWhenEmpty: true),
    if (u != null) const FieldSpec('isActive', 'نشط', type: FieldType.toggle, initial: true),
  ],
  initialOf: (u) => {...u, 'areaId': mapOf(u, 'area')?['id'] ?? u['areaId'], 'password': null},
  create: (v) => _api.post('/api/admin/users', data: {...v, 'role': 'COLLECTOR'}),
  update: (u, v) => _api.put('/api/admin/users/${u['id']}', data: {...v, 'username': u['username'], 'role': 'COLLECTOR'}),
  delete: CrudRoutes.deleteById('/api/admin/users'),
);

/// Teknisi lapangan — mirrors /admin/technicians.
CrudConfig techniciansConfig() => CrudConfig(
  title: 'الفنيون الميدانيون',
  noun: 'الفني',
  icon: Icons.engineering_rounded,
  tone: Tone.accent,
  fetch: (_) => _api.get('/api/admin/technicians'),
  listKey: 'technicians',
  header: (context, _) => const LoginLinks(title: 'رابط تسجيل دخول الفنيين', links: [('الفني', '/technician/login')]),
  titleOf: (t) => str(t, 'name') ?? '-',
  subtitleOf: (t) => [
    if (t['username'] != null && t['hasPassword'] == true) str(t, 'username') else 'لا يمكنه الدخول: أدخل اسم المستخدم وكلمة المرور',
    str(t, 'phoneNumber'),
  ].whereType<String>().join(' · '),
  metaOf: (t) => [
    str(t, 'email'),
    if (t['lastLoginAt'] != null) 'Login ${formatDateTimeOrNull(dateOf(t, 'lastLoginAt'))}',
  ].whereType<String>().join(' · '),
  statusOf: _activePill,
  fields: (t) => [
    const FieldSpec('name', 'الاسم', required: true),
    FieldSpec(
      'phoneNumber',
      'رقم الهاتف',
      type: FieldType.phone,
      required: t == null,
      readOnly: t != null,
      helper: t != null ? 'لا يمكن تغيير رقم الهاتف.' : null,
    ),
    const FieldSpec('email', 'Email', type: FieldType.email),
    // Same sign-in as collectors. Technicians from before this have no
    // username or password; both are filled in once here.
    FieldSpec('username', 'اسم المستخدم', required: true, readOnly: t?['username'] != null),
    FieldSpec(
      'password',
      t?['hasPassword'] == true ? 'كلمة مرور جديدة' : 'كلمة المرور',
      type: FieldType.password,
      required: t?['hasPassword'] != true,
      omitWhenEmpty: true,
    ),
  ],
  initialOf: (t) => {...t, 'password': null},
  create: CrudRoutes.postTo('/api/admin/technicians'),
  update: (t, v) => _api.patch('/api/admin/technicians/${t['id']}', data: {
    'name': v['name'],
    'email': v['email'],
    if (t['username'] == null) 'username': v['username'],
    if ((v['password'] as String?)?.isNotEmpty ?? false) 'password': v['password'],
  }),
  delete: CrudRoutes.deleteById('/api/admin/technicians'),
  itemActions: [
    CrudAction(
      'تفعيل',
      Icons.play_circle_outline_rounded,
      (ctx, t) async {
        await _api.patch('/api/admin/technicians/${t['id']}', data: {'isActive': true});
        return true;
      },
      visible: (t) => t['isActive'] == false,
      kind: ActionKind.success,
    ),
    CrudAction(
      'تعطيل',
      Icons.pause_circle_outline_rounded,
      (ctx, t) async {
        await _api.patch('/api/admin/technicians/${t['id']}', data: {'isActive': false});
        return true;
      },
      visible: (t) => t['isActive'] != false,
      kind: ActionKind.warning,
    ),
  ],
);

/// Login addresses to hand to new staff, technicians or collectors, built
/// from the server this app is connected to (every install has its own
/// domain).
class LoginLinks extends StatelessWidget {
  const LoginLinks({super.key, required this.title, required this.links});
  final String title;
  final List<(String, String)> links;

  @override
  Widget build(BuildContext context) {
    final base = ApiClient.instance.baseUrl.replaceFirst(RegExp(r'/+$'), '');
    if (base.isEmpty) return const SizedBox.shrink();
    final colors = context.colors;
    return Card(
      margin: const EdgeInsets.only(bottom: Gap.sm),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 10, 4, 6),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title, style: Theme.of(context).textTheme.labelLarge),
            for (final (label, path) in links)
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const SizedBox(height: 6),
                        Text(label, style: TextStyle(fontSize: 11.5, color: colors.onSurfaceVariant)),
                        SelectableText('$base$path', style: const TextStyle(fontSize: 12.5, fontFamily: 'monospace')),
                      ],
                    ),
                  ),
                  IconButton(
                    tooltip: 'نسخ رابط دخول $label',
                    icon: const Icon(Icons.copy_rounded, size: 18),
                    onPressed: () {
                      Clipboard.setData(ClipboardData(text: '$base$path'));
                      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('تم نسخ رابط دخول $label')));
                    },
                  ),
                ],
              ),
          ],
        ),
      ),
    );
  }
}
