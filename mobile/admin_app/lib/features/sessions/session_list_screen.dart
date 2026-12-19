import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../auth/auth_provider.dart';

import '../../core/api/api_client.dart';
import '../../core/files.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/widgets/state_views.dart';
import '../pppoe/pppoe_detail_screen.dart';
import '../../core/guides/guides.dart';
import 'session_actions.dart';

/// Live RADIUS sessions (PPPoE and hotspot) with disconnect, mirroring the
/// web panel's Sesi PPPoE / Sesi Hotspot pages.
class SessionListScreen extends StatefulWidget {
  const SessionListScreen({super.key, this.hotspot = false});
  final bool hotspot;

  @override
  State<SessionListScreen> createState() => _SessionListScreenState();
}

class _SessionListScreenState extends State<SessionListScreen> {
  SessionPage _data = const SessionPage([], 1, 1, 0, 0, 0);
  final _selected = <String>{};
  int _request = 0;
  bool _disconnecting = false;
  bool _syncing = false;
  bool _loading = true;
  String? _error;
  late String _type = widget.hotspot ? 'hotspot' : 'pppoe';
  String _search = '';
  Timer? _debounce;
  Timer? _probe;
  Map<String, dynamic>? _freshness;

  bool get _canManage {
    final user = context.read<AuthProvider>().user;
    return user?.can('customers.isolate') == true || user?.can('network.edit') == true;
  }

  bool get _partial => numOf(_freshness, 'ready') < numOf(_freshness, 'expected') || numOf(_freshness, 'stale') > 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _probe?.cancel();
    super.dispose();
  }

  Future<void> _load({int? page, int retry = 0}) async {
    if (!mounted || context.read<AuthProvider>().user?.can('sessions.view') != true) return;
    _probe?.cancel();
    final request = ++_request;
    final target = page ?? _data.page;
    setState(() {
      _loading = retry == 0;
      _error = null;
      if (page != null) _selected.clear();
    });
    try {
      final res = await ApiClient.instance.get('/api/sessions', query: {
        'type': _type, 'page': target, 'limit': 100, if (_search.isNotEmpty) 'search': _search,
      });
      if (!mounted || request != _request) return;
      final data = SessionPage.fromJson(res);
      if (target > 1 && target > data.totalPages) {
        await _load(page: data.totalPages > 0 ? data.totalPages : 1);
        return;
      }
      _data = data;
      _freshness = res is Map<String, dynamic> ? mapOf(res, 'freshness') : null;
      if (numOf(_freshness, 'pending') > 0 && retry < 3) {
        _probe = Timer(const Duration(milliseconds: 1500), () => _load(retry: retry + 1));
      }
      _selected.retainAll(_data.sessions.where(canDisconnect).map((s) => s['id'] as String));
    } catch (e) {
      if (mounted && request == _request) {
        _error = e is ApiException ? e.message : 'تعذر قراءة بيانات الجلسات.';
      }
    } finally {
      if (mounted && request == _request) setState(() => _loading = false);
    }
  }

  Future<void> _disconnect(BuildContext ctx, List<SessionRow> rows, {bool fromSheet = false}) async {
    if (!_canManage || _disconnecting || _syncing || rows.isEmpty) return;
    final ok = await confirmAction(
      ctx,
      title: 'قطع الاتصال',
      message: rows.length == 1
          ? 'هل تريد قطع جلسة ${rows.first['username']} على الراوتر ${rows.first['router']['name']}؟'
          : 'هل تريد قطع الجلسات المحددة وعددها ${rows.length}؟',
      confirmLabel: 'قطع الاتصال',
      destructive: true,
    );
    if (!ok || !mounted || !ctx.mounted) return;
    if (fromSheet) Navigator.pop(ctx);
    setState(() => _disconnecting = true);
    final confirmed = await disconnectSessions(
      rows,
      (data) => ApiClient.instance.postLong('/api/sessions/disconnect', data: data),
    );
    if (!mounted) return;
    final note = confirmed.length == rows.length ? '' : ' لم يتأكد فصل البقية. راجع الحالة قبل إعادة المحاولة.';
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('تأكد فصل ${confirmed.length} من ${rows.length} جلسة.$note')));
    setState(() {
      _disconnecting = false;
      _selected.addAll(rows.map((s) => s['id'] as String));
      _selected.removeAll(confirmed);
    });
    await _load();
  }

  Future<void> _sync() async {
    if (!_canManage || _syncing || _disconnecting) return;
    final type = _type;
    final ok = await confirmAction(
      context,
      title: 'مزامنة $type',
      message: 'يشمل الإجراء جميع الراوترات النشطة المتاحة بغض النظر عن البحث. '
          '${type == 'pppoe' ? 'تتم مطابقة سجلات RADIUS المؤهلة للإغلاق.' : 'قراءة فقط دون تغيير صلاحية البطاقات.'}',
      confirmLabel: 'مزامنة',
    );
    if (!mounted || !ok) return;
    setState(() => _syncing = true);
    String? routerId;
    try {
      do {
        final target = routerId == null ? '' : '&routerId=${Uri.encodeQueryComponent(routerId)}';
        Map<String, dynamic>? summary;
        String? failure;
        try {
          final res = await ApiClient.instance.postLong('/api/sessions/sync?type=$type$target');
          if (res is Map<String, dynamic>) summary = mapOf(res, 'summary');
        } on ApiException catch (e) {
          summary = e.sessionSummary;
          failure = e.message;
        }
        if (!mounted) return;
        if (_type == type) unawaited(_load(page: 1));
        final report = summary;
        if (report == null || report['observations'] is! List) {
          ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(failure ?? 'لم تصل نتيجة موثوقة للمزامنة.')));
          return;
        }
        final rows = (report['observations'] as List).whereType<Map>().map((r) => r.cast<String, dynamic>());
        final label = switch (report['state']) {
          'complete' => 'اكتملت المزامنة',
          'partial' => 'مزامنة جزئية',
          'empty' => 'لا يوجد راوتر نشط',
          _ => 'تعذّرت القراءة. العدد غير معلوم',
        };
        routerId = await showDialog<String>(
          context: context,
          builder: (ctx) => AlertDialog(
            scrollable: true,
            title: Text('$label · $type'),
            content: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('نجحت ${report['ready']} من ${report['total']} · تعذّرت ${report['failed']}'),
                if (report['warning'] == true) const Text('تحتاج مطابقة المحاسبة إلى مراجعة.'),
                if (report['areaLimited'] == true) const Text('قراءة فقط. أعداد الراوتر الكلية محجوبة.'),
                if (report['historyUnavailable'] == true) const Text('تعذّر تحديث سجل القراءات أو استرجاعه.'),
                for (final row in rows) ...[
                  const Divider(),
                  Text(str(row, 'name') ?? 'راوتر'),
                  if (row['status'] == 'ready')
                    Text(row['active'] == null ? 'تمت القراءة' : 'جلسات نشطة ${row['active']}')
                  else
                    const Text('تعذّرت القراءة'),
                  if (row['needsReview'] == true) const Text('راجع مطابقة السجلات'),
                  Text('آخر قراءة موثوقة ${formatDateTimeOrNull(dateOf(row, 'lastReadAt')) ?? 'غير متوفرة'}'),
                  if (row['status'] == 'failed' && str(row, 'routerId') != null)
                    TextButton(
                      onPressed: () => Navigator.pop(ctx, str(row, 'routerId')),
                      child: const Text('إعادة محاولة لهذا الراوتر'),
                    ),
                ],
              ],
            ),
            actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('إغلاق'))],
          ),
        );
      } while (mounted && routerId != null);
    } finally {
      if (mounted) setState(() => _syncing = false);
    }
  }

  void _open(Map<String, dynamic> s) {
    final user = mapOf(s, 'user');
    final voucher = mapOf(s, 'voucher');
    final area = mapOf(user, 'area');
    showDetailSheet(
      context,
      header: DetailHeader(
        icon: _type == 'pppoe' ? Icons.person_rounded : Icons.confirmation_number_rounded,
        tone: Tone.success,
        title: str(user, 'name') ?? str(s, 'username') ?? '-',
        subtitle: str(s, 'username'),
        status: const StatusPill(label: 'متصل', tone: Tone.success),
        figureLabel: 'المدة',
        figure: str(s, 'durationFormatted') ?? '-',
      ),
      sections: [
        DetailSection(
          title: 'الاتصال',
          rows: [
            InfoRow('IP', str(s, 'framedIpAddress'), copyable: true),
            InfoRow('MAC', str(s, 'macAddress'), copyable: true),
            InfoRow('الراوتر', str(mapOf(s, 'router'), 'name')),
            InfoRow('NAS IP', str(s, 'nasIpAddress')),
            InfoRow('البدء', formatDateTimeOrNull(dateOf(s, 'startTime'))),
            InfoRow('معرّف الجلسة', str(s, 'sessionId'), copyable: true),
          ],
        ),
        DetailSection(
          title: 'الاستهلاك',
          rows: [InfoRow('تنزيل', str(s, 'downloadFormatted')), InfoRow('رفع', str(s, 'uploadFormatted')), InfoRow('الإجمالي', str(s, 'totalFormatted'))],
        ),
        if (user != null)
          DetailSection(
            title: 'المشترك',
            rows: [
              InfoRow('ID المشترك', str(user, 'customerId')),
              InfoRow('الباقة', str(user, 'profile')),
              InfoRow('المنطقة', str(area, 'name')),
              InfoRow('الهاتف', str(user, 'phone'), copyable: true),
              if (context.read<AuthProvider>().user?.can('customers.view') == true) InfoRow(
                'تفاصيل المشترك',
                user['id'] == null ? null : 'فتح',
                onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => PppoeDetailScreen(userId: user['id'].toString()))),
              ),
            ],
          ),
        if (voucher != null)
          DetailSection(
            title: 'الكروت',
            rows: [
              InfoRow('الباقة', str(voucher, 'profile')),
              InfoRow('الدفعة', str(voucher, 'batchCode')),
              InfoRow('الوكيل', str(mapOf(voucher, 'agent'), 'name')),
              InfoRow('منتهي', formatDateTimeOrNull(dateOf(voucher, 'expiresAt'))),
            ],
          ),
      ],
      actions: (sheet) => [
        if (_canManage && canDisconnect(s))
          ActionSpec('قطع الجلسة', Icons.link_off_rounded, () => _disconnect(sheet, [s], fromSheet: true), kind: ActionKind.danger),
      ],
    );
  }

  String _bytes(num b) {
    if (b >= 1 << 30) return '${(b / (1 << 30)).toStringAsFixed(1)} GB';
    if (b >= 1 << 20) return '${(b / (1 << 20)).toStringAsFixed(1)} MB';
    if (b >= 1 << 10) return '${(b / (1 << 10)).toStringAsFixed(0)} KB';
    return '$b B';
  }

  Widget _summary(BuildContext context) {
    final down = _data.download;
    final up = _data.upload;
    return Card(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: Gap.lg, vertical: Gap.md),
        child: Row(
          children: [
            Expanded(
              child: LabeledFigure(label: 'الجلسات النشطة', value: _partial ? '${_data.total} (جزئي)' : '${_data.total}', valueSize: 18),
            ),
            Container(width: 1, height: 36, color: context.colors.outlineVariant),
            const SizedBox(width: Gap.lg),
            Expanded(
              child: LabeledFigure(label: 'إجمالي الاستهلاك', value: _partial ? '—' : '↓${_bytes(down)}  ↑${_bytes(up)}', valueSize: 14),
            ),
          ],
        ),
      ),
    );
  }

  Widget _tile(BuildContext context, Map<String, dynamic> s) {
    final user = mapOf(s, 'user');
    final ip = str(s, 'framedIpAddress');
    final mac = str(s, 'macAddress');
    final muted = context.colors.onSurfaceVariant;
    return EntityTile(
      icon: _type == 'pppoe' ? Icons.person_rounded : Icons.confirmation_number_rounded,
      tone: Tone.success,
      leading: !_canManage ? null : Checkbox(
        value: _selected.contains(s['id']),
        semanticLabel: 'تحديد جلسة ${s['username']}',
        onChanged: !canDisconnect(s) || _disconnecting
            ? null
            : (checked) => setState(() {
                  if (checked == true) {
                    _selected.add(s['id'] as String);
                  } else {
                    _selected.remove(s['id']);
                  }
                }),
      ),
      title: str(user, 'name') ?? str(s, 'username') ?? '-',
      subtitle: [str(s, 'username'), str(mapOf(s, 'router'), 'name')].whereType<String>().toSet().join(' · '),
      meta: [ip ?? 'لم يُسجل IP بعد', if (mac != null && mac != '-') mac].join(' · '),
      trailing: Column(
        crossAxisAlignment: CrossAxisAlignment.end,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(str(s, 'durationFormatted') ?? '-', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
          const SizedBox(height: 4),
          Text('↓${str(s, 'downloadFormatted') ?? '-'}', style: TextStyle(fontSize: 11.5, color: muted)),
        ],
      ),
      onTap: _disconnecting || _syncing ? null : () => _open(s),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (context.watch<AuthProvider>().user?.can('sessions.view') != true) {
      return Scaffold(appBar: AppBar(), body: const Center(child: Text('عرض الجلسات غير متاح لصلاحيات هذا الحساب.')));
    }
    return Scaffold(
      appBar: AppBar(
        title: const Text('الجلسات المتصلة'),
        actions: [
          const GuideAction(),
          IconButton(
            tooltip: 'تصدير Excel',
            icon: const Icon(Icons.ios_share_rounded),
            onPressed: () => downloadAndShare(
              context,
              '/api/sessions/export',
              'الجلسات-$_type-${DateTime.now().toIso8601String().substring(0, 10)}.xlsx',
              query: {'format': 'excel', 'type': _type, 'mode': 'active', if (_search.isNotEmpty) 'search': _search},
            ),
          ),
          if (_canManage) IconButton(
            tooltip: 'مزامنة الجلسات من الراوتر',
            icon: const Icon(Icons.sync_rounded),
            onPressed: _disconnecting || _syncing ? null : _sync,
          ),
        ],
      ),
      body: Column(
        children: [
          SearchField(
            hint: 'البحث باسم المستخدم أو IP أو MAC',
            onChanged: (v) {
              _debounce?.cancel();
              _debounce = Timer(const Duration(milliseconds: 400), () {
                _search = v.trim();
                _load(page: 1);
              });
            },
          ),
          FilterChipRow(
            options: const [('pppoe', 'PPPoE'), ('hotspot', 'Hotspot')],
            selected: _type,
            onSelected: (v) {
              setState(() {
                _type = v;
              });
              _load(page: 1);
            },
          ),
          if (!_loading && _error == null && _partial)
            TextButton.icon(
              icon: const Icon(Icons.refresh_rounded),
              onPressed: () => _load(),
              label: Text('بيانات جزئية · جاهز ${_freshness?['ready']} من ${_freshness?['expected']} · إعادة القراءة'),
            ),
          if (_disconnecting || _syncing)
            const LinearProgressIndicator()
          else if (_canManage && _selected.isNotEmpty && !_loading && _error == null)
            TextButton.icon(
              icon: const Icon(Icons.link_off_rounded),
              label: Text('قطع الجلسات المحددة (${_selected.length})'),
              onPressed: () => _disconnect(context, _data.sessions.where((s) => _selected.contains(s['id'])).toList()),
            ),
          Expanded(
            child: DataStateView(
              loading: _loading,
              error: _error,
              onRetry: _load,
              isEmpty: _data.sessions.isEmpty,
              emptyIcon: Icons.wifi_off_rounded,
              emptyMessage: _partial ? 'تعذّر تحديد العدد حتى تكتمل القراءة' : _search.isNotEmpty ? 'لا توجد جلسات مطابقة' : 'لا توجد جلسات ${_type == 'pppoe' ? 'PPPoE' : 'Hotspot'} متصلة حاليًا',
              child: RefreshableList(
                onRefresh: _load,
                header: _summary(context),
                itemCount: _data.sessions.length,
                itemBuilder: (context, i) => _tile(context, _data.sessions[i]),
              ),
            ),
          ),
          if (_data.totalPages > 1 && !_loading && _error == null)
            SafeArea(
              top: false,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                children: [
                  TextButton(
                    onPressed: _disconnecting || _data.page <= 1 ? null : () => _load(page: _data.page - 1),
                    child: const Text('السابق'),
                  ),
                  Text('${_data.page} من ${_data.totalPages}'),
                  TextButton(
                    onPressed: _disconnecting || _data.page >= _data.totalPages ? null : () => _load(page: _data.page + 1),
                    child: const Text('التالي'),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}
