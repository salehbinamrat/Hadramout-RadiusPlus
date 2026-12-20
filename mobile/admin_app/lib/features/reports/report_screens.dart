import 'dart:io';

import 'package:flutter/material.dart';
import 'package:intl/intl.dart' hide TextDirection;
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

import '../../core/api/api_client.dart';
import '../../core/crud/crud_list_screen.dart';
import '../../core/files.dart';
import '../../core/formatters.dart';
import '../../core/forms/field_spec.dart';
import '../../core/forms/form_screen.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/widgets/state_views.dart';
import '../pppoe/pppoe_detail_screen.dart';
import '../../core/guides/guides.dart';

final _api = ApiClient.instance;
final _ymd = DateFormat('yyyy-MM-dd');
final _ym = DateFormat('yyyy-MM');
final _rangeLabel = DateFormat('d MMM yyyy', 'ar');

List<Json> _list(dynamic v) => v is List ? v.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList() : const [];

/// The summary block every report opens with: one figure that answers the
/// screen's question, then the supporting numbers in a row beneath it.
class _Summary extends StatelessWidget {
  const _Summary({required this.label, required this.value, this.caption, this.figures = const []});
  final String label;
  final String value;
  final String? caption;
  final List<(String, String, Tone?)> figures;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(Gap.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (caption != null) ...[
              Text(caption!, style: TextStyle(fontSize: 12.5, color: context.colors.onSurfaceVariant)),
              const SizedBox(height: Gap.sm),
            ],
            LabeledFigure(label: label, value: value, valueSize: 24),
            if (figures.isNotEmpty) ...[
              const SizedBox(height: Gap.md),
              const Divider(),
              const SizedBox(height: Gap.md),
              Wrap(
                spacing: Gap.lg,
                runSpacing: Gap.md,
                children: [
                  for (final (l, v, tone) in figures)
                    SizedBox(
                      width: 140,
                      child: LabeledFigure(label: l, value: v, valueSize: 15, color: tone == null ? null : context.tone(tone)),
                    ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _EmptyRow extends StatelessWidget {
  const _EmptyRow(this.message);
  final String message;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: Gap.xl, horizontal: Gap.lg),
    child: Text(message, textAlign: TextAlign.center, style: TextStyle(color: context.colors.onSurfaceVariant)),
  );
}

/// Filter menu in the app bar; the icon takes the primary colour while a
/// non-default value is active so a filtered list never passes as complete.
Widget _filterMenu(
  BuildContext context, {
  required String tooltip,
  required String? selected,
  required List<(String, String)> options,
  required ValueChanged<String> onSelected,
  IconData icon = Icons.filter_list_rounded,
}) {
  return PopupMenuButton<String>(
    tooltip: tooltip,
    icon: Icon(icon, color: selected == options.first.$1 ? null : context.colors.primary),
    onSelected: onSelected,
    itemBuilder: (_) => [for (final (v, l) in options) CheckedPopupMenuItem(value: v, checked: v == selected, child: Text(l))],
  );
}

// ---------------------------------------------------------------------------
// Laporan (web /admin/laporan)
// ---------------------------------------------------------------------------

/// Display a page and export the complete filtered report from the same snapshot.
class LaporanScreen extends StatefulWidget {
  const LaporanScreen({super.key});

  @override
  State<LaporanScreen> createState() => _LaporanScreenState();
}

class _LaporanScreenState extends State<LaporanScreen> {
  static const _types = [('invoice', 'الفاتورة'), ('payment', 'الدفع'), ('customer', 'مشتركون جدد'), ('profile', 'حسب الباقة'), ('installer', 'حسب الفني')];
  static const _invoiceStatus = [('all', 'جميع الحالات'), ('paid', 'مدفوع'), ('pending', 'معلّقة'), ('overdue', 'متأخرة'), ('cancelled', 'ملغى')];
  static const _paymentStatus = [('completed', 'التسويات المكتملة'), ('all', 'كل محاولات الدفع')];
  static const _customerStatus = [('all', 'جميع الحالات'), ('active', 'نشط'), ('isolated', 'معزول'), ('stopped', 'متوقف'), ('expired', 'منتهي')];

  String _type = 'invoice';
  String _status = 'all';
  String _period = 'month';
  DateTimeRange? _custom;
  List<Json> _rows = [];
  Json? _summary;
  bool _loading = true;
  String? _error;
  bool _exporting = false;
  int _request = 0;
  int _page = 1;
  int _pages = 0;
  String? _snapshot;
  late DateTimeRange _loadedRange;

  DateTime get _today {
    final aden = DateTime.now().toUtc().add(const Duration(hours: 3));
    return DateTime(aden.year, aden.month, aden.day);
  }

  DateTimeRange get _range {
    final now = _today;
    return switch (_period) {
      'lastMonth' => DateTimeRange(start: DateTime(now.year, now.month - 1, 1), end: DateTime(now.year, now.month, 0)),
      'quarter' => DateTimeRange(start: DateTime(now.year, now.month - 2, 1), end: now),
      'custom' => _custom ?? DateTimeRange(start: DateTime(now.year, now.month, 1), end: now),
      _ => DateTimeRange(start: DateTime(now.year, now.month, 1), end: now),
    };
  }

  @override
  void initState() {
    super.initState();
    _api.uploads.addListener(_clearSession);
    _load();
  }

  @override
  void dispose() {
    _api.uploads.removeListener(_clearSession);
    super.dispose();
  }

  void _clearSession() {
    setState(() {
      _request++;
      _snapshot = null;
      _rows = [];
      _summary = null;
      _pages = 0;
      _loading = false;
      _exporting = false;
      _error = 'تغيّرت الجلسة. أعد تحميل التقرير.';
    });
  }

  Future<Json> _readPage(int page, int limit, String? snapshot) async {
    final r = _loadedRange;
    final type = _type;
    final expectedTotal = _summary?['total'];
    final res = await _api.get('/api/admin/laporan', query: {
      'type': type, 'status': _status, 'dateFrom': formatDate(r.start), 'dateTo': formatDate(r.end),
      'page': page, 'limit': limit, if (snapshot != null) 'snapshot': snapshot,
    });
    if (res is! Json || res['type'] != type || res['success'] != true || res['rows'] is! List) {
      throw ApiException('استجابة التقرير غير صالحة.');
    }
    final meta = mapOf(res, 'meta');
    final total = meta?['total'];
    if (meta == null || total is! int || total < 0 || meta['page'] != page || meta['limit'] != limit ||
        meta['truncated'] != false || str(meta, 'snapshot') == null || meta['totalPages'] != (total / limit).ceil() ||
        meta['hasMore'] != (page * limit < total) || mapOf(res, 'summary')?['total'] != total ||
        (snapshot != null && (snapshot != meta['snapshot'] || expectedTotal != total)) ||
        _list(res['rows']).length != (total - (page - 1) * limit).clamp(0, limit)) {
      throw ApiException('لم تكتمل بيانات التقرير. حدّث التقرير ثم أعد المحاولة.');
    }
    final summary = mapOf(res, 'summary')!;
    if (type == 'payment' &&
        (summary['collectedAmount'] is! int || summary['internalAmount'] is! int ||
            summary['settledAmount'] != numOf(summary, 'collectedAmount') + numOf(summary, 'internalAmount'))) {
      throw ApiException('تعذّر مطابقة المقبوض الخارجي مع التسويات. حدّث التقرير وأعد المحاولة.');
    }
    return res;
  }

  Future<void> _load({int? page}) async {
    final request = ++_request;
    final target = page ?? 1;
    setState(() {
      _loading = true;
      _error = null;
      if (page == null) {
        _loadedRange = _range;
        _snapshot = null;
        _pages = 0;
      }
    });
    try {
      final res = await _readPage(target, 100, _snapshot);
      if (!mounted || request != _request) return;
      final meta = mapOf(res, 'meta')!;
      _rows = _list(res['rows']);
      _summary = mapOf(res, 'summary');
      _page = target;
      _pages = meta['totalPages'] as int;
      _snapshot = meta['snapshot'] as String;
    } catch (e) {
      if (mounted && request == _request) {
        _error = e is ApiException ? e.message : 'تعذّر تحميل التقرير.';
      }
    } finally {
      if (mounted && request == _request) setState(() => _loading = false);
    }
  }

  void _reset(VoidCallback change) {
    setState(() {
      change();
      _rows = [];
      _summary = null;
    });
    _load();
  }

  Future<void> _pickPeriod(String v) async {
    if (v != 'custom') return _reset(() => _period = v);
    final now = _today;
    final picked = await showDateRangePicker(
      context: context,
      firstDate: DateTime(now.year - 5),
      lastDate: now,
      initialDateRange: _custom ?? _range,
      helpText: 'نطاق التقرير',
    );
    if (mounted && picked != null) {
      _reset(() {
        _period = 'custom';
        _custom = picked;
      });
    }
  }

  Future<void> _exportCsv() async {
    final snapshot = _snapshot;
    if (_rows.isEmpty || snapshot == null) return showToast(context, 'لا توجد صفوف للتصدير.');
    final request = _request;
    final headers = _rows.first.keys.toList();
    final r = _loadedRange;
    final name = 'laporan-$_type-${formatDate(r.start)}_${formatDate(r.end)}.csv';
    final total = numOf(_summary, 'total').toInt();
    String cell(Object? v) {
      var value = '${v ?? ''}';
      if (v is String && RegExp(r'^\s*[=+@-]').hasMatch(value)) value = "'$value";
      return '"${value.replaceAll('"', '""')}"';
    }

    setState(() => _exporting = true);
    try {
      final dir = await (await getTemporaryDirectory()).createTemp('report-');
      final file = File('${dir.path}/$name');
      var complete = false;
      try {
        await file.writeAsString('\uFEFF${headers.map(cell).join(',')}\r\n');
        const limit = 1000;
        for (var page = 1; (page - 1) * limit < total; page++) {
          if (!mounted || request != _request) return;
          final res = await _readPage(page, limit, snapshot);
          if (!mounted || request != _request) return;
          final csv = StringBuffer();
          for (final row in _list(res['rows'])) {
            csv.write(headers.map((h) => cell(row[h])).join(','));
            csv.write('\r\n');
          }
          await file.writeAsString(csv.toString(), mode: FileMode.append);
        }
        if (!mounted || request != _request) return;
        await Share.shareXFiles([XFile(file.path)], subject: name);
        complete = true;
      } finally {
        if (!complete) await dir.delete(recursive: true);
      }
    } catch (e) {
      if (mounted && request == _request) {
        showToast(context, e is ApiException ? e.message : 'تعذّر تصدير التقرير بالكامل.');
      }
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
  }

  Tone _statusTone(String? s) => switch (s?.toUpperCase()) {
    'PAID' || 'ACTIVE' || 'COMPLETED' || 'SUCCESS' => Tone.success,
    'PENDING' || 'ISOLATED' => Tone.warning,
    'OVERDUE' || 'EXPIRED' || 'FAILED' => Tone.danger,
    _ => Tone.neutral,
  };

  String _statusLabel(String? s) => switch (s?.toUpperCase()) {
    'PAID' => 'مدفوع',
    'PENDING' => 'معلّقة',
    'OVERDUE' => 'متأخرة',
    'CANCELLED' => 'إلغاء',
    'ACTIVE' => 'نشط',
    'ISOLATED' => 'معزول',
    'STOP' || 'STOPPED' => 'متوقف',
    'EXPIRED' => 'منتهية الصلاحية',
    'SUCCESS' || 'COMPLETED' => 'ناجح',
    'REVERSED' => 'معكوس',
    'FAILED' => 'فاشلة',
    _ => s ?? '-',
  };

  Widget? _header() {
    final s = _summary;
    if (s == null) return null;
    final r = _loadedRange;
    final caption = '${_rangeLabel.format(r.start)} إلى ${_rangeLabel.format(r.end)}';
    return switch (_type) {
      'invoice' => _Summary(
        caption: caption,
        label: 'مدفوعة',
        value: formatCurrency(numOf(s, 'paidAmount')),
        figures: [
          ('إجمالي الفواتير', formatCurrency(numOf(s, 'totalAmount')), null),
          ('الفاتورة', '${numOf(s, 'total')}', null),
          ('مدفوع', '${numOf(s, 'paid')}', Tone.success),
          ('معلّقة', '${numOf(s, 'pending')}', Tone.warning),
          ('متأخرة', '${numOf(s, 'overdue')}', Tone.danger),
        ],
      ),
      'payment' => _Summary(
        caption: 'تاريخ الدفع بتوقيت عدن · $caption',
        label: 'المقبوض الخارجي',
        value: formatCurrency(numOf(s, 'collectedAmount')),
        figures: [
          ('التسويات الداخلية', formatCurrency(numOf(s, 'internalAmount')), null),
          ('إجمالي التسويات', formatCurrency(numOf(s, 'settledAmount')), null),
          (_status == 'all' ? 'كل محاولات الدفع' : 'عدد التسويات', '${numOf(s, 'total')}', null),
        ],
      ),
      'customer' => _Summary(
        caption: caption,
        label: 'المشتركون المسجلون',
        value: '${numOf(s, 'total')}',
        figures: [
          ('نشط', '${numOf(s, 'active')}', Tone.success),
          ('معزول', '${numOf(s, 'isolated')}', Tone.warning),
          ('متوقف', '${numOf(s, 'stopped')}', null),
          ('منتهية الصلاحية', '${numOf(s, 'expired')}', Tone.danger),
        ],
      ),
      _ => _Summary(
        caption: 'تاريخ إصدار الفاتورة · $caption',
        label: 'قيمة الفواتير المدفوعة',
        value: formatCurrency(numOf(s, 'paidAmount')),
        figures: [
          ('إجمالي غير المدفوع', formatCurrency(numOf(s, 'outstandingAmount')), null),
          ('معلّقة', formatCurrency(numOf(s, 'pendingAmount')), Tone.warning),
          ('متأخرة', formatCurrency(numOf(s, 'overdueAmount')), Tone.danger),
          (_type == 'profile' ? 'الباقات' : 'الفنيون', '${numOf(s, 'total')}', null),
        ],
      ),
    };
  }

  Widget _tile(Json r) {
    String? v(String k) => r[k] == null || r[k] == '-' ? null : '${r[k]}';
    final status = v('Status');
    final pill = status == null ? null : StatusPill(label: _statusLabel(status), tone: _statusTone(status));
    final (title, subtitle, meta, amount, icon) = switch (_type) {
      'invoice' => (v('اسم المشترك'), [v('رقم الفاتورة'), v('النوع')].whereType<String>().join(' · '), v('تاريخ الاستحقاق') == null ? null : 'الاستحقاق ${v('تاريخ الاستحقاق')}', v('المبلغ (ر.ي)'), Icons.receipt_long_rounded),
      'payment' => (v('اسم المشترك'), [v('نوع الحركة'), v('رقم الفاتورة'), v('طريقة الدفع')].whereType<String>().join(' · '), v('تاريخ الدفع'), v('المبلغ (ر.ي)'), Icons.payments_rounded),
      'customer' => (v('الاسم'), [v('اسم المستخدم'), v('الباقة')].whereType<String>().join(' · '), v('تاريخ التسجيل') == null ? null : 'مسجل في ${v('تاريخ التسجيل')}', null, Icons.person_rounded),
      _ => (
        _type == 'installer' ? v('الفني المركّب') : [v('الباقة'), v('السعر (ر.ي)')].whereType<String>().join(' · '),
        '${v('عدد المشتركين') ?? 0} مشترك · ${v('مدفوع') ?? 0} من ${v('إجمالي الفواتير') ?? 0} فاتورة مدفوعة',
        'معلّقة ${v('المعلّقة (ر.ي)')} · متأخرة ${v('المتأخرات (ر.ي)')}',
        v('الإيرادات (ر.ي)'), _type == 'installer' ? Icons.engineering_rounded : Icons.speed_rounded,
      ),
    };
    return EntityTile(
      icon: icon,
      tone: status == null ? Tone.primary : _statusTone(status),
      title: title ?? '-',
      subtitle: subtitle.isEmpty ? null : subtitle,
      meta: meta,
      trailing: amount == null && pill == null
          ? null
          : Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                if (amount != null) Text(amount, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13)),
                if (amount != null && pill != null) const SizedBox(height: 4),
                if (pill != null) pill,
              ],
            ),
      onTap: () => showDetailSheet(
        context,
        header: DetailHeader(icon: icon, tone: Tone.primary, title: title ?? '-', subtitle: subtitle.isEmpty ? null : subtitle, status: pill),
        sections: [
          DetailSection(
            rows: [
              // The raw numeric columns duplicate their "(ر.ي)" twins.
              for (final e in r.entries)
                if (!r.containsKey('${e.key} (ر.ي)') && !{'متأخرة', 'معلّقة'}.contains(e.key)) InfoRow(e.key == 'Status' ? 'الحالة' : e.key, e.key == 'Status' ? _statusLabel(status) : (e.value == '-' ? null : '${e.value}'), copyable: e.key == 'رقم الفاتورة' || e.key == 'الهاتف'),
            ],
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final statusOptions = switch (_type) {
      'invoice' => _invoiceStatus,
      'payment' => _paymentStatus,
      'customer' => _customerStatus,
      _ => null,
    };
    final r = _loadedRange;
    return Scaffold(
      appBar: AppBar(
        title: const Text('التقرير'),
        actions: [
          const GuideAction(),
          if (statusOptions != null)
            _filterMenu(context, tooltip: 'الحالة', selected: _status, options: statusOptions, onSelected: (v) => _reset(() => _status = v)),
          IconButton(tooltip: 'تصدير CSV', icon: const Icon(Icons.ios_share_rounded), onPressed: _loading || _exporting || _error != null ? null : _exportCsv),
        ],
      ),
      body: Column(
        children: [
          if (_exporting) const LinearProgressIndicator(semanticsLabel: 'جارٍ تصدير التقرير'),
          FilterChipRow(
            options: _types,
            selected: _type,
            onSelected: (v) => _reset(() {
              _type = v;
              _status = v == 'payment' ? 'completed' : 'all';
            }),
          ),
          FilterChipRow(
            options: [
              ('month', 'هذا الشهر'),
              ('lastMonth', 'الشهر الماضي'),
              ('quarter', '3 أشهر'),
              ('custom', _period == 'custom' ? '${DateFormat('d/M').format(r.start)} - ${DateFormat('d/M').format(r.end)}' : 'اختر التاريخ'),
            ],
            selected: _period,
            onSelected: _pickPeriod,
          ),
          Expanded(
            child: DataStateView(
              loading: _loading,
              error: _error,
              onRetry: _load,
              isEmpty: false,
              emptyIcon: Icons.summarize_outlined,
              emptyMessage: '',
              child: RefreshableList(
                onRefresh: _load,
                header: _header(),
                itemCount: _rows.isEmpty ? 1 : _rows.length,
                itemBuilder: (_, i) => _rows.isEmpty ? const _EmptyRow('لا توجد بيانات في هذا النطاق. جرّب فترة أخرى.') : _tile(_rows[i]),
              ),
            ),
          ),
          if (!_loading && _error == null && _pages > 1)
            SafeArea(
              top: false,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                children: [
                  TextButton(onPressed: _page <= 1 || _exporting ? null : () => _load(page: _page - 1), child: const Text('السابق')),
                  Text('$_page / $_pages', textDirection: TextDirection.ltr),
                  TextButton(onPressed: _page >= _pages || _exporting ? null : () => _load(page: _page + 1), child: const Text('التالي')),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Rekap Voucher (web /admin/hotspot/rekap-voucher)
// ---------------------------------------------------------------------------

/// Voucher sales per batch. "Semua batch" groups by batch creation date and
/// shows remaining stock; a period groups by the day each voucher was first
/// used, which is when it counts as sold.
class RekapVoucherScreen extends StatefulWidget {
  const RekapVoucherScreen({super.key});

  @override
  State<RekapVoucherScreen> createState() => _RekapVoucherScreenState();
}

class _RekapVoucherScreenState extends State<RekapVoucherScreen> {
  String _period = 'all';
  String _agent = 'all';
  List<Json> _rows = [];
  List<Json> _daily = [];
  List<(String, String)> _agents = const [('all', 'جميع الوكلاء')];
  Json? _res;
  bool _loading = true;
  String? _error;

  Map<String, String> get _query {
    final now = DateTime.now();
    final q = <String, String>{if (_agent != 'all') 'agentId': _agent};
    switch (_period) {
      case 'today':
        q['date'] = _ymd.format(now);
      case 'week':
        q['week'] = _ymd.format(now.subtract(Duration(days: now.weekday - 1)));
      case 'month':
        q['month'] = _ym.format(now);
      case 'lastMonth':
        q['month'] = _ym.format(DateTime(now.year, now.month - 1));
    }
    return q;
  }

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = _rows.isEmpty;
      _error = null;
    });
    try {
      final res = await _api.get('/api/hotspot/rekap-voucher', query: _query);
      if (res is Map<String, dynamic>) {
        _res = res;
        _rows = _list(res['rekap']);
        _daily = _list(res['dailyBreakdown']);
        _agents = [('all', 'جميع الوكلاء'), ('', 'بدون وكيل'), for (final a in _list(res['agents'])) ('${a['id']}', str(a, 'name') ?? '-')];
        // The API has no "no agent" filter; that option filters on device.
        if (_agent == '') _rows = _rows.where((r) => r['agent'] == null).toList();
      }
    } on ApiException catch (e) {
      _error = e.message;
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _reset(VoidCallback change) {
    setState(() {
      change();
      _rows = [];
      _res = null;
    });
    _load();
  }

  Widget? _header() {
    final res = _res;
    if (res == null) return null;
    final period = res['mode'] == 'period';
    num sum(String k) => _rows.fold<num>(0, (s, r) => s + numOf(r, k));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _Summary(
          caption: period ? 'يُحتسب من تاريخ أول استخدام للكرت' : 'جميع الدفعات محسوبة من تاريخ إنشاء الدفعة',
          label: 'إيرادات الكروت المباعة',
          value: formatCurrency(sum('totalRevenue')),
          figures: [
            ('المباع', '${sum('sold')}', null),
            if (sum('unestablishedCount') > 0) ('كروت ببيانات سعر ناقصة', '${sum('unestablishedCount')}', Tone.warning),
            if (!period) ('المخزون غير المباع', '${sum('stock')}', null),
            ('حصة الإدارة', formatCurrency(sum('adminEarnings')), Tone.success),
            ('عمولة الوكيل', formatCurrency(sum('agentProfit')), null),
          ],
        ),
        if (_daily.length > 1) ...[
          const SizedBox(height: Gap.sm),
          Card(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(Gap.lg, 0, Gap.lg, Gap.md),
              child: DetailSection(
                title: 'يوميًا',
                rows: [
                  for (final d in _daily) InfoRow(str(d, 'dateLabel') ?? str(d, 'date') ?? '-', '${numOf(d, 'sold')} مبيعًا · ${formatCurrency(numOf(d, 'revenue'))}'),
                ],
              ),
            ),
          ),
        ],
      ],
    );
  }

  Widget _tile(Json r) {
    final period = _res?['mode'] == 'period';
    final agent = mapOf(r, 'agent');
    final profile = mapOf(r, 'profile');
    final sold = numOf(r, 'sold');
    String unitPrice(String key) => r[key] is num ? formatCurrency(r[key] as num) : 'غير موحّد أو غير موثّق';
    final title = str(r, 'batchCode') ?? '-';
    final subtitle = [str(profile, 'name'), str(agent, 'name') ?? 'بيع مباشر'].whereType<String>().join(' · ');
    return EntityTile(
      icon: Icons.confirmation_number_rounded,
      tone: sold > 0 ? Tone.success : Tone.neutral,
      title: title,
      subtitle: subtitle,
      meta: period ? 'تم بيع $sold' : 'بيع $sold من ${numOf(r, 'totalQty')} · المتبقي ${numOf(r, 'stock')}',
      trailing: Text(formatCurrency(numOf(r, 'totalRevenue')), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13)),
      onTap: () => showDetailSheet(
        context,
        header: DetailHeader(
          icon: Icons.confirmation_number_rounded,
          tone: Tone.primary,
          title: title,
          subtitle: subtitle,
          figureLabel: 'الإيرادات',
          figure: formatCurrency(numOf(r, 'totalRevenue')),
        ),
        sections: [
          DetailSection(
            title: 'المبيعات',
            rows: [
              if (!period) InfoRow('عدد الكروت', '${numOf(r, 'totalQty')}'),
              InfoRow('المباع', '$sold'),
              if (numOf(r, 'unestablishedCount') > 0) InfoRow('كروت ببيانات سعر ناقصة', '${numOf(r, 'unestablishedCount')}', valueColor: context.tone(Tone.warning)),
              InfoRow('نشط حاليًا', '${numOf(r, 'active')}'),
              InfoRow('منتهية الصلاحية', '${numOf(r, 'expired')}'),
              if (!period) InfoRow('المخزون', '${numOf(r, 'stock')}'),
            ],
          ),
          DetailSection(
            title: 'السعر لكل كرت',
            rows: [
              InfoRow('سعر البيع', unitPrice('sellingPrice')),
              InfoRow('سعر تكلفة الوكيل', unitPrice('costPrice')),
              InfoRow('عمولة الوكيل', unitPrice('resellerFee')),
            ],
          ),
          DetailSection(
            title: 'توزيع الإيرادات',
            rows: [
              InfoRow('حصة الإدارة', formatCurrency(numOf(r, 'adminEarnings'))),
              InfoRow('ربح الوكيل', agent == null ? null : formatCurrency(numOf(r, 'agentProfit'))),
              InfoRow('الوكيل', str(agent, 'name')),
              InfoRow('الراوتر', str(mapOf(r, 'router'), 'name')),
              InfoRow(period ? 'أول عملية بيع' : 'تاريخ الدفعة', formatDateTimeOrNull(dateOf(r, period ? 'firstLoginAt' : 'createdAt'))),
            ],
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('ملخص الكروت'),
        actions: [
          const GuideAction(),
          _filterMenu(context, tooltip: 'الوكيل', selected: _agent, options: _agents, icon: Icons.storefront_rounded, onSelected: (v) => _reset(() => _agent = v)),
          IconButton(
            tooltip: 'تصدير Excel',
            icon: const Icon(Icons.ios_share_rounded),
            onPressed: () => downloadAndShare(
              context,
              '/api/hotspot/rekap-voucher/export',
              'ملخص-الكروت-${_ymd.format(DateTime.now())}.xlsx',
              query: _query,
            ),
          ),
        ],
      ),
      body: Column(
        children: [
          FilterChipRow(
            options: const [('all', 'جميع الدفعات'), ('today', 'اليوم'), ('week', 'هذا الأسبوع'), ('month', 'هذا الشهر'), ('lastMonth', 'الشهر الماضي')],
            selected: _period,
            onSelected: (v) => _reset(() => _period = v),
          ),
          Expanded(
            child: DataStateView(
              loading: _loading,
              error: _error,
              onRetry: _load,
              isEmpty: false,
              emptyIcon: Icons.confirmation_number_outlined,
              emptyMessage: '',
              child: RefreshableList(
                onRefresh: _load,
                header: _header(),
                itemCount: _rows.isEmpty ? 1 : _rows.length,
                itemBuilder: (_, i) => _rows.isEmpty
                    ? _EmptyRow(_period == 'all' ? 'لا توجد دفعات كروت. أنشئ كروتًا من قائمة كروت الهوتسبوت.' : 'لا توجد كروت مباعة في هذه الفترة.')
                    : _tile(_rows[i]),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Laporan Agent (web /admin/hotspot/agent-report)
// ---------------------------------------------------------------------------

/// Per-agent sales for one day or one month: what each agent sold, what the
/// business keeps, commission owed, and stock still in the agent's hands.
class AgentReportScreen extends StatefulWidget {
  const AgentReportScreen({super.key});

  @override
  State<AgentReportScreen> createState() => _AgentReportScreenState();
}

class _AgentReportScreenState extends State<AgentReportScreen> {
  int _lastRequest = 0;
  String _period = 'today';
  String _agent = 'all';
  List<Json> _rows = [];
  List<(String, String)> _agents = const [('all', 'جميع الوكلاء')];
  Json? _res;
  bool _loading = true;
  String? _error;

  Map<String, String> get _query {
    final now = DateTime.now().toUtc().add(const Duration(hours: 3));
    return {
      'agentId': _agent,
      ...switch (_period) {
        'yesterday' => {'type': 'daily', 'date': _ymd.format(now.subtract(const Duration(days: 1)))},
        'month' => {'type': 'monthly', 'month': _ym.format(now)},
        'lastMonth' => {'type': 'monthly', 'month': _ym.format(DateTime(now.year, now.month - 1))},
        _ => {'type': 'daily', 'date': _ymd.format(now)},
      },
    };
  }

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final request = ++_lastRequest;
    setState(() {
      _loading = _rows.isEmpty;
      _error = null;
    });
    try {
      final res = await _api.get('/api/hotspot/agent-report', query: _query);
      if (!mounted || request != _lastRequest) return;
      if (res is Map<String, dynamic>) {
        _res = res;
        _rows = _list(res['report']);
        _agents = [('all', 'جميع الوكلاء'), for (final a in _list(res['agents'])) ('${a['id']}', str(a, 'name') ?? '-')];
      }
    } on ApiException catch (e) {
      if (request == _lastRequest) _error = e.message;
    } finally {
      if (mounted && request == _lastRequest) setState(() => _loading = false);
    }
  }

  void _reset(VoidCallback change) {
    setState(() {
      change();
      _rows = [];
      _res = null;
    });
    _load();
  }

  Widget? _header() {
    final s = mapOf(_res, 'summary');
    if (s == null) return null;
    final incomplete = _rows.any((row) =>
        const ['missingSalePrices', 'missingFees', 'missingCosts', 'missingStockCosts']
            .any((key) => numOf(row, key) > 0));
    return _Summary(
      caption: str(_res, 'periodLabel'),
      label: incomplete ? 'مبيعات كروت الوكلاء الموثّقة فقط' : 'مبيعات كروت الوكلاء',
      value: formatCurrency(numOf(s, 'totalRevenue')),
      figures: [
        ('حصة الإدارة', formatCurrency(numOf(s, 'totalAdminEarnings')), Tone.success),
        ('عمولة الوكيل', formatCurrency(numOf(s, 'totalCommission')), null),
        ('المباع خلال الفترة', '${numOf(s, 'totalSold')}', null),
        ('المنشأ خلال الفترة', '${numOf(s, 'totalGenerated')}', null),
        ('مخزون الوكلاء', '${numOf(s, 'totalStock')} · ${formatCurrency(numOf(s, 'totalStockValue'))}', null),
        if (numOf(s, 'totalUnpaidAmount') > 0) ('عمولات غير مسددة', formatCurrency(numOf(s, 'totalUnpaidAmount')), Tone.warning),
      ],
    );
  }

  Widget _tile(Json a) {
    final inactive = a['isActive'] == false;
    final breakdown = _list(a['profileBreakdown']);
    return EntityTile(
      icon: Icons.storefront_rounded,
      tone: inactive ? Tone.neutral : Tone.accent,
      title: str(a, 'agentName') ?? '-',
      subtitle: '${numOf(a, 'sold')} مبيعًا · المخزون ${numOf(a, 'currentStock')}',
      meta: 'الرصيد ${formatCurrency(numOf(a, 'balance'))}',
      trailing: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          Text(formatCurrency(numOf(a, 'totalRevenue')), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13)),
          if (inactive) ...[const SizedBox(height: 4), const StatusPill(label: 'غير نشط', tone: Tone.neutral)],
        ],
      ),
      onTap: () => showDetailSheet(
        context,
        header: DetailHeader(
          icon: Icons.storefront_rounded,
          tone: Tone.accent,
          title: str(a, 'agentName') ?? '-',
          subtitle: [str(a, 'agentPhone'), str(mapOf(a, 'router'), 'name')].whereType<String>().join(' · '),
          figureLabel: 'المبيعات ${str(_res, 'periodLabel') ?? ''}'.trim(),
          figure: formatCurrency(numOf(a, 'totalRevenue')),
        ),
        sections: [
          DetailSection(
            title: 'الكروت المنشأة في هذه الفترة',
            rows: [
              InfoRow('الكروت المنشأة', '${numOf(a, 'totalGenerated')}'),
            ],
          ),
          DetailSection(
            title: 'المبيعات وحصص العمولات بتوقيت عدن',
            rows: [
              InfoRow('حصة الإدارة', formatCurrency(numOf(a, 'adminEarnings'))),
              for (final item in const [('missingSalePrices', 'أسعار بيع ناقصة'), ('missingCosts', 'تكاليف ناقصة'), ('missingFees', 'عمولات ناقصة'), ('missingStockCosts', 'تكاليف مخزون ناقصة')])
                if (numOf(a, item.$1) > 0) InfoRow(item.$2, '${numOf(a, item.$1)}', valueColor: context.tone(Tone.warning)),
              InfoRow('عمولة المبيعات قبل التقسيم', formatCurrency(numOf(a, 'grossCommission'))),
              InfoRow('حصة مستحقة', formatCurrency(numOf(a, 'totalCommission'))),
              InfoRow('حصة مسددة', formatCurrency(numOf(a, 'paidAmount'))),
              InfoRow('حصة محجوزة', formatCurrency(numOf(a, 'reservedAmount'))),
              InfoRow('حصة ملغاة', formatCurrency(numOf(a, 'cancelledAmount'))),
              InfoRow('عمليات البيع', '${numOf(a, 'salesCount')} · ${formatCurrency(numOf(a, 'totalSalesAmount'))}'),
              InfoRow('حصة غير مسددة', numOf(a, 'unpaidCount') == 0 ? null : '${numOf(a, 'unpaidCount')} · ${formatCurrency(numOf(a, 'unpaidAmount'))}', valueColor: context.tone(Tone.warning)),
              InfoRow('رصيد الوكيل', formatCurrency(numOf(a, 'balance'))),
            ],
          ),
          DetailSection(
            title: 'المخزون الحالي',
            rows: [InfoRow('كروت غير مباعة', '${numOf(a, 'currentStock')} · قيمة التكلفة ${formatCurrency(numOf(a, 'stockValue'))}')],
          ),
          if (breakdown.isNotEmpty)
            DetailSection(
              title: 'حسب الباقة',
              rows: [
                for (final p in breakdown)
                  InfoRow(str(p, 'profileName') ?? '-', 'بيع ${numOf(p, 'sold')} · إصدار ${numOf(p, 'generated')} · ${formatCurrency(numOf(p, 'revenue'))}'),
              ],
            ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('تقارير الوكلاء'),
        actions: [const GuideAction(), _filterMenu(context, tooltip: 'الوكيل', selected: _agent, options: _agents, icon: Icons.storefront_rounded, onSelected: (v) => _reset(() => _agent = v))],
      ),
      body: Column(
        children: [
          FilterChipRow(
            options: const [('today', 'اليوم'), ('yesterday', 'أمس'), ('month', 'هذا الشهر'), ('lastMonth', 'الشهر الماضي')],
            selected: _period,
            onSelected: (v) => _reset(() => _period = v),
          ),
          Expanded(
            child: DataStateView(
              loading: _loading,
              error: _error,
              onRetry: _load,
              isEmpty: false,
              emptyIcon: Icons.storefront_outlined,
              emptyMessage: '',
              child: RefreshableList(
                onRefresh: _load,
                header: _header(),
                itemCount: _rows.isEmpty ? 1 : _rows.length,
                itemBuilder: (_, i) => _rows.isEmpty ? const _EmptyRow('لا يوجد وكلاء. أضف وكيلًا من قائمة الوكلاء.') : _tile(_rows[i]),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Pelanggan Terisolir (web /admin/isolated-users)
// ---------------------------------------------------------------------------

String? _payLink(Json inv) {
  final link = str(inv, 'paymentLink');
  if (link != null) return link;
  final token = str(inv, 'paymentToken');
  if (token == null) return null;
  return '${_api.baseUrl.replaceFirst(RegExp(r'/+$'), '')}/pay/$token';
}

/// Customers cut off for non-payment or suspension, with what they owe and
/// whether they are still connected to the isolation network.
CrudConfig isolatedUsersConfig() => CrudConfig(
  title: 'المشتركون المعزولون',
  noun: 'المشترك',
  icon: Icons.block_rounded,
  tone: Tone.warning,
  fetch: (_) => _api.get('/api/admin/isolated-users'),
  listKey: 'data',
  filters: const [('all', 'الكل'), ('online', 'متصل'), ('offline', 'غير متصل')],
  filterOf: (u) => u['isOnline'] == true ? 'online' : 'offline',
  initialFilter: 'all',
  searchable: true,
  searchHint: 'ابحث بالاسم أو اسم المستخدم أو رقم الهاتف',
  searchTextOf: (u) => '${u['name']} ${u['username']} ${u['phone']} ${u['customerId']}',
  header: (context, items) {
    if (items.isEmpty) return null;
    final owed = items.fold<num>(0, (s, u) => s + numOf(u, 'totalUnpaid'));
    final online = items.where((u) => u['isOnline'] == true).length;
    return _Summary(
      label: 'متأخرات المشتركين المعزولين',
      value: formatCurrency(owed),
      figures: [
        ('المشترك', '${items.length}', null),
        ('متصل حاليًا', '$online', Tone.warning),
        ('الفواتير المفتوحة', '${items.fold<num>(0, (s, u) => s + numOf(u, 'unpaidInvoicesCount'))}', null),
      ],
    );
  },
  titleOf: (u) => str(u, 'name') ?? str(u, 'username') ?? '-',
  subtitleOf: (u) => ['@${u['username']}', str(u, 'profileName')].whereType<String>().join(' · '),
  metaOf: (u) => [
    if (dateOf(u, 'expiredAt') != null) 'انتهت في ${formatDate(dateOf(u, 'expiredAt')!)}',
    str(u, 'areaName'),
    if (u['isOnline'] == true) 'متصل ${str(u, 'ipAddress') ?? ''}'.trim(),
  ].whereType<String>().join(' · '),
  toneOf: (u) => u['status'] == 'suspended' ? Tone.neutral : Tone.warning,
  statusOf: (u) => StatusPill(label: u['status'] == 'suspended' ? 'موقوف مؤقتًا' : 'معزول', tone: u['status'] == 'suspended' ? Tone.neutral : Tone.warning),
  figureOf: (u) => numOf(u, 'totalUnpaid') > 0 ? formatCurrency(numOf(u, 'totalUnpaid')) : null,
  figureLabel: 'المتأخرات',
  emptyIcon: Icons.verified_rounded,
  emptyMessage: 'لا يوجد مشترك معزول',
  emptyHint: 'سيظهر هنا المشتركون المعزولون بسبب تأخر السداد.',
  sectionsOf: (context, u) {
    final invoices = _list(u['unpaidInvoices']);
    return [
      DetailSection(
        title: 'المشترك',
        rows: [
          InfoRow('معرّف المشترك', str(u, 'customerId'), copyable: true),
          InfoRow('اسم المستخدم', str(u, 'username'), copyable: true),
          InfoRow('رقم الهاتف', str(u, 'phone'), copyable: true),
          InfoRow('الباقة', [str(u, 'profileName'), if (u['profilePrice'] != null) formatCurrency(numOf(u, 'profilePrice'))].whereType<String>().join(' · ')),
          InfoRow('المنطقة', str(u, 'areaName')),
          InfoRow('تاريخ الانتهاء', formatDateOrNull(dateOf(u, 'expiredAt'))),
        ],
      ),
      DetailSection(
        title: 'الاتصال',
        rows: [
          InfoRow('الحالة', u['isOnline'] == true ? 'متصلون على شبكة العزل' : 'غير متصل'),
          InfoRow('IP', str(u, 'ipAddress'), copyable: true),
          InfoRow('NAS', str(u, 'nasIp')),
          InfoRow('بدء الجلسة', formatDateTimeOrNull(dateOf(u, 'loginTime'))),
        ],
      ),
      if (invoices.isNotEmpty)
        DetailSection(
          title: 'الفواتير غير المدفوعة',
          rows: [
            for (final inv in invoices)
              InfoRow(
                str(inv, 'invoiceNumber') ?? '-',
                '${formatCurrency(numOf(inv, 'amount'))} · الاستحقاق ${formatDateOrNull(dateOf(inv, 'dueDate')) ?? '-'}',
              ),
          ],
        ),
    ];
  },
  itemActions: [
    CrudAction('فتح المشترك', Icons.person_rounded, (ctx, u) async {
      await Navigator.of(ctx).push(MaterialPageRoute(builder: (_) => PppoeDetailScreen(userId: '${u['id']}')));
      return true;
    }, kind: ActionKind.primary),
    CrudAction(
      'إرسال رابط الدفع',
      Icons.chat_rounded,
      (ctx, u) {
        final inv = _list(u['unpaidInvoices']).first;
        final link = _payLink(inv);
        return openForm(
          ctx,
          title: 'إرسال رابط الدفع',
          submitLabel: 'إرسال عبر واتساب',
          fields: const [
            FieldSpec('phone', 'رقم المستلم', type: FieldType.phone, required: true, hint: '+967 7XX XXX XXX'),
            FieldSpec('message', 'الرسائل', type: FieldType.multiline, required: true),
          ],
          initial: {
            'phone': u['phone'],
            'message': 'مرحبًا ${u['name']}، تم عزل خدمة الإنترنت مؤقتًا لعدم سداد الفاتورة ${str(inv, 'invoiceNumber') ?? ''} '
                'بمبلغ ${formatCurrency(numOf(inv, 'amount'))}.'
                '${link == null ? '' : ' يرجى السداد عبر الرابط التالي: $link'}',
          },
          success: 'تم إرسال الرسالة.',
          onSubmit: (v) => _api.post('/api/whatsapp/send', data: v),
        );
      },
      kind: ActionKind.success,
      visible: (u) => str(u, 'phone') != null && _list(u['unpaidInvoices']).isNotEmpty,
    ),
  ],
);

// ---------------------------------------------------------------------------
