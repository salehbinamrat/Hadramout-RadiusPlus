import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/entity_tile.dart';
import '../auth/auth_provider.dart';
import 'starlink_readings.dart';

const _path = '/api/network/starlink';

class StarlinkScreen extends StatelessWidget {
  const StarlinkScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AuthProvider>().user;
    if (user == null || !user.can('network.view')) {
      return Scaffold(
        appBar: AppBar(title: const Text('ستارلينك')),
        body: const Center(child: Text('لا تملك صلاحية عرض أجهزة ستارلينك.')),
      );
    }
    final edit = user.can('network.edit');
    return _Terminals(key: ValueKey((user, edit)), edit: edit);
  }
}

class _Terminals extends StatefulWidget {
  const _Terminals({super.key, required this.edit});
  final bool edit;

  @override
  State<_Terminals> createState() => _TerminalsState();
}

class _TerminalsState extends State<_Terminals> {
  final _search = TextEditingController();
  final _scroll = ScrollController();
  Timer? _timer;
  String? _id, _error;
  int _request = 0, _page = 1;
  DishPage? _data;
  DishOutcome? _outcome;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _timer?.cancel();
    _scroll.dispose();
    _search.dispose();
    super.dispose();
  }

  Future<void> _load({int? page, bool debounce = false, String? action}) async {
    _timer?.cancel();
    final selected = _id;
    final initial = _data;
    final old = initial?.find(selected);
    if (action != null && (old == null || initial == null || !widget.edit || !initial.canEdit ||
        !initial.reachableRoute(old) || (action == 'diagnostics' && (!initial.verifiedRoute(old) || !initial.toolsReady)))) {
      return;
    }
    final sequence = ++_request;
    final target = page ?? _page;
    if (_scroll.hasClients) _scroll.jumpTo(0);
    setState(() {
      _page = target;
      _data = null;
      _error = null;
      _outcome = null;
    });
    if (debounce) {
      _timer = Timer(const Duration(milliseconds: 350), () => _load(page: 1));
      return;
    }
    try {
      DishRow? result;
      DishOutcome? notice;
      if (action != null && old != null) {
        try {
          final response = await ApiClient.instance.patch(_path, data: {
            'id': old['id'], 'updatedAt': old['updatedAt'], 'action': action,
          });
          if (response is DishRow) {
            result = response;
          } else {
            notice = rejectedReading;
          }
        } on ApiException catch (e) {
          if (e.statusCode == 401 || e.statusCode == 403) rethrow;
          notice = e.statusCode == 409 ? rejectedReading : (message: e.message, hideHistory: true);
        }
        if (!mounted || _request != sequence) return;
      }

      // Always reacquire the permitted binding, including after a conflict.
      final json = await ApiClient.instance.get(_path, query: {
        'page': target, if (_search.text.trim().isNotEmpty) 'q': _search.text.trim(),
      });
      if (!mounted || _request != sequence) return;
      final data = DishPage.parse(json, target);
      if (target > 1 && target > data.pages) {
        _id = null;
        await _load(page: data.pages == 0 ? 1 : data.pages);
        return;
      }
      if (selected != null && data.find(selected) == null) {
        _id = null;
        notice = (message: 'لم يعد الصحن ضمن النتائج المتاحة. أعد اختياره من السجل.', hideHistory: true);
      } else if (action != null && old != null && result != null) {
        notice = initial?.configuration['source'] == data.configuration['source']
            ? verifyDishResult(old, data, action, result)
            : rejectedReading;
      }
      setState(() {
        _data = data;
        _outcome = notice;
      });
    } catch (e) {
      if (!mounted || _request != sequence) return;
      setState(() => _error = e is ApiException ? e.message : 'تعذّر التحقق من سجل ستارلينك.');
    }
  }

  void _select(String? id) {
    FocusScope.of(context).unfocus();
    _id = id;
    _load();
  }

  Widget _notice(String text) => Card(
    color: context.colors.secondaryContainer,
    child: Padding(
      padding: const EdgeInsets.all(Gap.md),
      child: Text(text, style: TextStyle(color: context.colors.onSecondaryContainer)),
    ),
  );

  List<Widget> _inventory(DishPage data) => [
    Text('عدد الصحون · ${data.total}', style: Theme.of(context).textTheme.titleMedium),
    if (data.terminals.isEmpty) const Text('لا توجد أجهزة مطابقة.'),
    for (final t in data.terminals)
      EntityTile(
        key: ValueKey(t['id']),
        icon: Icons.satellite_alt_rounded,
        tone: linkedDish(t) ? Tone.primary : Tone.warning,
        title: t['name'] as String,
        subtitle: str(t,'site'),
        meta: linkedDish(t) ? '${t['routerName']} · ${t['wanPort']}' : 'ربط الموقع والراوتر غير مكتمل',
        trailing: StatusPill(
          label: data.verifiedRoute(t) ? 'مهيّأ' : 'يحتاج ضبطًا',
          tone: data.verifiedRoute(t) ? Tone.primary : Tone.warning,
        ),
        onTap: () => _select(t['id'] as String),
      ),
  ];

  List<Widget> _details(DishPage data, DishRow t) {
    final linked = linkedDish(t);
    final showHistory = _outcome?.hideHistory != true;
    final history = data.history(t);
    return [
      DetailHeader(icon: Icons.satellite_alt_rounded, tone: Tone.primary, title: t['name'] as String, subtitle: str(t,'site')),
      if (!linked) _notice('الربط غير مكتمل. يلزم تحديد الراوتر والمنطقة ومنفذ WAN قبل الفحص.'),
      const Text('فحص منفذ الإدارة يقيس الوصول إلى الصحن فقط. جودة خدمة الإنترنت غير مقاسة.'),
      if (widget.edit && data.canEdit && data.reachableRoute(t))
        Wrap(spacing: Gap.sm, runSpacing: Gap.xs, children: [
          OutlinedButton.icon(
            onPressed: () => _load(action: 'reachability'),
            icon: const Icon(Icons.settings_ethernet_rounded),
            label: const Text('فحص الوصول'),
          ),
          if (data.verifiedRoute(t) && data.toolsReady)
            FilledButton.icon(
              onPressed: () => _load(action: 'diagnostics'),
              icon: const Icon(Icons.monitor_heart_outlined),
              label: const Text('قراءة التشخيص'),
            ),
        ]),
      if (linked && !data.toolsReady) _notice('أدوات التشخيص غير مكتملة على الخادم.'),
      DetailSection(title: 'ربط الصحن', rows: [
        InfoRow('الموقع', str(t,'site')),
        InfoRow('رقم الطقم', str(t,'kitNumber') ?? 'غير متاح'),
        InfoRow('الراوتر', str(t,'routerName') ?? 'غير مربوط'),
        InfoRow('المنطقة', str(t,'areaName') ?? 'غير محددة'),
        InfoRow('منفذ WAN', str(t,'wanPort') ?? 'غير محدد'),
        InfoRow('مسار الاتصال', data.reachableRoute(t) ? 'مهيّأ' : 'غير مهيّأ'),
        InfoRow('هوية الصحن', data.verifiedRoute(t) ? 'مضبوطة' : 'غير مؤكدة'),
        InfoRow('تحديث السجل', formatDateTimeOrNull(dateOf(t,'updatedAt'))),
      ]),
      const Text('آخر القراءات الموثّقة بتوقيت عدن', style: TextStyle(fontWeight: FontWeight.w700)),
      if (!showHistory)
        const Text('حدّث السجل للتحقق من القراءات المتاحة للربط الحالي.')
      else if (history.isEmpty)
        const Text('لا توجد قراءة موثّقة متاحة لهذا الربط.')
      else ...[
        const Text('هذا سجل فحوص سابقة. لا توجد مراقبة مستمرة.'),
        for (final reading in history) _reading(reading),
      ],
    ];
  }

  Widget _reading(DishRow reading) {
    final diagnostics = reading['diagnostics'] as DishRow;
    return DetailSection(
      title: formatDateTimeOrNull(dateOf(reading,'checkedAt')),
      rows: [
        InfoRow('التنبيهات', dishAlerts(diagnostics['activeAlerts'])),
        InfoRow('التعافي', dishAlerts(reading['recoveredAlerts'], recovered: true)),
        InfoRow('قيود الخدمة', dishRestriction(str(diagnostics,'disablementCode'))),
        InfoRow('نسخة الجهاز', str(diagnostics,'hardwareVersion')),
        InfoRow('نسخة البرنامج', str(diagnostics,'softwareVersion')),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    final selected = data?.find(_id);
    final listing = _id == null;
    final children = <Widget>[
      if (listing)
        TextField(
          controller: _search, textInputAction: TextInputAction.search, maxLength: 100,
          decoration: const InputDecoration(prefixIcon: Icon(Icons.search_rounded), hintText: 'بحث باسم الصحن أو الموقع أو رقم الطقم', counterText: ''),
          onChanged: (_) => _load(page: 1, debounce: true),
          onSubmitted: (_) => _load(page: 1),
        ),
      if (_error != null) ...[
        Text(_error!),
        OutlinedButton(onPressed: () => _load(), child: const Text('إعادة المحاولة')),
      ] else if (data == null)
        const LinearProgressIndicator()
      else ...[
        Text('مصدر الإعدادات · ${data.source}', style: TextStyle(color: context.colors.onSurfaceVariant)),
        if (data.warning != null) _notice(data.warning!),
        if (_outcome != null) _notice(_outcome!.message),
        if (selected == null) ..._inventory(data) else ..._details(data, selected),
      ],
    ];
    return PopScope(
      canPop: listing,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && !listing) _select(null);
      },
      child: Scaffold(
        appBar: AppBar(
          leading: listing ? null : BackButton(onPressed: () => _select(null)),
          title: Text(listing ? 'ستارلينك' : 'تفاصيل الصحن'),
          actions: [IconButton(tooltip: 'تحديث السجل', onPressed: () => _load(), icon: const Icon(Icons.refresh_rounded))],
        ),
        body: SafeArea(child: RefreshIndicator(
          onRefresh: () => _load(),
          child: ListView.separated(
            controller: _scroll,
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.all(Gap.page),
            itemCount: children.length,
            itemBuilder: (_, index) => children[index],
            separatorBuilder: (_, _) => const SizedBox(height: Gap.sm),
          ),
        )),
        bottomNavigationBar: !listing || data == null || data.pages <= 1 ? null : SafeArea(
          child: Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
            IconButton(tooltip: 'الصفحة السابقة', onPressed: data.page > 1 ? () => _load(page: data.page - 1) : null, icon: const Icon(Icons.arrow_back_rounded)),
            Flexible(child: Text('صفحة ${data.page} من ${data.pages}')),
            IconButton(tooltip: 'الصفحة التالية', onPressed: data.page < data.pages ? () => _load(page: data.page + 1) : null, icon: const Icon(Icons.arrow_forward_rounded)),
          ]),
        ),
      ),
    );
  }
}
