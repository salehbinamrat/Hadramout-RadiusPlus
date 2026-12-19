import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_theme.dart';
import '../../core/ui/helpers.dart';
import '../../core/widgets/azure.dart';
import '../../core/widgets/state_views.dart';
import '../customers/customers_screen.dart';

/// توحّد نتائج الويب والهاتف في نطاق عمل الفني.
class NetworkScreen extends StatelessWidget {
  const NetworkScreen({super.key, this.offline = false});
  final bool offline;

  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: 2,
        initialIndex: offline ? 1 : 0,
        child: Scaffold(
          appBar: AppBar(
            title: const Text('الشبكة'),
            bottom: const TabBar(tabs: [Tab(text: 'متصل'), Tab(text: 'غير متصل')]),
          ),
          body: const SafeArea(child: TabBarView(children: [_NetworkTab(true), _NetworkTab(false)])),
        ),
      );
}

class _NetworkTab extends StatefulWidget {
  const _NetworkTab(this.online);
  final bool online;

  @override
  State<_NetworkTab> createState() => _NetworkTabState();
}

class _NetworkTabState extends State<_NetworkTab> with AutomaticKeepAliveClientMixin {
  final _search = TextEditingController();
  Timer? _debounce;
  int _generation = 0;
  int _page = 1, _total = 0, _pages = 0;
  String _router = '', _filter = '';
  String? _error;
  bool _loading = true;
  List<Map<String, dynamic>> _rows = const [], _routers = const [];
  Map<String, dynamic> _stats = const {};

  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  void _changed() {
    _debounce?.cancel();
    ++_generation; // An older page may return during the debounce window.
    setState(() {
      _page = 1;
      _loading = true;
      _error = null;
    });
    _debounce = Timer(const Duration(milliseconds: 300), _load);
  }

  Future<void> _load() async {
    _debounce?.cancel();
    final request = ++_generation;
    final online = widget.online;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await ApiClient.instance.get(
        online ? '/api/technician/monitor' : '/api/technician/offline',
        query: {
          'page': _page, 'limit': 30,
          if (online) 'view': 'online',
          if (_router.isNotEmpty) 'routerId': _router,
          if (_search.text.trim().isNotEmpty) 'search': _search.text.trim(),
          if (_filter.isNotEmpty) (online ? 'source' : 'state'): _filter,
        },
      );
      if (!mounted || request != _generation) return;
      final paging = data is Map ? data['pagination'] : null;
      final list = data is Map ? data[online ? 'sessions' : 'users'] : null;
      final stats = data is Map ? data[online ? 'stats' : 'summary'] : null;
      if (list is! List || stats is! Map || paging is! Map || list.any((v) => v is! Map) ||
          paging['page'] is! int || paging['totalPages'] is! int || paging['total'] is! int ||
          paging['page'] < 1 || paging['total'] < 0 || paging['limit'] != 30 ||
          paging['totalPages'] != (paging['total'] / 30).ceil() ||
          (paging['total'] - (paging['page'] - 1) * 30).clamp(0, 30) != list.length ||
          (paging['page'] > 1 && paging['page'] > paging['totalPages'])) {
        throw ApiException('لم تصل بيانات الصفحات كاملة. حدّث الخادم وأعد المحاولة.');
      }
      setState(() {
        _rows = maps(list);
        _routers = maps(data['routers']);
        _stats = Map<String, dynamic>.from(stats);
        _page = paging['page'] as int;
        _pages = paging['totalPages'] as int;
        _total = paging['total'] as int;
        _loading = false;
      });
    } catch (e) {
      if (!mounted || request != _generation) return;
      setState(() {
        _loading = false;
        _error = e is ApiException ? e.message : 'تعذّر تحميل بيانات المراقبة.';
        if (e is ApiException && e.statusCode == 403) {
          _routers = const [];
          _router = '';
          _error = 'تحقّق من منطقة العمل والراوترات المخصصة لحساب الفني.';
        }
      });
    }
  }

  Widget _tile(Map<String, dynamic> r) {
    if (!widget.online) {
      return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (r['connection'] == 'unknown') const Pill('حالة الاتصال غير معروفة', color: Colors.orange),
        CustomerTile(r),
      ]);
    }
    return CardTile(
      leading: RoleIconTile(icon: Icons.wifi_rounded, color: context.tone(Tone.success), size: 40),
      title: Text(str(r['customerName'], str(r['username'])), style: const TextStyle(fontWeight: FontWeight.w700)),
      subtitle: Text("${str(r['username'])} · ${str(r['framedIp'])}\n${str(r['profileName'])} · ${str(r['routerName'])}"),
      isThreeLine: true,
      trailing: Text(str(r['uptime']), style: Theme.of(context).textTheme.bodySmall),
    );
  }

  Widget _choices(Map<String, String> choices, String selected, ValueChanged<String> onChange) =>
      SizedBox(height: 50, child: ListView(scrollDirection: Axis.horizontal, children: [
        for (final item in choices.entries)
          Padding(
            padding: const EdgeInsetsDirectional.only(end: Gap.sm),
            child: ChoiceChip(
              label: Text(item.value),
              selected: item.key == selected,
              onSelected: (_) {
                onChange(item.key);
                _changed();
              },
            ),
          ),
      ]));

  Widget _header() => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
    if (widget.online) ...[
      const Text('ملخص الموقع قبل البحث'),
      Wrap(spacing: Gap.sm, runSpacing: Gap.sm, children: [
        for (final item in (const {'online':'متصل', 'offline':'غير متصل', 'unknown':'غير معروف', 'isolated':'معزول', 'total':'الإجمالي'}).entries)
          Pill('${item.value} ${str(_stats[item.key])}'),
      ]),
    ] else
      Text("غير متصل ${str(_stats['offline'])} · غير معروف ${str(_stats['unknown'])}"),
    if (_routers.length > 1 || _router.isNotEmpty)
      _choices({'':'كل الراوترات', for (final r in _routers) str(r['id']):str(r['name'])}, _router, (v) => _router = v),
    _choices(
      widget.online ? const {'':'كل المصادر','radius':'RADIUS','mikrotik':'MikroTik'}
          : const {'':'الكل','offline':'غير متصل','unknown':'غير معروف'},
      _filter, (v) => _filter = v,
    ),
    if (_total == 0) const Text('لا توجد نتائج مطابقة للتصفية.') else Text('النتائج المطابقة $_total'),
  ]);

  void _go(int page) {
    _page = page;
    _load();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return Column(children: [
      Padding(
        padding: const EdgeInsets.all(Gap.md),
        child: TextField(
          controller: _search, onChanged: (_) => _changed(), onSubmitted: (_) => _load(),
          textInputAction: TextInputAction.search, maxLength: 191,
          decoration: InputDecoration(
            counterText: '', hintText: 'الاسم أو اسم المستخدم أو الهاتف أو IP',
            prefixIcon: const Icon(Icons.search_rounded),
            suffixIcon: IconButton(icon: const Icon(Icons.clear), tooltip: 'مسح البحث', onPressed: () {
              _search.clear();
              _changed();
            }),
          ),
        ),
      ),
      Expanded(
        child: _loading ? const Center(child: CircularProgressIndicator()) :
          _error != null ? ErrorView(message: _error!, onRetry: _load) : RefreshIndicator(
            onRefresh: _load,
            child: ListView.separated(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(Gap.md),
              itemCount: _rows.length + 1,
              separatorBuilder: (_, __) => const SizedBox(height: Gap.sm),
              itemBuilder: (_, i) => i == 0 ? _header() : _tile(_rows[i - 1]),
            ),
          ),
      ),
      if (!_loading && _error == null && _pages > 1)
        Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
          TextButton(onPressed: _page > 1 ? () => _go(_page - 1) : null, child: const Text('السابق')),
          Text('$_page / $_pages'),
          TextButton(onPressed: _page < _pages ? () => _go(_page + 1) : null, child: const Text('التالي')),
        ]),
    ]);
  }
}
