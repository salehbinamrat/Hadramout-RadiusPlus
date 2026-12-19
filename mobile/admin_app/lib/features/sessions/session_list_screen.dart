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
import 'session_actions.dart';

/// Live RADIUS sessions (PPPoE and hotspot) with disconnect, mirroring the
/// web panel's Sesi PPPoE / Sesi Hotspot pages.
class SessionListScreen extends StatefulWidget {
  const SessionListScreen({super.key});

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
  String _type = 'pppoe';
  String _search = '';
  Timer? _debounce;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  Future<void> _load({int? page}) async {
    final request = ++_request;
    final target = page ?? _data.page;
    setState(() {
      _loading = true;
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
    if (_disconnecting || _syncing || rows.isEmpty) return;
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
    if (_syncing || _disconnecting) return;
    setState(() => _syncing = true);
    var partial = false;
    final done = await runAction(
      context,
      () async {
        final response = await ApiClient.instance.postLong('/api/sessions/sync?type=$_type');
        if (response is Map && response['partial'] == true) {
          partial = true;
          throw ApiException('اكتملت المزامنة جزئيًا. ${response['message'] ?? 'راجع حالة الراوترات.'}');
        }
        if (response is! Map || response['success'] != true) {
          throw ApiException('لم تكتمل المزامنة. راجع حالة الراوترات.');
        }
      },
      success: 'تمت مزامنة الجلسات من الراوتر.',
    );
    if (!mounted) return;
    setState(() => _syncing = false);
    if (done || partial) await _load(page: 1);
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
              InfoRow('الدفعة', str(voucher, 'batchCode')),
              InfoRow('الوكيل', str(mapOf(voucher, 'agent'), 'name')),
              InfoRow('منتهي', formatDateTimeOrNull(dateOf(voucher, 'expiresAt'))),
            ],
          ),
      ],
      actions: (sheet) => [
        if (canDisconnect(s))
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
              child: LabeledFigure(label: 'الجلسات النشطة', value: '${_data.total}', valueSize: 18),
            ),
            Container(width: 1, height: 36, color: context.colors.outlineVariant),
            const SizedBox(width: Gap.lg),
            Expanded(
              child: LabeledFigure(label: 'إجمالي الاستهلاك', value: '↓${_bytes(down)}  ↑${_bytes(up)}', valueSize: 14),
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
      leading: Checkbox(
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
          IconButton(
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
          if (_disconnecting || _syncing)
            const LinearProgressIndicator()
          else if (_selected.isNotEmpty && !_loading && _error == null)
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
              emptyMessage: _search.isNotEmpty ? 'لا توجد جلسات مطابقة' : 'لا توجد جلسات ${_type == 'pppoe' ? 'PPPoE' : 'Hotspot'} متصلة حاليًا',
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
