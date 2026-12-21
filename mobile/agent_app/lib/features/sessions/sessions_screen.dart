import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/widgets/state_views.dart';
import 'session_page.dart';

/// Active sessions on the agent's authorized RADIUS router.
class SessionsScreen extends StatefulWidget {
  const SessionsScreen({super.key, this.readPage});

  final Future<dynamic> Function(Map<String, dynamic> query)? readPage;

  @override
  State<SessionsScreen> createState() => _SessionsScreenState();
}

class _SessionsScreenState extends State<SessionsScreen> {
  SessionPage? _page;
  final _anchors = <String>[];
  Timer? _debounce;
  int _request = 0;
  String _query = '';
  bool _loading = true;
  String? _error;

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

  void _search(String value) {
    if (value.trim() == _query) return;
    _debounce?.cancel();
    setState(() {
      _request++;
      _query = value.trim();
      _anchors.clear();
      _page = null;
      _loading = true;
      _error = null;
    });
    _debounce = Timer(const Duration(milliseconds: 300), _load);
  }

  Future<void> _load() async {
    final request = ++_request;
    _debounce?.cancel();
    setState(() {
      _loading = true;
      _page = null;
      _error = null;
    });
    try {
      if (_query.length > 64) throw const FormatException('استخدم 64 حرفًا أو أقل للبحث.');
      final query = <String, dynamic>{
        'limit': 50, 'search': _query,
        if (_anchors.isNotEmpty) 'after': _anchors.last,
      };
      final read = widget.readPage;
      final data = await (read != null ? read(query) : ApiClient.instance.post('/api/agent/sessions', data: query));
      if (!mounted || request != _request) return;
      _page = SessionPage.parse(data);
    } on ApiException catch (e) {
      if (!mounted || request != _request) return;
      if (e.statusCode == 409) {
        _anchors.clear();
        _error = 'تغيّرت الجلسات. أعد المحاولة من الصفحة الأولى.';
      } else {
        _error = e.message;
      }
    } on FormatException catch (e) {
      if (mounted && request == _request) _error = e.message;
    } catch (_) {
      if (mounted && request == _request) _error = 'تعذّر تحميل الجلسات. أعد المحاولة.';
    } finally {
      if (mounted && request == _request) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final page = _page;
    final next = page?.next;
    final shown = page?.items ?? const <Map<String, dynamic>>[];
    return Scaffold(
      appBar: AppBar(title: const Text('الجلسات النشطة')),
      body: Column(
        children: [
          SearchField(hint: 'ابحث بالرمز أو IP أو MAC', onChanged: _search),
          if (page != null) ...[
            if (page.partial)
              const Padding(
                padding: EdgeInsets.all(Gap.sm),
                child: Text('تظهر العناوين المؤكدة فقط. راجع تعارض عناوين الراوتر مع الإدارة.'),
              ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: Gap.page),
              child: Row(
                children: [
                  Expanded(child: Text('صفحة ${_anchors.length + 1} · ${shown.length} من ${page.total}')),
                  IconButton(
                    tooltip: 'الصفحة الأولى',
                    onPressed: _anchors.isEmpty ? null : () { _anchors.clear(); _load(); },
                    icon: const Icon(Icons.first_page_rounded),
                  ),
                  IconButton(
                    tooltip: 'الصفحة السابقة',
                    onPressed: _anchors.isEmpty ? null : () { _anchors.removeLast(); _load(); },
                    icon: const Icon(Icons.chevron_left_rounded),
                  ),
                  IconButton(
                    tooltip: 'الصفحة التالية',
                    onPressed: next == null ? null : () { _anchors.add(next); _load(); },
                    icon: const Icon(Icons.chevron_right_rounded),
                  ),
                ],
              ),
            ),
          ],
          Expanded(
            child: DataStateView(
              loading: _loading,
              error: _error,
              isEmpty: shown.isEmpty,
              emptyIcon: Icons.wifi_off_rounded,
              emptyMessage: 'لا توجد جلسات نشطة',
              emptyHint: _query.isEmpty ? 'ستظهر هنا الكروت النشطة قيد الاستخدام.' : 'جرّب البحث برمز آخر أو امسح البحث.',
              onRetry: _load,
              child: RefreshableList(
                itemCount: shown.length,
                onRefresh: _load,
                itemBuilder: (context, i) {
                  final s = shown[i];
                  return EntityTile(
                    icon: Icons.wifi_rounded,
                    tone: Tone.success,
                    title: str(s, 'username') ?? '-',
                    subtitle: [str(s, 'profileName'), str(s, 'framedIpAddress'), str(s, 'callingStationId')].whereType<String>().join(' · '),
                    meta: [
                      if (str(s, 'durationFormatted') != null) 'المدة ${str(s, 'durationFormatted')}',
                      if (str(s, 'downloadFormatted') != null) '↓ ${str(s, 'downloadFormatted')}',
                      if (str(s, 'uploadFormatted') != null) '↑ ${str(s, 'uploadFormatted')}',
                    ].join('  '),
                    trailing: const StatusPill(label: 'متصل', tone: Tone.success),
                  );
                },
              ),
            ),
          ),
        ],
      ),
    );
  }
}
