import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/entity_tile.dart';
import '../auth/auth_provider.dart';

typedef _Json = Map<String, dynamic>;

const _kinds = {'AP': 'نقطة وصول', 'CLIENT': 'جهاز طرفي', 'ANTENNA': 'هوائي سلبي'};
const _limit = 25;

class NetworkInventoryScreen extends StatelessWidget {
  const NetworkInventoryScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AuthProvider>().user;
    if (user == null || !user.can('routers.view')) {
      return Scaffold(
        appBar: AppBar(title: const Text('جرد أجهزة الشبكة')),
        body: const Center(child: Text('لا تملك صلاحية عرض الأجهزة.')),
      );
    }
    // A new operator or narrower permission must never inherit the previous rows.
    return _InventoryList(key: ValueKey((user, user.can('customers.view'))));
  }
}

class _InventoryList extends StatefulWidget {
  const _InventoryList({super.key});

  @override
  State<_InventoryList> createState() => _InventoryListState();
}

class _InventoryListState extends State<_InventoryList> {
  final _search = TextEditingController();
  final _scroll = ScrollController();
  Timer? _debounce;
  int _serial = 0;
  int _page = 1;
  int _pages = 1;
  int? _total, _accounts;
  String? _expanded, _error;
  String _router = '', _area = '', _kind = '';
  Map<String, String> _routers = {}, _areas = {};
  List<_Json> _rows = [];

  @override
  void initState() {
    super.initState();
    _load(1);
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _scroll.dispose();
    _search.dispose();
    super.dispose();
  }

  Future<void> _load(int page, {bool delayed = false}) async {
    _debounce?.cancel();
    final request = ++_serial;
    if (_scroll.hasClients) _scroll.jumpTo(0);
    setState(() {
      _page = page;
      _expanded = _error = null;
      _total = _accounts = null;
      _rows = [];
    });
    if (delayed) {
      _debounce = Timer(const Duration(milliseconds: 350), () => _load(1));
      return;
    }
    try {
      final response = await ApiClient.instance.get('/api/network/inventory', query: {
        'page': page, 'limit': _limit,
        if (_search.text.trim().isNotEmpty) 'q': _search.text.trim(),
        if (_kind.isNotEmpty) 'kind': _kind,
        if (_router.isNotEmpty) 'routerId': _router,
        if (_area.isNotEmpty) 'areaId': _area,
      });
      if (!mounted || request != _serial) return;
      if (response is! _Json || response['success'] != true) throw const FormatException();
      final pages = response['totalPages'] as int;
      final total = response['total'] as int;
      if (total < 0 || pages != (total / _limit).ceil()) throw const FormatException();
      if (page > 1 && page > pages) {
        await _load(pages > 0 ? pages : 1);
        return;
      }
      final devices = List<_Json>.from(response['devices'] as List);
      final expected = (total - (page - 1) * _limit).clamp(0, _limit);
      if (response['page'] != page || devices.length != expected ||
          devices.map((d) => d['id']).toSet().length != devices.length) {
        throw const FormatException();
      }
      for (final device in devices) {
        if (device['id'] is! String || device['assetTag'] is! String || !_kinds.containsKey(device['kind']) ||
            (_router.isNotEmpty && device['routerId'] != _router) ||
            (_area.isNotEmpty && device['areaId'] != _area) ||
            (_kind.isNotEmpty && device['kind'] != _kind)) {
          throw const FormatException();
        }
      }
      Map<String, String> options(String key) => {
        for (final item in List<_Json>.from(response[key] as List)) (item['id'] as String): item['name'] as String,
      };
      final routers = options('routers'), areas = options('areas');
      final canLink = response['canLink'] == true && context.read<AuthProvider>().user?.can('customers.view') == true;
      final accounts = canLink ? response['linkedAccounts'] as int? : null;
      setState(() {
        _routers = routers;
        _areas = areas;
        _pages = pages;
        _total = total;
        _accounts = accounts;
        _rows = devices;
      });
    } catch (e) {
      if (!mounted || request != _serial) return;
      setState(() {
        if (e is ApiException && (e.statusCode == 403 || e.statusCode == 401)) {
          _routers = {};
          _areas = {};
        }
        _error = e is ApiException ? e.message : 'تعذّر التحقق من بيانات الجرد. أعد المحاولة.';
      });
    }
  }

  Widget _filter(String label, String value, Map<String, String> options, ValueChanged<String> change) {
    return Expanded(
      child: PopupMenuButton<String>(
        tooltip: label,
        initialValue: value,
        onSelected: (v) {
          if (v == value) return;
          change(v);
          _load(1);
        },
        itemBuilder: (_) => [
          const PopupMenuItem(value: '', child: Text('الكل')),
          for (final entry in options.entries) PopupMenuItem(value: entry.key, child: Text(entry.value)),
        ],
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: Gap.sm),
          constraints: const BoxConstraints(minHeight: 48),
          decoration: BoxDecoration(
            color: value.isEmpty ? context.colors.surfaceContainerHighest : context.colors.primaryContainer,
            borderRadius: BorderRadius.circular(AppTheme.radiusControl),
          ),
          child: Row(children: [
            Expanded(child: Text(value.isEmpty ? label : options[value] ?? 'غير متاح', maxLines: 1, overflow: TextOverflow.ellipsis)),
            const Icon(Icons.expand_more_rounded, size: 18),
          ]),
        ),
      ),
    );
  }

  void _reset() {
    _search.clear();
    _kind = _router = _area = '';
    _load(1);
  }

  Widget _header() {
    final filtered = _search.text.isNotEmpty || _router.isNotEmpty || _area.isNotEmpty || _kind.isNotEmpty;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      TextField(
        controller: _search,
        textInputAction: TextInputAction.search,
        maxLength: 100,
        onChanged: (_) => _load(1, delayed: true),
        onSubmitted: (_) => _load(1),
        decoration: InputDecoration(
          hintText: 'بحث بالاسم أو الرمز أو المنفذ',
          counterText: '',
          prefixIcon: const Icon(Icons.search_rounded),
          suffixIcon: filtered ? IconButton(onPressed: _reset, tooltip: 'مسح البحث والمرشحات', icon: const Icon(Icons.clear_rounded)) : null,
        ),
      ),
      const SizedBox(height: Gap.sm),
      Row(children: [
        _filter('الراوتر', _router, _routers, (v) => _router = v),
        const SizedBox(width: Gap.xs),
        _filter('المنطقة', _area, _areas, (v) => _area = v),
        const SizedBox(width: Gap.xs),
        _filter('النوع', _kind, _kinds, (v) => _kind = v),
      ]),
      const SizedBox(height: Gap.md),
      if (_error != null) ...[
        Text(_error!, textAlign: TextAlign.center),
        OutlinedButton.icon(onPressed: () => _load(_page), icon: const Icon(Icons.refresh_rounded), label: const Text('إعادة المحاولة')),
      ] else if (_total == null)
        const LinearProgressIndicator()
      else ...[
        Wrap(spacing: Gap.lg, runSpacing: Gap.xs, children: [
          Text('الأجهزة المسجلة · $_total', style: const TextStyle(fontWeight: FontWeight.w700)),
          if (_accounts != null) Text('الحسابات الفريدة · $_accounts'),
        ]),
        const SizedBox(height: Gap.xs),
        Text('الأعداد تخص نتائج الجرد ولا تعبّر عن الجلسات الحية.', style: TextStyle(fontSize: 12, color: context.colors.onSurfaceVariant)),
        if (_rows.isEmpty)
          Padding(
            padding: const EdgeInsets.all(Gap.xl),
            child: Text(filtered ? 'لا توجد أجهزة تطابق المرشحات.' : 'لا توجد أجهزة مسجلة.', textAlign: TextAlign.center),
          ),
      ],
    ]);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('جرد أجهزة الشبكة'),
        actions: [IconButton(tooltip: 'تحديث الجرد', onPressed: () => _load(_page), icon: const Icon(Icons.refresh_rounded))],
      ),
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: () => _load(_page),
          child: ListView.separated(
            controller: _scroll,
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.all(Gap.page),
            itemCount: _rows.length + 1,
            separatorBuilder: (_, _) => const SizedBox(height: Gap.sm),
            itemBuilder: (_, index) {
              if (index == 0) return _header();
              final device = _rows[index - 1];
              final id = device['id'] as String;
              return _DeviceTile(
                key: ValueKey(id), device: device, showAccount: _accounts != null, expanded: _expanded == id,
                onTap: () => setState(() => _expanded = _expanded == id ? null : id),
              );
            },
          ),
        ),
      ),
      bottomNavigationBar: _total == null || _pages <= 1 ? null : SafeArea(
        child: Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
          IconButton(tooltip: 'الصفحة السابقة', onPressed: _page > 1 ? () => _load(_page - 1) : null, icon: const Icon(Icons.arrow_back_rounded)),
          Flexible(child: Text('صفحة $_page من $_pages')),
          IconButton(tooltip: 'الصفحة التالية', onPressed: _page < _pages ? () => _load(_page + 1) : null, icon: const Icon(Icons.arrow_forward_rounded)),
        ]),
      ),
    );
  }
}

class _DeviceTile extends StatelessWidget {
  const _DeviceTile({
    super.key,
    required this.device,
    required this.showAccount,
    required this.expanded,
    required this.onTap,
  });

  final _Json device;
  final bool showAccount;
  final bool expanded;
  final VoidCallback onTap;

  String _measurement(Object? value, [String unit = '']) =>
      value is num && value.isFinite ? '$value$unit' : 'غير متاح';

  @override
  Widget build(BuildContext context) {
    final kind = device['kind'];
    final passive = kind == 'ANTENNA';
    final reading = !passive && device['reading'] is _Json ? device['reading'] as _Json : null;
    final observed = formatDateTimeOrNull(dateOf(reading, 'observedAt'));
    final source = reading?['source'] == 'MANUAL' ? 'إدخال يدوي' : 'مصدر غير محدد';
    final (status, tone) = switch (reading?['status']) {
      'ONLINE' => ('متصل', Tone.success),
      'OFFLINE' => ('غير متصل', Tone.danger),
      'UNKNOWN' => ('غير معلوم', Tone.warning),
      _ => (passive ? 'سلبي' : 'لا توجد قراءة', Tone.neutral),
    };
    final title = str(device, 'name') ?? device['assetTag'].toString();
    final tag = str(device, 'assetTag');
    final icon = switch (kind) {
      'AP' => Icons.wifi_rounded,
      'CLIENT' => Icons.devices_rounded,
      _ => Icons.settings_input_antenna_rounded,
    };
    return EntityTile(
      icon: icon,
      tone: tone,
      title: title,
      subtitle: '$tag · ${_kinds[kind]}',
      meta: '${device['routerName']} · ${device['port']} · ${device['areaName']}',
      trailing: StatusPill(label: status, tone: tone),
      onTap: onTap,
      footer: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (passive)
          const Text('هوائي سلبي بلا قياس اتصال.')
        else if (reading != null)
          Text(
            observed == null ? '$source · وقت القراءة غير متاح' : '$source · $observed بتوقيت عدن',
            style: TextStyle(color: context.colors.onSurfaceVariant),
          ),
        if (expanded) ...[
          DetailSection(title: 'بيانات الجهاز', rows: [
            InfoRow('اسم الجهاز', title),
            InfoRow('رمز الجهاز', tag, copyable: true),
            InfoRow('نوع الجهاز', _kinds[kind]),
            InfoRow('الراوتر', str(device, 'routerName')),
            InfoRow('المنطقة', str(device, 'areaName')),
            InfoRow('المنفذ', str(device, 'port')),
            InfoRow('الوصلة', str(device, 'linkType')),
            InfoRow('السعة', _measurement(device['capacityMbps'], ' Mbps')),
            if (kind == 'CLIENT') InfoRow('نقطة الوصول', str(device, 'apTag') ?? 'غير مرتبطة'),
            if (kind == 'CLIENT' && showAccount) InfoRow('حساب المشترك', str(device, 'customerUsername') ?? 'غير مرتبط'),
          ]),
          if (!passive)
            DetailSection(title: 'آخر قراءة مسجّلة بتوقيت عدن', rows: [
              InfoRow('الحالة', status),
              InfoRow('المصدر', reading == null ? 'غير متاح' : source),
              InfoRow('وقت القراءة', observed ?? 'غير متاح'),
              InfoRow('آخر ظهور مؤكّد', formatDateTimeOrNull(dateOf(device, 'lastSeenAt')) ?? 'غير متاح'),
              InfoRow('التردد', _measurement(reading?['frequencyMHz'], ' MHz')),
              InfoRow('قوّة الإشارة', _measurement(reading?['signalDbm'], ' dBm')),
              InfoRow('المتصلون', _measurement(reading?['connectedClients'])),
            ]),
        ],
        TextButton.icon(
          onPressed: onTap,
          icon: Icon(expanded ? Icons.expand_less_rounded : Icons.expand_more_rounded),
          label: Text(expanded ? 'إخفاء التفاصيل' : 'تفاصيل الجهاز'),
        ),
      ]),
    );
  }
}
