import 'package:flutter/material.dart';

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
import '../../core/widgets/result_screen.dart';

final _api = ApiClient.instance;
Json _map(dynamic res) => res is Map ? res.cast<String, dynamic>() : <String, dynamic>{};

const _statusOptions = [('active', 'نشط'), ('inactive', 'غير نشط'), ('maintenance', 'صيانة'), ('damaged', 'تالف')];
String? _coords(Json i) => i['latitude'] == null ? null : '${i['latitude']}, ${i['longitude']}';

bool _mikrotik(Json values) => values['type'] == 'mikrotik';

String routerStatusLabel(Json row) {
  if (row['isActive'] != true) return 'معطّل';
  if (!supportsRouterApi(row)) return 'متابعة غير مدعومة';
  final status = mapOf(row, '_status');
  if (status?['freshness'] == 'stale') return 'قراءة قديمة';
  return switch (status?['state']) {
    'ready' => 'متصل',
    'partial' => 'قراءة جزئية',
    'unreachable' => 'تعذّر الاتصال',
    'disabled' => 'معطّل',
    'unsupported' => 'متابعة غير مدعومة',
    _ => 'تعذّر تأكيد الحالة',
  };
}

Tone _routerTone(Json row) {
  if (!supportsRouterApi(row)) return Tone.neutral;
  final status = mapOf(row, '_status');
  if (status?['freshness'] == 'stale') return Tone.warning;
  return switch (status?['state']) {
    'ready' => Tone.success,
    'unreachable' => Tone.danger,
    _ => Tone.warning,
  };
}

/// Compare the submitted fields with the same source record used to populate
/// the form. A redacted credential has no initial value and is never echoed.
Json routerUpdate(Json source, Json values) {
  final before = {...source, 'nasIpAddress': source['nasname'],
    'vpnClientId': source['vpnClientId'] ?? mapOf(source, 'vpnClient')?['id']};
  final patch = <String, dynamic>{'id': source['id']};
  for (final key in ['name', 'description', 'type', 'authMode', 'ipAddress', 'nasIpAddress', 'vpnClientId',
    'username', 'password', 'secret', 'port', 'latitude', 'longitude', 'isActive']) {
    if (!values.containsKey(key)) continue;
    final value = values[key];
    if (['password', 'secret', 'nasIpAddress', 'username', 'port'].contains(key) && isBlank(value)) continue;
    final old = before[key];
    if ((isBlank(value) && isBlank(old)) || (value ?? '').toString() == (old ?? '').toString()) continue;
    if (['latitude', 'longitude', 'port'].contains(key) && !isBlank(old) && !isBlank(value) &&
        num.tryParse('$old') == num.tryParse('$value')) {
      continue;
    }
    patch[key] = value;
  }
  if (source['updatedAt'] != null) patch['expectedUpdatedAt'] = source['updatedAt'];
  return patch;
}

bool supportsRouterApi(Json row) =>
    row['type'] == 'mikrotik' && row['isActive'] == true && str(row, 'id') != null && str(row, 'ipAddress') != null;

/// Router / NAS — mirrors /admin/network/routers.
CrudConfig routersConfig() => CrudConfig(
  title: 'الراوترات وأجهزة الوصول',
  writePermission: 'routers.manage',
  createPermission: 'global',
  noun: 'الراوتر',
  icon: Icons.router_rounded,
  fetch: (_) async {
    final res = _map(await _api.get('/api/network/routers'));
    final routers = extractList(res, listKey: 'routers');
    final supported = routers.where(supportsRouterApi).toList();
    if (supported.isNotEmpty) {
      try {
        final st = _map(
          await _api.post(
            '/api/network/routers/status',
            data: {
              'routerIds': [for (final r in supported) r['id']],
            },
          ),
        );
        final map = mapOf(st, 'statusMap') ?? {};
        for (final r in routers) {
          r['_status'] = map['${r['id']}'];
        }
      } on ApiException catch (_) {}
    }
    return {'routers': routers};
  },
  listKey: 'routers',
  titleOf: (r) => str(r, 'name') ?? '-',
  subtitleOf: (r) => '${r['nasname'] ?? r['ipAddress'] ?? '-'} · ${(str(r, 'authMode') ?? 'radius').toUpperCase()}',
  metaOf: (r) => [
    str(mapOf(r, '_status'), 'identity'),
    if (mapOf(r, '_status')?['uptime'] != null) 'Up ${mapOf(r, '_status')!['uptime']}',
    str(mapOf(r, 'vpnClient'), 'name'),
    str(r, 'description'),
  ].whereType<String>().join(' · '),
  toneOf: _routerTone,
  statusOf: (r) => StatusPill(label: routerStatusLabel(r), tone: _routerTone(r)),
  sectionsOf: (context, r) => [
    DetailSection(
      title: 'الاتصال',
      rows: [
        InfoRow('النوع', str(r, 'type')),
        if (!supportsRouterApi(r)) InfoRow('المتابعة', 'تتطلب راوتر MikroTik نشطًا بعنوان اتصال مسجّل.'),
        InfoRow('Mode auth', (str(r, 'authMode') ?? 'radius').toUpperCase()),
        InfoRow('IP API', str(r, 'ipAddress'), copyable: true),
        InfoRow('NAS IP', str(r, 'nasname'), copyable: true),
        InfoRow('Port API', str(r, 'port')),
        InfoRow('Username API', str(r, 'username'), copyable: true),
        InfoRow('مفتاح RADIUS', r['hasSecret'] == true ? 'محفوظ' : 'غير متوفر'),
        InfoRow('مصدر القراءة', str(mapOf(r, '_status'), 'source')),
        InfoRow('آخر قراءة ناجحة', formatDateTimeOrNull(dateOf(mapOf(r, '_status'), 'lastSuccessfulAt'))),
        InfoRow('VPN client', str(mapOf(r, 'vpnClient'), 'name')),
        InfoRow('Identity', str(mapOf(r, '_status'), 'identity')),
        InfoRow('Uptime', str(mapOf(r, '_status'), 'uptime')),
        InfoRow('الموقع', _coords(r)),
        InfoRow('الوصف', str(r, 'description')),
      ],
    ),
  ],
  fields: (r) => [
    const FieldSpec('name', 'اسم الراوتر', required: true),
    const FieldSpec(
      'type',
      'النوع',
      type: FieldType.select,
      required: true,
      initial: 'mikrotik',
      options: [('mikrotik', 'MikroTik'), ('gateway', 'Gateway / VPS'), ('other', 'جهاز آخر')],
    ),
    const FieldSpec(
      'authMode',
      'طريقة المصادقة',
      visibleIf: _mikrotik,
      type: FieldType.select,
      required: true,
      initial: 'radius',
      options: [('radius', 'RADIUS — جميع المصادقات عبر FreeRADIUS'), ('local', 'محلي — PPP Secret في MikroTik')],
    ),
    FieldSpec(
      'vpnClientId',
      'عبر عميل VPN',
      type: FieldType.select,
      loadOptions: Lookups.vpnClients,
      helper: 'يُملأ IP واجهة API تلقائيًا من IP الـ VPN إذا تُرك فارغًا.',
    ),
    const FieldSpec('ipAddress', 'IP / host API', helper: 'اتركه فارغًا عند استخدام عميل VPN.'),
    const FieldSpec('nasIpAddress', 'عنوان NAS IP (مصدر حزم RADIUS)', helper: 'اتركه فارغًا ليكون مطابقًا لـ IP واجهة API.'),
    const FieldSpec('port', 'منفذ API', type: FieldType.integer, initial: 8728, visibleIf: _mikrotik, min: 1, max: 65535, required: true),
    FieldSpec('username', 'اسم مستخدم API', required: r == null || r['type'] != 'mikrotik', visibleIf: _mikrotik),
    FieldSpec('password', r == null ? 'كلمة مرور API' : 'كلمة مرور API جديدة', type: FieldType.password,
        required: r == null || (r['type'] != 'mikrotik' && r['hasPassword'] != true), omitWhenEmpty: true, visibleIf: _mikrotik),
    FieldSpec('secret', 'مفتاح RADIUS السري', type: FieldType.password, omitWhenEmpty: true,
        helper: r == null ? 'يولّد الخادم مفتاحًا عند تركه فارغًا.' : 'اتركه فارغًا للاحتفاظ بالمفتاح الحالي.'),
    const FieldSpec('latitude', 'الموقع', type: FieldType.location, pairKey: 'longitude'),
    const FieldSpec('description', 'الوصف'),
    if (r != null) const FieldSpec('isActive', 'نشط', type: FieldType.toggle, initial: true),
  ],
  initialOf: (r) => {...r, 'password': null, 'secret': null, 'nasIpAddress': r['nasname'], 'vpnClientId': r['vpnClientId'] ?? mapOf(r, 'vpnClient')?['id']},
  create: (v) async {
    if (isBlank(v['ipAddress']) && !isBlank(v['vpnClientId'])) {
      final clients = extractList(await _api.get('/api/network/vpn-client'), listKey: 'clients');
      v['ipAddress'] = clients.firstWhere((c) => c['id'] == v['vpnClientId'], orElse: () => {})['vpnIp'];
    }
    await _api.post('/api/network/routers', data: v);
  },
  update: (r, v) => _api.put('/api/network/routers', data: routerUpdate(r, v)),
  delete: CrudRoutes.deleteWithQueryId('/api/network/routers'),
  itemActions: [
    // Returning true closes the stale detail sheet and reloads the list,
    // including the single batched status read that updates the actual card.
    CrudAction('تحديث حالة الاتصال', Icons.network_check_rounded, (ctx, r) async => true, visible: supportsRouterApi),
    CrudAction('التحقق من البوابة', Icons.wifi_tethering_rounded, (ctx, r) async {
      final res = _map(await _api.post('/api/network/routers/test-gateway', data: {'ipAddress': r['ipAddress']}));
      if (ctx.mounted) showToast(ctx, str(res, 'message') ?? (res['success'] == true ? 'تم الاتصال بنجاح.' : 'تعذر الوصول.'));
      return false;
    }, anyPermission: const ['global'], visible: (r) => r['type'] == 'gateway' && r['isActive'] == true && str(r, 'ipAddress') != null),
    CommonActions.showResult(
      'سكربت RADIUS',
      Icons.code_rounded,
      (r) => '/api/network/routers/${r['id']}/setup-radius',
      visible: supportsRouterApi,
      intro: 'الصق في طرفية MikroTik (اختر إصدار RouterOS المناسب).',
      labels: const {'scriptRos7': 'RouterOS 7', 'scriptRos6': 'RouterOS 6', 'script': 'السكربت'},
    ),
    CommonActions.showResult(
      'سكربت العزل',
      Icons.block_rounded,
      (r) => '/api/network/routers/${r['id']}/setup-isolir',
      visible: supportsRouterApi,
      intro: 'سكربت الجدار الناري ونطاق العزل لهذا الراوتر.',
    ),
    CommonActions.showResult('كشف عنوان الإنترنت العام', Icons.public_rounded, (r) => '/api/network/routers/${r['id']}/detect-public-ip', visible: supportsRouterApi),
    CommonActions.showResult('واجهات الشبكة', Icons.settings_ethernet_rounded, (r) => '/api/network/routers/${r['id']}/interfaces', method: 'GET', visible: supportsRouterApi),
  ],
);

/// Server (VPS/billing) — /api/network/servers.
CrudConfig serversConfig() => CrudConfig(
  title: 'الخادم',
  noun: 'الخادم',
  icon: Icons.storage_rounded,
  fetch: (_) => _api.get('/api/network/servers'),
  listKey: 'servers',
  titleOf: (s) => str(s, 'name') ?? '-',
  subtitleOf: (s) => str(s, 'ipAddress'),
  metaOf: (s) => str(mapOf(s, 'router'), 'name'),
  statusOf: (s) {
    final status = str(s, 'status');
    final label = _statusOptions.where((option) => option.$1 == status).firstOrNull?.$2;
    return StatusPill(label: label ?? 'غير معروف',
      tone: status == 'active' ? Tone.success : status == 'damaged' ? Tone.danger : Tone.violet);
  },
  fields: (_) => [
    const FieldSpec('name', 'الاسم', required: true),
    const FieldSpec('ipAddress', 'IP address', required: true),
    FieldSpec('routerId', 'الراوتر', type: FieldType.select, loadOptions: Lookups.routers),
    const FieldSpec('latitude', 'الموقع', type: FieldType.location, pairKey: 'longitude'),
    const FieldSpec('status', 'الحالة', type: FieldType.select, initial: 'active', options: _statusOptions),
  ],
  create: CrudRoutes.postTo('/api/network/servers'),
  update: CrudRoutes.putWithBodyId('/api/network/servers'),
  delete: CrudRoutes.deleteWithQueryId('/api/network/servers'),
);

/// VPN server (MikroTik CHR) — /admin/network/vpn-server.
CrudConfig vpnServersConfig() {
  Json ssh(Json v) => {'host': v['sshHost'], 'port': v['sshPort'] ?? 22, 'username': v['sshUser'] ?? 'root', 'password': v['sshPassword']};
  const sshFields = [
    FieldSpec.section('اتصال SSH بالخادم'),
    FieldSpec('sshHost', 'Host', required: true),
    FieldSpec('sshPort', 'Port', type: FieldType.integer, initial: 22),
    FieldSpec('sshUser', 'Username', initial: 'root'),
    FieldSpec('sshPassword', 'كلمة المرور', type: FieldType.password, required: true),
  ];
  CrudAction control(String label, String path, List<FieldSpec> extra, Json Function(Json v) body) => CrudAction(label, Icons.terminal_rounded, (ctx, s) async {
    Json? out;
    final ok = await openForm(
      ctx,
      title: label,
      submitLabel: 'تشغيل',
      fields: [
        const FieldSpec(
          'action',
          'الإجراء',
          type: FieldType.select,
          required: true,
          initial: 'status',
          options: [('status', 'الحالة'), ('configure', 'الإعدادات'), ('start', 'تشغيل'), ('stop', 'إيقاف'), ('restart', 'إعادة تشغيل'), ('logs', 'السجلات')],
        ),
        ...sshFields,
        ...extra,
      ],
      initial: {'sshHost': s['host']},
      onSubmit: (v) async => out = _map(await _api.postLong(path, data: {'action': v['action'], ...ssh(v), ...body(v)})),
    );
    if (ok && out != null && ctx.mounted) await showResultScreen(ctx, title: label, data: out!);
    return false;
  });

  return CrudConfig(
    title: 'VPN Server',
    noun: 'VPN Server',
    icon: Icons.vpn_lock_rounded,
    tone: Tone.violet,
    fetch: (_) => _api.get('/api/network/vpn-server'),
    listKey: 'servers',
    titleOf: (s) => str(s, 'name') ?? '-',
    subtitleOf: (s) => '${s['host'] ?? '-'} · ${s['subnet'] ?? '-'}',
    metaOf: (s) => [
      if (s['l2tpEnabled'] == true) 'L2TP',
      if (s['sstpEnabled'] == true) 'SSTP',
      if (s['pptpEnabled'] == true) 'PPTP',
      if (s['openVpnEnabled'] == true) 'OpenVPN',
    ].join(' · '),
    fields: (s) => [
      const FieldSpec('name', 'الاسم', required: true),
      const FieldSpec('host', 'Host / IP MikroTik', required: true),
      const FieldSpec('username', 'Username API', initial: 'admin', required: true),
      FieldSpec('password', s == null ? 'كلمة مرور API' : 'كلمة مرور API جديدة', type: FieldType.password, required: s == null, omitWhenEmpty: s != null),
      const FieldSpec('apiPort', 'Port API', type: FieldType.integer, initial: 8728),
      const FieldSpec('subnet', 'Subnet VPN', initial: '10.20.30.0/24'),
      const FieldSpec('poolStart', 'أول رقم في نطاق العناوين', type: FieldType.integer, initial: 10),
      const FieldSpec('poolEnd', 'آخر رقم في نطاق العناوين', type: FieldType.integer, initial: 254),
      const FieldSpec('gateway', 'Gateway'),
      const FieldSpec('l2tpEnabled', 'L2TP', type: FieldType.toggle),
      const FieldSpec('sstpEnabled', 'SSTP', type: FieldType.toggle),
      const FieldSpec('pptpEnabled', 'PPTP', type: FieldType.toggle),
    ],
    initialOf: (s) => {...s, 'password': null},
    create: CrudRoutes.postTo('/api/network/vpn-server'),
    update: CrudRoutes.putWithBodyId('/api/network/vpn-server'),
    delete: CrudRoutes.deleteWithQueryId('/api/network/vpn-server'),
    itemActions: [
      CommonActions.form(
        'اختبار الاتصال',
        Icons.network_check_rounded,
        fields: (_) => const [FieldSpec('password', 'كلمة مرور API', type: FieldType.password, required: true)],
        submitLabel: 'اختبار',
        submit: (s, v) async {
          final res = _map(
            await _api.post(
              '/api/network/vpn-server/test',
              data: {'host': s['host'], 'username': s['username'], 'password': v['password'], 'apiPort': s['apiPort']},
            ),
          );
          throw ApiException(
            res['success'] == true ? 'متصل: ${res['identity'] ?? res['message'] ?? 'OK'}' : 'فشل: ${res['message'] ?? res['error'] ?? '-'}',
          );
        },
      ),
      CrudAction('إعداد تلقائي', Icons.auto_fix_high_rounded, (ctx, s) async {
        Json? out;
        final ok = await openForm(
          ctx,
          title: 'Setup VPN Server',
          submitLabel: 'Setup',
          fields: const [
            FieldSpec.note('إنشاء الملف الشخصي ونطاق العناوين وخدمة VPN على خادم MikroTik هذا.'),
            FieldSpec('password', 'كلمة مرور API', type: FieldType.password, required: true),
          ],
          onSubmit: (v) async => out = _map(
            await _api.postLong(
              '/api/network/vpn-server/setup',
              data: {
                'serverId': s['id'],
                'host': s['host'],
                'username': s['username'],
                'password': v['password'],
                'apiPort': '${s['apiPort'] ?? 8728}',
                'subnet': s['subnet'],
                'name': s['name'],
              },
            ),
          ),
        );
        if (ok && out != null && ctx.mounted) await showResultScreen(ctx, title: 'نتيجة الإعداد', data: out!);
        return ok;
      }),
      control(
        'التحكم في L2TP (VPS)',
        '/api/network/vpn-server/l2tp-control',
        const [
          FieldSpec('l2tpUsername', 'Username L2TP'),
          FieldSpec('l2tpPassword', 'Password L2TP', type: FieldType.password),
          FieldSpec('vpnSubnet', 'Subnet VPN'),
        ],
        (v) => {'l2tpUsername': v['l2tpUsername'], 'l2tpPassword': v['l2tpPassword'], 'vpnSubnet': v['vpnSubnet']},
      ),
      control(
        'التحكم في PPTP (VPS)',
        '/api/network/vpn-server/pptp-control',
        const [
          FieldSpec('vpnServerIp', 'IP server PPTP'),
          FieldSpec('pptpUsername', 'Username PPTP'),
          FieldSpec('pptpPassword', 'Password PPTP', type: FieldType.password),
        ],
        (v) => {'vpnServerIp': v['vpnServerIp'], 'pptpUsername': v['pptpUsername'], 'pptpPassword': v['pptpPassword']},
      ),
      control('التحكم في SSTP (VPS)', '/api/network/vpn-server/sstp-control', const [], (_) => const {}),
    ],
  );
}

/// VPN client (NAS behind VPN) — /admin/network/vpn-client, including the
/// VPS WireGuard / VPS L2TP peer flows.
CrudConfig vpnClientsConfig() => CrudConfig(
  title: 'VPN Client',
  noun: 'VPN Client',
  icon: Icons.vpn_key_rounded,
  tone: Tone.violet,
  fetch: (_) => _api.get('/api/network/vpn-client'),
  listKey: 'clients',
  toolbar: [
    CommonActions.showResult(
      'Info server L2TP',
      Icons.info_outline_rounded,
      (_) => '/api/network/vps-l2tp-info',
      method: 'GET',
      intro: 'بيانات خادم L2TP على VPS لإعداد اتصال MikroTik يدويًا.',
    ),
  ],
  titleOf: (c) => str(c, 'name') ?? '-',
  subtitleOf: (c) => '${(str(c, 'vpnType') ?? '').toUpperCase()} · ${c['vpnIp'] ?? '-'}',
  metaOf: (c) => [str(mapOf(c, 'vpnServer'), 'name'), if (c['isRadiusServer'] == true) 'خادم RADIUS', str(c, 'description')].whereType<String>().join(' · '),
  statusOf: (c) => c['isRadiusServer'] == true ? const StatusPill(label: 'RADIUS', tone: Tone.accent) : null,
  sectionsOf: (context, c) => [
    DetailSection(
      rows: [
        InfoRow('النوع', (str(c, 'vpnType') ?? '').toUpperCase()),
        InfoRow('IP VPN', str(c, 'vpnIp'), copyable: true),
        InfoRow('Username', str(c, 'username'), copyable: true),
        InfoRow('كلمة المرور', str(c, 'password'), copyable: true),
        InfoRow('الخادم', str(mapOf(c, 'vpnServer'), 'name') ?? str(c, 'vpnServerId')),
        InfoRow('Winbox remote', str(c, 'winboxRemote'), copyable: true),
        InfoRow('API user', str(c, 'apiUsername'), copyable: true),
        InfoRow('خادم RADIUS', c['isRadiusServer'] == true ? 'نعم' : 'لا'),
        InfoRow('الوصف', str(c, 'description')),
      ],
    ),
  ],
  fields: (_) => [
    const FieldSpec('name', 'الاسم (اسم NAS)', required: true),
    const FieldSpec('description', 'الوصف'),
    const FieldSpec(
      'vpnType',
      'نوع VPN',
      type: FieldType.select,
      required: true,
      initial: 'l2tp',
      options: [('l2tp', 'L2TP'), ('pptp', 'PPTP'), ('sstp', 'SSTP'), ('wireguard', 'WireGuard')],
    ),
    FieldSpec(
      'vpnServerId',
      'Server VPN',
      type: FieldType.select,
      required: true,
      loadOptions: () async => [('__vps_wg__', 'VPS · WireGuard'), ('__vps_l2tp__', 'VPS · L2TP/IPsec'), ...await Lookups.vpnServers()],
    ),
    const FieldSpec('customVpnIp', 'عنوان IP VPN مخصص', helper: 'اتركه فارغًا للتعيين التلقائي.'),
    const FieldSpec('localNetworks', 'الشبكة المحلية خلف NAS', hint: '192.168.75.0/24'),
  ],
  create: (v) async {
    final server = v['vpnServerId'];
    dynamic res;
    if (server == '__vps_wg__') {
      res = await _api.postLong(
        '/api/network/vps-wg-peer',
        data: {'action': 'add', 'nasName': v['name'], if (!isBlank(v['localNetworks'])) 'localNetworks': v['localNetworks']},
      );
    } else if (server == '__vps_l2tp__') {
      res = await _api.postLong(
        '/api/network/vps-l2tp-peer',
        data: {'action': 'add', 'label': v['name'], if (!isBlank(v['localNetworks'])) 'localNetworks': v['localNetworks']},
      );
    } else {
      res = await _api.postLong('/api/network/vpn-client', data: v);
    }
    _lastCreated = _map(res);
  },
  afterCreate: showLastVpnCredentials,
  delete: CrudRoutes.deleteWithQueryId('/api/network/vpn-client'),
  itemActions: [
    CrudAction('تعيين كخادم RADIUS', Icons.star_rounded, (ctx, c) async {
      await _api.put('/api/network/vpn-client', data: {'id': c['id'], 'isRadiusServer': true});
      return true;
    }, visible: (c) => c['isRadiusServer'] != true),
    CrudAction('إلغاء تعيين كخادم RADIUS', Icons.star_border_rounded, (ctx, c) async {
      await _api.put('/api/network/vpn-client', data: {'id': c['id'], 'isRadiusServer': false});
      return true;
    }, visible: (c) => c['isRadiusServer'] == true),
    CommonActions.form(
      'تعديل IP VPN',
      Icons.edit_location_alt_rounded,
      fields: (_) => const [FieldSpec('vpnIp', 'IP VPN', required: true)],
      initial: (c) => {'vpnIp': c['vpnIp']},
      submit: (c, v) => _api.patch('/api/network/vpn-client', data: {'id': c['id'], ...v}),
    ),
    CrudAction('تطبيق التوجيه عبر SSH', Icons.alt_route_rounded, (ctx, c) async {
      Json? out;
      final ok = await openForm(
        ctx,
        title: 'التوجيه إلى ${c['name']}',
        submitLabel: 'تطبيق',
        fields: const [
          FieldSpec.note('إضافة مسار (Route) في VPS للوصول إلى الشبكة المحلية لـ NAS.'),
          FieldSpec('host', 'Host VPS', required: true),
          FieldSpec('port', 'Port SSH', type: FieldType.integer, initial: 22),
          FieldSpec('username', 'Username', initial: 'root'),
          FieldSpec('password', 'كلمة المرور', type: FieldType.password, required: true),
          FieldSpec('script', 'الأمر', type: FieldType.multiline, required: true, hint: 'ip route add 192.168.75.0/24 via 10.20.30.2'),
        ],
        onSubmit: (v) async => out = _map(await _api.postLong('/api/network/vpn-routing', data: v)),
      );
      if (ok && out != null && ctx.mounted) await showResultScreen(ctx, title: 'نتيجة التوجيه', data: out!);
      return false;
    }),
  ],
);

/// Credentials returned by the last VPN client creation, shown right after
/// the form closes (the web shows them in a dialog once).
Json? _lastCreated;

Future<void> showLastVpnCredentials(BuildContext context) async {
  final data = _lastCreated;
  _lastCreated = null;
  if (data == null || !context.mounted) return;
  await showResultScreen(context, title: 'بيانات اعتماد VPN', data: data, intro: 'احفظ بيانات الاعتماد هذه — لن تُعرض كلمة المرور مجددًا.');
}
