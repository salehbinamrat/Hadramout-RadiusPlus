import 'package:flutter/material.dart';

import '../../core/widgets/azure.dart';
import '../../core/api/api_client.dart';
import '../../core/theme/app_theme.dart';
import '../../core/ui/helpers.dart';
import '../../core/widgets/state_views.dart';
import '../customers/customers_screen.dart';

/// المتصلون وغير المتصلين حاليًا مع إحصاءات الراوتر.
class NetworkScreen extends StatelessWidget {
  const NetworkScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('الشبكة'),
          bottom: const TabBar(tabs: [Tab(text: 'متصل'), Tab(text: 'غير متصل')]),
        ),
        body: const SafeArea(child: TabBarView(children: [_OnlineTab(), _OfflineTab()])),
      ),
    );
  }
}

/// Loads one endpoint and shows its rows; shared by the three tabs.
abstract class _ListTabState<T extends StatefulWidget> extends State<T> {
  List<Map<String, dynamic>> rows = const [];
  Map<String, dynamic> extra = const {};
  String? error;
  bool loading = true;

  String get path;
  Map<String, dynamic>? get query => null;
  List<Map<String, dynamic>> parse(dynamic res);

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final res = await ApiClient.instance.get(path, query: query);
      if (!mounted) return;
      setState(() {
        rows = parse(res);
        extra = res is Map ? Map<String, dynamic>.from(res) : const {};
        error = null;
        loading = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        error = e.message;
        loading = false;
      });
    }
  }

  Widget header() => const SizedBox.shrink();

  /// Rows after any client-side filter; tabs override this.
  List<Map<String, dynamic>> get visible => rows;
  Widget tile(Map<String, dynamic> r);
  String get emptyText;

  @override
  Widget build(BuildContext context) {
    return DataStateView(
      loading: loading,
      error: error,
      isEmpty: rows.isEmpty,
      emptyIcon: Icons.wifi_tethering,
      emptyMessage: emptyText,
      onRetry: load,
      child: RefreshIndicator(
        onRefresh: load,
        child: ListView.separated(
          padding: const EdgeInsets.all(Gap.page),
          itemCount: visible.length + 1,
          separatorBuilder: (_, __) => const SizedBox(height: Gap.sm),
          itemBuilder: (context, i) => i == 0 ? Padding(padding: const EdgeInsets.only(bottom: Gap.sm), child: header()) : tile(visible[i - 1]),
        ),
      ),
    );
  }
}

class _OnlineTab extends StatefulWidget {
  const _OnlineTab();
  @override
  State<_OnlineTab> createState() => _OnlineTabState();
}

class _OnlineTabState extends _ListTabState<_OnlineTab> {
  String _router = '';
  String _source = '';
  String _search = '';

  List<String> _distinct(String key) => ({for (final r in rows) str(r[key], '')}..remove('')).toList()..sort();

  @override
  List<Map<String, dynamic>> get visible {
    final q = _search.trim().toLowerCase();
    return rows.where((r) {
      if (_router.isNotEmpty && str(r['routerName'], '') != _router) return false;
      if (_source.isNotEmpty && str(r['source'], '') != _source) return false;
      if (q.isEmpty) return true;
      return [r['customerName'], r['username'], r['framedIp']].any((v) => '${v ?? ''}'.toLowerCase().contains(q));
    }).toList();
  }

  Widget _chips(String all, List<String> values, String current, void Function(String) set) {
    if (values.length < 2) return const SizedBox.shrink();
    return SizedBox(
      height: 40,
      child: ListView(scrollDirection: Axis.horizontal, children: [
        for (final v in ['', ...values])
          Padding(
            padding: const EdgeInsets.only(right: Gap.sm),
            child: ChoiceChip(label: Text(v.isEmpty ? all : v), selected: current == v, onSelected: (_) => setState(() => set(v))),
          ),
      ]),
    );
  }
  @override
  String get path => '/api/technician/monitor';
  @override
  List<Map<String, dynamic>> parse(dynamic res) => maps(res is Map ? res['sessions'] : null);
  @override
  String get emptyText => 'لا يوجد مشترك online.';

  Widget _stats() {
    final s = (extra['stats'] as Map?) ?? const {};
    return Wrap(spacing: Gap.sm, runSpacing: Gap.sm, children: [
      Pill('متصل ${str(s['online'], '0')}', color: Colors.green),
      Pill('غير متصل ${str(s['offline'], '0')}', color: Colors.red),
      Pill('غير معروف ${str(s['unknown'], '0')}', color: Colors.grey),
      Pill('معزول ${str(s['isolated'], '0')}', color: Colors.orange),
      Pill('الإجمالي ${str(s['total'], '0')}'),
    ]);
  }

  @override
  Widget header() => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        _stats(),
        const SizedBox(height: Gap.md),
        TextField(
          onChanged: (v) => setState(() => _search = v),
          decoration: const InputDecoration(hintText: 'بحث في اسم, username, أو IP', prefixIcon: Icon(Icons.search_rounded)),
        ),
        const SizedBox(height: Gap.sm),
        _chips('جميع الراوترات', _distinct('routerName'), _router, (v) => _router = v),
        _chips('جميع المصادر', _distinct('source'), _source, (v) => _source = v),
        if (visible.isEmpty && rows.isNotEmpty)
          Padding(padding: const EdgeInsets.only(top: Gap.lg), child: Center(child: Text('لا توجد نتائج مطابقة للتصفية.', style: TextStyle(color: context.colors.onSurfaceVariant)))),
      ]);

  @override
  Widget tile(Map<String, dynamic> r) => CardTile(
        leading: RoleIconTile(icon: Icons.wifi_rounded, color: context.tone(Tone.success), size: 40),
        title: Text(str(r['customerName'], str(r['username'])), style: const TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text('${str(r['username'])} · ${str(r['framedIp'])}\n${str(r['profileName'])} · ${str(r['routerName'])}'),
        isThreeLine: true,
        trailing: Text(str(r['uptime']), style: Theme.of(context).textTheme.bodySmall),
      );
}

class _OfflineTab extends StatefulWidget {
  const _OfflineTab();
  @override
  State<_OfflineTab> createState() => _OfflineTabState();
}

class _OfflineTabState extends _ListTabState<_OfflineTab> {
  @override
  String get path => '/api/technician/offline';
  @override
  Map<String, dynamic>? get query => {'limit': 100};
  @override
  List<Map<String, dynamic>> parse(dynamic res) => maps(res is Map ? res['users'] : null);
  @override
  String get emptyText => 'لا يوجد مشترك offline.';

  @override
  Widget header() {
    final s = (extra['summary'] as Map?) ?? const {};
    return Wrap(spacing: Gap.sm, children: [
      Pill('غير متصل ${str(s['offline'], '0')}', color: Colors.red),
      Pill('غير معروف ${str(s['unknown'], '0')}', color: Colors.grey),
    ]);
  }

  @override
  Widget tile(Map<String, dynamic> r) => CustomerTile(r);
}

