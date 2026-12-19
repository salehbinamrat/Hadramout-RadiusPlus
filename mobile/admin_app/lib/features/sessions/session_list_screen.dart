import 'dart:async';

import 'package:flutter/material.dart';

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

/// Live RADIUS sessions (PPPoE and hotspot) with disconnect, mirroring the
/// web panel's Sesi PPPoE / Sesi Hotspot pages.
class SessionListScreen extends StatefulWidget {
  const SessionListScreen({super.key});

  @override
  State<SessionListScreen> createState() => _SessionListScreenState();
}

class _SessionListScreenState extends State<SessionListScreen> {
  List<Map<String, dynamic>> _sessions = [];
  bool _loading = true;
  String? _error;
  String _type = 'pppoe';
  String _search = '';
  Timer? _debounce;
  Timer? _probe;
  int _request = 0;
  bool _syncing = false;
  Map<String, dynamic>? _stats;
  Map<String, dynamic>? _freshness;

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

  Future<void> _load({int retry = 0}) async {
    if (!mounted) return;
    final request = ++_request;
    _probe?.cancel();
    setState(() {
      _loading = retry == 0 && _sessions.isEmpty;
      _error = null;
    });
    try {
      final res = await ApiClient.instance.get('/api/sessions', query: {'type': _type, if (_search.isNotEmpty) 'search': _search});
      if (!mounted || request != _request) return;
      if (res is! Map<String, dynamic> || res['sessions'] is! List) {
        throw ApiException('تعذّر تحديد عدد الجلسات.');
      }
      _sessions = (res['sessions'] as List).whereType<Map>().map((e) => e.cast<String, dynamic>()).toList();
      _stats = mapOf(res, 'stats');
      _freshness = mapOf(res, 'freshness');
      if (numOf(_freshness, 'pending') > 0 && retry < 3) {
        _probe = Timer(const Duration(milliseconds: 1500), () => _load(retry: retry + 1));
      }
    } on ApiException catch (e) {
      if (mounted && request == _request) _error = e.message;
    } finally {
      if (mounted && request == _request) setState(() => _loading = false);
    }
  }

  Future<void> _sync() async {
    if (_syncing) return;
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
        if (_type == type) unawaited(_load());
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

  Future<void> _disconnect(BuildContext ctx, Map<String, dynamic> s, {bool fromSheet = false}) async {
    final username = str(s, 'username');
    if (username == null) return;
    final ok = await confirmAction(
      ctx,
      title: 'قطع الجلسة',
      message: 'سيتم قطع اتصال $username بالإنترنت وسيتعين عليه تسجيل الدخول مجددًا.',
      confirmLabel: 'قطع الاتصال',
      destructive: true,
    );
    if (!ok || !ctx.mounted) return;
    final done = await runAction(
      ctx,
      () => ApiClient.instance.post(
        '/api/sessions/disconnect',
        data: {
          'usernames': [username],
        },
      ),
      success: 'تم قطع جلسة $username.',
    );
    if (done) {
      if (fromSheet && ctx.mounted) Navigator.pop(ctx);
      _load();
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
        status: const StatusPill(label: 'Online', tone: Tone.success),
        figureLabel: 'المدة',
        figure: str(s, 'durationFormatted') ?? '-',
      ),
      sections: [
        DetailSection(
          title: 'الاتصال',
          rows: [
            InfoRow('IP', str(s, 'framedIpAddress'), copyable: true),
            InfoRow('MAC', str(s, 'macAddress'), copyable: true),
            InfoRow('Router', str(mapOf(s, 'router'), 'name')),
            InfoRow('NAS IP', str(s, 'nasIpAddress')),
            InfoRow('البدء', formatDateTimeOrNull(dateOf(s, 'startTime'))),
            InfoRow('Session ID', str(s, 'sessionId'), copyable: true),
          ],
        ),
        DetailSection(
          title: 'الاستهلاك',
          rows: [InfoRow('Download', str(s, 'downloadFormatted')), InfoRow('Upload', str(s, 'uploadFormatted')), InfoRow('الإجمالي', str(s, 'totalFormatted'))],
        ),
        if (user != null)
          DetailSection(
            title: 'المشترك',
            rows: [
              InfoRow('ID المشترك', str(user, 'customerId')),
              InfoRow('الباقة', str(user, 'profile')),
              InfoRow('Area', str(area, 'name')),
              InfoRow('الهاتف', str(user, 'phone'), copyable: true),
              InfoRow(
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
              InfoRow('Batch', str(voucher, 'batchCode')),
              InfoRow('Agent', str(mapOf(voucher, 'agent'), 'name')),
              InfoRow('منتهي', formatDateTimeOrNull(dateOf(voucher, 'expiresAt'))),
            ],
          ),
      ],
      actions: (sheet) => [ActionSpec('قطع الجلسة', Icons.link_off_rounded, () => _disconnect(sheet, s, fromSheet: true), kind: ActionKind.danger)],
    );
  }

  Widget _summary(BuildContext context) {
    final count = str(_stats, _type) ?? '—';
    final down = str(_stats, 'totalDownloadFormatted') ?? '—';
    final up = str(_stats, 'totalUploadFormatted') ?? '—';
    return Card(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: Gap.lg, vertical: Gap.md),
        child: Row(
          children: [
            Expanded(
              child: LabeledFigure(label: 'متصلون الآن', value: _partial ? '$count (جزئي)' : count, valueSize: 18),
            ),
            Container(width: 1, height: 36, color: context.colors.outlineVariant),
            const SizedBox(width: Gap.lg),
            Expanded(
              child: LabeledFigure(label: 'إجمالي الاستهلاك', value: _partial ? '—' : '↓$down  ↑$up', valueSize: 14),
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
      onTap: () => _open(s),
    );
  }

  @override
  Widget build(BuildContext context) {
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
              query: {'format': 'excel', 'type': _type, 'mode': 'active', if (_search.isNotEmpty) 'username': _search},
            ),
          ),
          IconButton(
            tooltip: 'مزامنة الجلسات',
            icon: _syncing
                ? const SizedBox.square(dimension: 20, child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.sync_rounded),
            onPressed: _syncing ? null : _sync,
          ),
        ],
      ),
      body: Column(
        children: [
          SearchField(
            hint: 'بحث في username, IP, أو MAC',
            onChanged: (v) {
              _debounce?.cancel();
              _debounce = Timer(const Duration(milliseconds: 400), () {
                _search = v.trim();
                _load();
              });
            },
          ),
          FilterChipRow(
            options: const [('pppoe', 'PPPoE'), ('hotspot', 'Hotspot')],
            selected: _type,
            onSelected: (v) {
              setState(() {
                _type = v;
                _sessions = [];
              });
              _load();
            },
          ),
          if (!_loading && _error == null && _partial)
            TextButton.icon(
              icon: const Icon(Icons.refresh_rounded),
              onPressed: () => _load(),
              label: Text('بيانات جزئية · جاهز ${_freshness?['ready']} من ${_freshness?['expected']} · إعادة القراءة'),
            ),
          Expanded(
            child: DataStateView(
              loading: _loading,
              error: _error,
              onRetry: _load,
              isEmpty: _sessions.isEmpty,
              emptyIcon: Icons.wifi_off_rounded,
              emptyMessage: _partial ? 'تعذّر تحديد العدد حتى تكتمل القراءة' : _search.isNotEmpty ? 'لا توجد جلسات مطابقة' : 'لا توجد جلسات ${_type == 'pppoe' ? 'PPPoE' : 'Hotspot'} متصلة حاليًا',
              child: RefreshableList(
                onRefresh: _load,
                header: _summary(context),
                itemCount: _sessions.length,
                itemBuilder: (context, i) => _tile(context, _sessions[i]),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
