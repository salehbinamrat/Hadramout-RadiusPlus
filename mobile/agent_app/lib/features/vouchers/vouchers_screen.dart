import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show yemenMobile;
import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/storage/app_storage.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/widgets/state_views.dart';
import '../../core/widgets/underline_tabs.dart';
import '../auth/auth_provider.dart';
import '../print/voucher_print.dart';
import 'agent_quote.dart';
import 'batch_history.dart';

/// Daftar voucher agen dengan tab status (Semua / Menunggu / Aktif / Kedaluwarsa),
/// pencarian kode, dan tombol Buat Voucher — sama dengan halaman voucher portal agen.
class VouchersScreen extends StatefulWidget {
  const VouchersScreen({super.key, this.generateSignal, this.initialStatus = 'ALL'});

  /// Dinaikkan oleh shell (tombol "Buat Voucher" di Ringkasan) untuk membuka sheet pembuatan.
  final ValueNotifier<int>? generateSignal;
  final String initialStatus;

  @override
  State<VouchersScreen> createState() => _VouchersScreenState();
}

Tone _voucherTone(String status) {
  switch (status.toUpperCase()) {
    case 'ACTIVE':
      return Tone.success;
    case 'PAUSED':
    case 'EXPIRED':
      return Tone.danger;
    case 'SOLD':
      return Tone.primary;
    default:
      return Tone.neutral;
  }
}

String _voucherLabel(String status) {
  switch (status.toUpperCase()) {
    case 'WAITING':
      return 'قيد الانتظار';
    case 'SOLD':
      return 'مباع';
    case 'ACTIVE':
      return 'نشط';
    case 'PAUSED':
      return 'معلّق';
    case 'EXPIRED':
      return 'منتهي الصلاحية';
    default:
      return status;
  }
}

class _VouchersScreenState extends State<VouchersScreen> {
  static const _limit = 20;
  static const _tabs = <(String, String)>[
    ('ALL', 'الكل'),
    ('WAITING', 'قيد الانتظار'),
    ('SOLD', 'مباع'),
    ('ACTIVE', 'نشط'),
    ('PAUSED', 'معلّق'),
    ('EXPIRED', 'منتهٍ'),
  ];

  final _scroll = ScrollController();
  final _searchCtl = TextEditingController();
  Timer? _debounce;

  List<Map<String, dynamic>> _items = [];
  List<Map<String, dynamic>> _profiles = [];
  num _balance = 0;
  bool _canSell = false;
  bool _selling = false;
  bool _hasCredit = false;
  bool _canIssue = false;
  bool _canPrint = false;
  int _page = 1;
  int _totalPages = 1;
  int _total = 0;
  late String _status = widget.initialStatus;
  String? _profileFilter;
  String _search = '';
  bool _loading = true;
  bool _loadingMore = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.position.pixels > _scroll.position.maxScrollExtent - 300) _loadMore();
    });
    widget.generateSignal?.addListener(_onSignal);
    _load();
  }

  void _onSignal() {
    if (mounted) _generate();
  }

  @override
  void dispose() {
    widget.generateSignal?.removeListener(_onSignal);
    _debounce?.cancel();
    _scroll.dispose();
    _searchCtl.dispose();
    super.dispose();
  }

  Future<Map<String, dynamic>> _fetch(int page) async {
    final res = await ApiClient.instance.get('/api/agent/dashboard', query: {
      'view': 'vouchers',
      'page': page,
      'limit': _limit,
      if (_status != 'ALL') 'status': _status,
      if (_search.isNotEmpty) 'search': _search,
      if (_profileFilter != null) 'profileId': _profileFilter,
    });
    return res is Map ? Map<String, dynamic>.from(res) : <String, dynamic>{};
  }

  List<Map<String, dynamic>> _list(dynamic v) => (v as List?)?.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList() ?? [];

  Future<void> _load() async {
    setState(() {
      _loading = _items.isEmpty;
      _error = null;
    });
    try {
      final res = await _fetch(1);
      if (!mounted) return;
      final pg = mapOf(res, 'pagination');
      setState(() {
        _items = _list(res['vouchers']);
        _profiles = _list(res['profiles']);
        final agent = mapOf(res, 'agent');
        _balance = numOf(agent, 'balance');
        _canSell = agent?['canSell'] == true;
        _hasCredit = numOf(agent, 'creditLimit') > 0;
        _canIssue = agent?['canIssue'] != false;
        _canPrint = agent?['canPrint'] != false;
        _page = 1;
        _totalPages = numOf(pg, 'totalPages').toInt();
        _total = numOf(pg, 'total').toInt();
      });
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _loadMore() async {
    if (_loading || _loadingMore || _page >= _totalPages) return;
    setState(() => _loadingMore = true);
    try {
      final res = await _fetch(_page + 1);
      if (!mounted) return;
      setState(() {
        _items = [..._items, ..._list(res['vouchers'])];
        _page += 1;
      });
    } on ApiException catch (e) {
      if (mounted) showToast(context, e.message);
    } finally {
      if (mounted) setState(() => _loadingMore = false);
    }
  }

  void _setStatus(String s) {
    if (s == _status) return;
    setState(() {
      _status = s;
      _items = [];
    });
    _load();
  }

  void _onSearch(String v) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 450), () {
      _search = v.trim();
      setState(() => _items = []);
      _load();
    });
  }

  Future<void> _generate() async {
    if (!_canIssue) {
      showToast(context, 'الإصدار غير متاح لهذا الحساب حاليًا.');
      return;
    }
    final agentId = context.read<AuthProvider>().user?.id ?? '';
    final done = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _GenerateSheet(hasCredit: _hasCredit, profiles: _profiles, agentId: agentId),
    );
    if (done == true) _load();
  }

  Future<void> _sell(Map<String, dynamic> v) async {
    if (_selling || !_canSell) return;
    final generation = ApiClient.instance.uploads.generation;
    final price = numOf(v, 'sellingPrice');
    final id = str(v, 'id');
    if (price <= 0 || id == null) return;
    _selling = true;
    try {
      final accepted = await confirmAction(context, title: 'تسجيل بيع نقدي',
        message: 'هل استلمت ${formatCurrency(price)}؟ تأكد من تسليم الكرت قبل التسجيل. لن تتاح طباعته بعد البيع.',
        confirmLabel: 'استلمت المبلغ');
      if (!mounted || !accepted || generation != ApiClient.instance.uploads.generation) return;
      final receipt = await ApiClient.instance.post('/api/agent/vouchers/sell', data: {
        'voucherId': id, 'expectedPrice': price, 'idempotencyKey': 'cash-$id',
      });
      if (!mounted || generation != ApiClient.instance.uploads.generation) return;
      if (receipt is! Map || receipt['id'] != 'cash-$id' || receipt['price'] != price) {
        throw ApiException('راجع حالة الكرت قبل تكرار الطلب.');
      }
      showToast(context, receipt['replayed'] == true ? 'البيع مسجّل مسبقًا.' : 'تم تسجيل البيع النقدي.');
    } on ApiException catch (e) {
      if (mounted) showToast(context, e.message);
    } finally {
      _selling = false;
      if (mounted && generation == ApiClient.instance.uploads.generation) await _load();
    }
  }

  Future<void> _requestAccess(Map<String, dynamic> v, String action) async {
    final generation = ApiClient.instance.uploads.generation;
    final accepted = await confirmAction(context, title: 'طلب مراجعة الكرت',
      message: switch (action) {
        'stop' => 'طلب إيقاف كرت غير مستخدم؟ يجوز للإدارة اعتماد الإلغاء وعكس التكلفة والعمولة عند استيفاء الشروط.',
        'resume' => 'طلب استئناف الكرت بالمدة المتبقية؟',
        _ => 'طلب تعليق الكرت وتجميد المدة المتبقية وفصل الجلسة؟',
      }, confirmLabel: 'إرسال للإدارة');
    if (!accepted || !mounted || generation != ApiClient.instance.uploads.generation) return;
    try {
      final result = await ApiClient.instance.post('/api/agent/vouchers/access', data: {
        'voucherId': v['id'], 'revision': v['pauseRevision'], 'action': action,
      });
      if (!mounted || generation != ApiClient.instance.uploads.generation) return;
      showToast(context, result is Map && result['status'] == 'PENDING'
        ? 'بانتظار موافقة الإدارة.' : 'راجع القرار في كشف العمليات.');
    } on ApiException catch (e) {
      if (mounted) showToast(context, e.message);
    } finally {
      if (mounted && generation == ApiClient.instance.uploads.generation) await _load();
    }
  }

  void _detail(Map<String, dynamic> v) {
    final code = str(v, 'code') ?? '-';
    final status = v['pausedAt'] != null ? 'PAUSED' : str(v, 'status') ?? '-';
    final text = voucherShareText([v]);
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(Gap.page),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(child: SelectableText(code, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800, letterSpacing: 1))),
                  StatusPill(label: v['cancelledAt'] != null ? 'ملغى' : _voucherLabel(status), tone: _voucherTone(status)),
                ],
              ),
              const SizedBox(height: Gap.md),
              _kv(ctx, 'الباقة', str(v, 'profileName')),
              _kv(ctx, 'كلمة المرور', (str(v, 'password') != null && str(v, 'password') != code) ? str(v, 'password') : null),
              _kv(ctx, 'مدة الصلاحية', str(v, 'validity')),
              _kv(ctx, 'السرعة', str(v, 'speed')),
              _kv(ctx, 'الحصة', str(v, 'usageQuota')),
              _kv(ctx, 'سعر البيع', formatCurrency(numOf(v, 'sellingPrice'))),
              _kv(ctx, 'عمولة الباقة قبل التوزيع', formatCurrency(numOf(v, 'resellerFee'))),
              _kv(ctx, 'الدفعة', str(v, 'batchCode')),
              _kv(ctx, 'الراوتر', str(v, 'routerName')),
              _kv(ctx, 'تاريخ الإنشاء', formatDateTimeOrNull(dateOf(v, 'createdAt')?.toLocal())),
              _kv(ctx, 'أول استخدام', formatDateTimeOrNull(dateOf(v, 'firstLoginAt')?.toLocal())),
              _kv(ctx, 'تاريخ الانتهاء', formatDateTimeOrNull(dateOf(v, 'expiresAt')?.toLocal())),
              if (v['settlementPoint'] != null)
                _kv(ctx, 'الاستحقاق', v['cancelledAt'] != null ? 'ملغى' : v['settledAt'] != null
                  ? 'مستحق' : v['settlementPoint'] == 'SALE' ? 'محجوز للبيع' : 'محجوز للتفعيل'),
              if (v['agentPrintCount'] != null)
                _kv(ctx, 'الطبعات المؤكدة', str(v, 'agentPrintCount')),
              _kv(ctx, 'آخر تأكيد طباعة', formatDateTimeOrNull(dateOf(v, 'agentPrintedAt')?.toLocal())),
              if (v['online'] != null)
                _kv(ctx, 'الجلسة', v['online'] == true ? 'متصلة' : 'غير متصلة'),
              if (v['remainingSeconds'] is int)
                _kv(ctx, v['pauseFreeze'] == true ? 'المدة المجمّدة' : 'المدة المتبقية',
                  formatDuration(Duration(seconds: v['remainingSeconds'] as int))),
              if (v['disconnectState'] == 'pending') const Text('لم يتأكد فصل الجلسة بعد.'),
              if (v['pauseRevision'] != null && status != 'EXPIRED' &&
                  (status != 'PAUSED' || v['pauseFreeze'] == true))
                OutlinedButton(
                  onPressed: () {
                    Navigator.pop(ctx);
                    _requestAccess(v, status == 'PAUSED' ? 'resume' : 'pause');
                  },
                  child: Text(status == 'PAUSED' ? 'طلب استئناف' : 'طلب تعليق'),
                ),
              if (v['pauseRevision'] != null && status == 'WAITING')
                TextButton(
                  onPressed: () { Navigator.pop(ctx); _requestAccess(v, 'stop'); },
                  child: const Text('طلب إلغاء أو إيقاف للمراجعة'),
                ),
              const SizedBox(height: Gap.lg),
              if (status != 'PAUSED' && status != 'EXPIRED')
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () {
                        Clipboard.setData(ClipboardData(text: code));
                        Navigator.pop(ctx);
                        showToast(context, 'تم نسخ الرمز');
                      },
                      icon: const Icon(Icons.copy_rounded, size: 18),
                      label: const Text('نسخ'),
                    ),
                  ),
                  const SizedBox(width: Gap.sm),
                  Expanded(
                    child: FilledButton.icon(
                      onPressed: () => Share.share(text, subject: 'كرت واي فاي'),
                      icon: const Icon(Icons.share_rounded, size: 18),
                      label: const Text('مشاركة'),
                    ),
                  ),
                ],
              ),
              if (_canSell && status == 'WAITING' && numOf(v, 'sellingPrice') > 0 &&
                  ((str(v, 'batchCode') ?? '').startsWith('AGENT-') || v['settlementPoint'] == 'ASSIGNMENT'))
                FilledButton.icon(
                  onPressed: () { Navigator.pop(ctx); _sell(v); },
                  icon: const Icon(Icons.payments_outlined),
                  label: const Text('تسجيل بيع نقدي'),
                ),
              if (_canPrint && status == 'WAITING') ...[
                const SizedBox(height: Gap.sm),
                OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(44)),
                  onPressed: () {
                    Navigator.pop(ctx);
                    showVoucherPrintSheet(context, [v]);
                  },
                  icon: const Icon(Icons.print_rounded, size: 18),
                  label: const Text('طباعة الكرت'),
                ),
              ],
              const SizedBox(height: Gap.sm),
              if (status != 'PAUSED' && status != 'EXPIRED')
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(44)),
                onPressed: () {
                  Navigator.pop(ctx);
                  sendVoucherWhatsApp(context, text);
                },
                icon: const Icon(Icons.chat_rounded, size: 18),
                label: const Text('إرسال إلى واتساب المشتري'),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _kv(BuildContext context, String k, String? v) {
    if (v == null || v.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(width: 120, child: Text(k, style: TextStyle(color: context.colors.onSurfaceVariant, fontSize: 13))),
          Expanded(child: Text(v, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600))),
        ],
      ),
    );
  }

  Widget _statusBar(BuildContext context) => UnderlineTabs(options: _tabs, selected: _status, onSelected: _setStatus);

  Widget _profileBar(BuildContext context) {
    if (_profiles.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.fromLTRB(Gap.page, Gap.lg, Gap.page, Gap.sm),
      child: DropdownButtonFormField<String?>(
        key: ValueKey(_profileFilter),
        initialValue: _profileFilter,
        isExpanded: true,
        isDense: true,
        decoration: const InputDecoration(labelText: 'الباقة', prefixIcon: Icon(Icons.filter_list_rounded, size: 20)),
        items: [
          const DropdownMenuItem<String?>(value: null, child: Text('جميع الباقات')),
          for (final p in _profiles) DropdownMenuItem<String?>(value: str(p, 'id'), child: Text(str(p, 'name') ?? '-', overflow: TextOverflow.ellipsis)),
        ],
        onChanged: (v) {
          setState(() {
            _profileFilter = v;
            _items = [];
          });
          _load();
        },
      ),
    );
  }

  Widget _card(BuildContext context, Map<String, dynamic> v) {
    final c = context.colors;
    final status = v['pausedAt'] != null ? 'PAUSED' : str(v, 'status') ?? '-';
    final tone = context.tone(_voucherTone(status));
    final batch = str(v, 'batchCode');
    final shortBatch = batch == null ? null : (batch.length > 6 ? batch.substring(batch.length - 6) : batch);
    final created = formatDateTimeOrNull(dateOf(v, 'createdAt')?.toLocal())?.split(',').first;
    return Padding(
      padding: const EdgeInsets.only(bottom: Gap.sm),
      child: Material(
        color: c.surface,
        borderRadius: BorderRadius.circular(AppTheme.radiusCard),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => _detail(v),
          child: Container(
            decoration: BoxDecoration(
              border: Border.all(color: c.outlineVariant),
              borderRadius: BorderRadius.circular(AppTheme.radiusCard),
            ),
            child: IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Container(width: 5, color: tone),
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(Gap.md, Gap.md, Gap.md, Gap.md),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(str(v, 'code') ?? '-', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800, letterSpacing: 1, fontFeatures: [FontFeature.tabularFigures()])),
                                const SizedBox(height: 2),
                                Text(str(v, 'profileName') ?? '-', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13, color: c.onSurface)),
                                const SizedBox(height: 6),
                                Text(
                                  [if (created != null) created, if (shortBatch != null) 'batch $shortBatch'].join(', '),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(fontSize: 12, color: c.onSurfaceVariant),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(width: Gap.md),
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              Text(formatCurrency(numOf(v, 'sellingPrice')), style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800)),
                              const SizedBox(height: 6),
                              Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Container(width: 8, height: 8, decoration: BoxDecoration(color: tone, shape: BoxShape.circle)),
                                  const SizedBox(width: 6),
                                  Text(v['cancelledAt'] != null ? 'ملغى' : _voucherLabel(status), style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: tone)),
                                ],
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('الكروت'), actions: [
        IconButton(tooltip: 'دفعات الإصدار', icon: const Icon(Icons.history),
          onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const BatchHistory()))),
      ]),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: !_canIssue || _loading ? null : _generate,
        icon: const Icon(Icons.add_rounded),
        label: const Text('إنشاء كروت'),
      ),
      body: Column(
        children: [
          SearchField(hint: 'ابحث برمز الكرت', controller: _searchCtl, onChanged: _onSearch),
          _statusBar(context),
          _profileBar(context),
          Expanded(
            child: DataStateView(
              loading: _loading,
              error: _error,
              isEmpty: _items.isEmpty,
              emptyIcon: Icons.confirmation_number_outlined,
              emptyMessage: 'لا يوجد كرت',
              emptyHint: _search.isNotEmpty || _status != 'ALL' || _profileFilter != null ? 'جرّب تعديل البحث أو التصفية.' : 'اضغط على إنشاء كروت لتوليد رصيد كروت.',
              onRetry: _load,
              child: RefreshableList(
                controller: _scroll,
                hasFab: true,
                loadingMore: _loadingMore,
                itemCount: _items.length,
                onRefresh: _load,
                header: Padding(
                  padding: const EdgeInsets.only(bottom: Gap.sm, left: 2),
                  child: Text('$_total كرت · الرصيد ${formatCurrency(_balance)}', style: TextStyle(fontSize: 12.5, color: context.colors.onSurfaceVariant)),
                ),
                itemBuilder: (context, i) => _card(context, _items[i]),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _GenerateSheet extends StatefulWidget {
  const _GenerateSheet({required this.hasCredit, required this.profiles, required this.agentId});
  final List<Map<String, dynamic>> profiles;
  final bool hasCredit;
  final String agentId;

  @override
  State<_GenerateSheet> createState() => _GenerateSheetState();
}

class _GenerateSheetState extends State<_GenerateSheet> {
  static const _codeTypes = <(String, String)>[
    ('alpha-upper', 'حروف إنجليزية كبيرة (ABCD)'),
    ('alpha-lower', 'حروف إنجليزية صغيرة (abcd)'),
    ('alpha-mixed', 'حروف إنجليزية مختلطة (AbCd)'),
    ('numeric', 'أرقام إنجليزية فقط (1234)'),
    ('alphanumeric-upper', 'حروف كبيرة وأرقام (AB12)'),
    ('alphanumeric-lower', 'حروف صغيرة وأرقام (ab12)'),
    ('alphanumeric-mixed', 'حروف مختلطة وأرقام (Ab12)'),
  ];

  String? _profileId;
  String _codeType = 'alphanumeric-upper';
  String _voucherType = 'same';
  final _qty = TextEditingController(text: '1');
  final _len = TextEditingController(text: '6');
  final _prefix = TextEditingController();
  final _generation = ApiClient.instance.uploads.generation;
  late final String _scope;
  bool _deferred = false;
  bool _restoring = true;
  Map<String, dynamic>? _pending;
  bool get _current => mounted && ModalRoute.of(context)?.isCurrent == true && _generation == ApiClient.instance.uploads.generation &&
      context.read<AuthProvider>().user?.id == widget.agentId;

  AgentVoucherQuote? _quote;
  Timer? _quoteTimer;
  int _revision = 0;
  bool _quoting = false;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    if (widget.profiles.isNotEmpty) _profileId = str(widget.profiles.first, 'id');
    _scope = base64Url.encode(utf8.encode(jsonEncode([ApiClient.instance.baseUrl, widget.agentId])));
    _restore();
  }

  Future<void> _restore() async {
    try {
      final raw = await AppStorage.instance.pendingIssue(_scope);
      if (!_current) return;
      if (raw == null) {
        setState(() {
          _restoring = false;
          _queueQuote();
        });
        return;
      }
      final request = jsonDecode(raw);
      final quote = pendingQuote(request, widget.agentId);
      if (quote == null) throw const FormatException();
      setState(() {
        _pending = request;
        _quote = quote;
        _restoring = false;
      });
    } catch (_) {
      if (mounted) setState(() => _error = 'تعذر قراءة الطلب المحفوظ. راجع سجل الدفعات قبل إعادة المحاولة.');
    }
  }

  Future<void> _discard() async {
    final accepted = await confirmAction(context, title: 'إغلاق الطلب المعلق',
      message: 'هل راجعت سجل الدفعات والرصيد؟ الإغلاق لا يلغي طلبًا وصل إلى الخادم. إصدار جديد قد يخصم مرة أخرى.',
      confirmLabel: 'راجعت السجل', destructive: true);
    if (!_current || !accepted) return;
    setState(() => _busy = true);
    try {
      await AppStorage.instance.clearIssue(_scope);
      if (mounted && _current) Navigator.of(context).pop(true);
    } catch (_) {
      if (mounted) setState(() {
        _busy = false;
        _error = 'تعذر إغلاق الطلب المحفوظ.';
      });
    }
  }

  @override
  void dispose() {
    _quoteTimer?.cancel();
    _qty.dispose();
    _len.dispose();
    _prefix.dispose();
    super.dispose();
  }

  // Call during initState or setState. An older response may arrive after
  // the agent has already selected another plan or changed the quantity.
  void _queueQuote() {
    _quoteTimer?.cancel();
    final revision = ++_revision;
    _quote = null;
    _quoting = false;
    _error = null;
    final profileId = _profileId;
    final quantity = int.tryParse(_qty.text.trim()) ?? 0;
    if (profileId == null) return;
    if (quantity < 1 || quantity > 500) {
      _error = 'عدد الكروت من 1 إلى 500.';
      return;
    }
    _quoting = true;
    _quoteTimer = Timer(const Duration(milliseconds: 250), () async {
      try {
        final response = await ApiClient.instance.get('/api/agent/generate-voucher', query: {
          'profileId': profileId, 'quantity': quantity, if (_deferred) 'payment': 'CREDIT',
        });
        if (!mounted || revision != _revision) return;
        final current = AgentVoucherQuote.read(
          response, agentId: widget.agentId, profileId: profileId, quantity: quantity,
        );
        setState(() {
          _quote = current?.deferred == _deferred ? current : null;
          _quoting = false;
          if (_quote == null) _error = 'لم يصل عرض السعر المطلوب. حدّث العرض.';
        });
      } on ApiException catch (e) {
        if (!mounted || revision != _revision) return;
        setState(() {
          _quoting = false;
          _error = switch (e.statusCode) {
            403 => 'الباقة غير متاحة للوكيل حاليًا.',
            409 => 'راجع إعدادات الراوتر والباقة والرصيد مع الإدارة.',
            _ => e.message,
          };
        });
      }
    });
  }

  Future<void> _submit() async {
    final quote = _quote;
    if (!_current || _busy || quote == null || !quote.eligible) return;
    final pending = _pending;
    if (pending != null) return _send(pending, quote);
    final qty = int.tryParse(_qty.text.trim()) ?? 0;
    final len = int.tryParse(_len.text.trim()) ?? 0;
    if (_profileId == null) {
      setState(() => _error = 'اختر باقة الكرت.');
      return;
    }
    if (qty < 1 || qty > 500) {
      setState(() => _error = 'عدد الكروت من 1 إلى 500.');
      return;
    }
    if (_prefix.text.trim().length >= len) {
      setState(() => _error = 'يجب أن تكون البادئة أقصر من طول الرمز.');
      return;
    }
    if (len < 4 || len > 32) {
      setState(() => _error = 'طول الرمز من 4 إلى 32 حرفًا.');
      return;
    }
    await _send({
      'agentId': widget.agentId,
      'profileId': _profileId,
      'quantity': qty,
      'quote': quote.data,
      'codeLength': len,
      'codeType': _codeType,
      'voucherType': _voucherType,
      'prefix': _prefix.text.trim(),
    }, quote);
  }

  Future<void> _send(Map<String, dynamic> request, AgentVoucherQuote quote) async {
    final qty = quote.amount('quantity');
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (_pending == null) {
        await AppStorage.instance.saveIssue(_scope, jsonEncode(request));
        if (!_current) return;
        setState(() => _pending = request);
      }
      final res = await ApiClient.instance.post('/api/agent/generate-voucher', data: request);
      if (!_current) return;
      final vouchers = ((res is Map ? res['vouchers'] : null) as List?)?.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList() ?? [];
      if (res is! Map || vouchers.length != qty || res['cost'] != quote.amount('totalCost') ||
          res['newBalance'] != quote.amount('remaining') || res['batchCode'] != "AGENT-${quote.data['id']}") {
        setState(() => _error = 'تعذّر التحقق من الإيصال. راجع كروتك أو أعد المحاولة بنفس العرض.');
        return;
      }
      await AppStorage.instance.clearIssue(_scope);
      if (!mounted || !_current) return;
      final receipt = Map<String, dynamic>.from(res);
      final nav = Navigator.of(context);
      nav.pop(true);
      nav.push(MaterialPageRoute(
        builder: (_) => GeneratedVouchersScreen(
          vouchers: vouchers,
          profileName: str(quote.data, 'profileName') ?? '',
          profileInfo: mapOf(receipt, 'profile') ?? const {},
          batchCode: str(receipt, 'batchCode'),
          cost: numOf(receipt, 'cost'),
          newBalance: numOf(receipt, 'newBalance'),
          deferred: quote.deferred,
          replayed: receipt['replayed'] == true,
        ),
      ));
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _error = e.statusCode == null || e.statusCode! >= 500
          ? 'تعذّر تأكيد الإصدار. أعد المحاولة بنفس العرض لاسترجاع الدفعة.'
          : e.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'تعذّر توثيق الطلب. راجع سجل الدفعات قبل المتابعة.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final quote = _quote;
    if (_restoring) {
      return Padding(padding: const EdgeInsets.all(Gap.page),
        child: _error == null ? const LinearProgressIndicator() : Text(_error!));
    }
    return Padding(
      padding: EdgeInsets.fromLTRB(Gap.page, Gap.md, Gap.page, (MediaQuery.viewInsetsOf(context).bottom > 0 ? MediaQuery.viewInsetsOf(context).bottom : MediaQuery.viewPaddingOf(context).bottom) + Gap.page),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (_pending != null && quote != null) ...[
              const Text('طلب إصدار محفوظ', style: TextStyle(fontWeight: FontWeight.bold)),
              SelectableText("AGENT-${quote.data['id']}", textDirection: TextDirection.ltr),
              const Text('الأرقام أدناه وقت الطلب. إعادة المحاولة تسترجع الدفعة أو تنفذ الخصم إن لم يسبق إصدارها.'),
              TextButton(onPressed: _busy ? null : _discard, child: const Text('إغلاق الطلب بعد مراجعة السجل')),
            ] else ...[
              const Text('إنشاء كروت', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800)),
              const SizedBox(height: 2),
              const Text('راجع عرض السعر والرصيد المتبقي قبل إصدار الكروت.'),
              if (widget.hasCredit) SwitchListTile(
                title: const Text('شراء آجل على حسابي'),
                subtitle: const Text('راجع توقيت الاستحقاق وحد الائتمان في عرض السعر.'),
                value: _deferred,
                onChanged: _busy ? null : (v) => setState(() {
                  _deferred = v;
                  _queueQuote();
                }),
              ),
              const SizedBox(height: Gap.lg),
              if (widget.profiles.isEmpty)
                Text('لا توجد باقات كروت متاحة للوكيل حاليًا. تواصل مع الإدارة.', style: TextStyle(color: context.tone(Tone.danger)))
              else
                DropdownButtonFormField<String>(
                  key: ValueKey(_profileId),
                  initialValue: _profileId,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'الباقة'),
                  items: [
                    for (final p in widget.profiles)
                      DropdownMenuItem(
                        value: str(p, 'id'),
                        child: Text(str(p, 'name') ?? '-', overflow: TextOverflow.ellipsis),
                      ),
                  ],
                  onChanged: _busy ? null : (v) => setState(() {
                    _profileId = v;
                    _queueQuote();
                  }),
                ),
              const SizedBox(height: Gap.md),
              DropdownButtonFormField<String>(
                key: ValueKey(_voucherType),
                initialValue: _voucherType,
                isExpanded: true,
                decoration: const InputDecoration(labelText: 'نوع الكرت'),
                items: const [
                  DropdownMenuItem(value: 'same', child: Text('Username = Password')),
                  DropdownMenuItem(value: 'different', child: Text('Username ≠ Password')),
                ],
                onChanged: _busy ? null : (v) => setState(() => _voucherType = v ?? _voucherType),
              ),
              const SizedBox(height: Gap.md),
              Row(
                children: [
                  Expanded(
                    child: TextField(textDirection: TextDirection.ltr, enabled: !_busy, onChanged: (_) => setState(() => _queueQuote()), controller: _qty, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'الكمية')),
                  ),
                  const SizedBox(width: Gap.md),
                  Expanded(
                    child: TextField(textDirection: TextDirection.ltr, enabled: !_busy, controller: _len, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'طول الرمز')),
                  ),
                ],
              ),
              const SizedBox(height: Gap.md),
              DropdownButtonFormField<String>(
                key: ValueKey(_codeType),
                initialValue: _codeType,
                isExpanded: true,
                decoration: const InputDecoration(labelText: 'نوع الأحرف والأرقام'),
                items: [for (final t in _codeTypes) DropdownMenuItem(value: t.$1, child: Text(t.$2))],
                onChanged: _busy ? null : (v) => setState(() => _codeType = v ?? _codeType),
              ),
              const SizedBox(height: Gap.md),
              TextField(textDirection: TextDirection.ltr, enabled: !_busy, controller: _prefix, maxLength: 10, decoration: const InputDecoration(labelText: 'البادئة (اختياري — حروف إنجليزية وأرقام)', hintText: 'HS-', counterText: '', helperText: 'طول الرمز يشمل البادئة، ويُسمح بالحروف الإنجليزية والأرقام.')),
              if (widget.profiles.isNotEmpty)
                TextButton.icon(
                  onPressed: _busy || _quoting ? null : () => setState(() => _queueQuote()),
                  icon: const Icon(Icons.refresh),
                  label: Text(_quoting ? 'جارٍ حساب التكلفة…' : 'تحديث عرض السعر'),
                ),
            ],
            if (quote != null) ...[
              Container(
                padding: const EdgeInsets.all(Gap.md),
                decoration: BoxDecoration(color: context.colors.surfaceContainerHighest, borderRadius: BorderRadius.circular(AppTheme.radiusControl)),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text("${quote.data['profileName']} × ${quote.data['quantity']}", style: const TextStyle(fontWeight: FontWeight.bold)),
                    Text(switch (quote.data['accrualPoint']) {
                      'SALE' => 'تُحجز التكلفة حتى البيع أو أول استخدام',
                      'ACTIVATION' => 'تُحجز التكلفة حتى أول تفعيل',
                      'ASSIGNMENT' => 'تستحق التكلفة عند تخصيص الدفعة لك فور إصدارها',
                      _ => 'تستحق التكلفة عند الإصدار',
                    }),
                    if (quote.data['commissionBps'] is int)
                      Text("نسبة الباقة ${quote.amount('commissionBps') / 100}%"),
                    Text('حصتك من عمولة الدفعة ${formatCurrency(quote.own * quote.amount('quantity'))}'),
                    if (quote.deferred) ...[
                      Text("الائتمان المستخدم والمحجوز بعد الإصدار ${formatCurrency(quote.data['credit']['after'])}"),
                      Text("السقف ${formatCurrency(quote.data['credit']['limit'])}"),
                    ],
                    for (final row in [
                      ('سعر بيع الكرت', 'sellingPrice'), ('تكلفة الكرت', 'costPrice'),
                      ('هامش الكرت', 'margin'), ('عمولة الكرت المسجلة', 'resellerFee'),
                      (quote.held ? 'قيمة الحجز' : quote.deferred ? 'زيادة المديونية' : 'إجمالي الخصم', 'totalCost'), ('الرصيد الحالي', 'balance'),
                      ('الحد الأدنى للرصيد', 'minBalance'), ('الرصيد بعد الخصم', 'remaining'),
                    ])
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Wrap(
                          alignment: WrapAlignment.spaceBetween,
                          spacing: 8,
                          children: [
                            Text(row.$1),
                            Text(formatCurrency(quote.amount(row.$2)), style: const TextStyle(fontWeight: FontWeight.bold)),
                          ],
                        ),
                      ),
                    if (!quote.eligible)
                      Text(quote.deferred ? 'تجاوزت حد الائتمان.' : "ينقصك ${formatCurrency(quote.amount('deficit'))} للحفاظ على الحد الأدنى.",
                          style: TextStyle(color: context.tone(Tone.danger))),
                  ],
                ),
              ),
            ],
            if (_error != null) ...[
              const SizedBox(height: Gap.md),
              Text(_error!, style: TextStyle(color: context.tone(Tone.danger), fontWeight: FontWeight.w600)),
            ],
            const SizedBox(height: Gap.lg),
            FilledButton(
              onPressed: _busy || quote == null || !quote.eligible ? null : _submit,
              child: _busy ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Text(_pending == null ? (quote?.deferred == true ? 'تأكيد الشراء الآجل' : 'إنشاء كروت') : 'إعادة المحاولة بنفس الطلب'),
            ),
          ],
        ),
      ),
    );
  }
}

/// النتيجة pembuatan: ringkasan batch, daftar voucher lengkap, cetak, salin, bagikan.
class GeneratedVouchersScreen extends StatelessWidget {
  const GeneratedVouchersScreen({
    super.key,
    required this.vouchers,
    required this.profileName,
    required this.cost,
    required this.newBalance,
    this.deferred = false,
    this.replayed = false,
    this.profileInfo = const {},
    this.batchCode,
  });
  final List<Map<String, dynamic>> vouchers;
  final String profileName;
  final num cost;
  final num newBalance;
  final bool deferred;
  final bool replayed;
  final Map<String, dynamic> profileInfo;
  final String? batchCode;

  String get _text => voucherShareText(vouchers, profileName: profileName);

  /// Salin: daftar kode saja, satu per baris (kode / password bila berbeda).
  String get _codes => [
        for (final v in vouchers)
          () {
            final code = str(v, 'code') ?? '';
            final pass = str(v, 'password');
            return pass != null && pass.isNotEmpty && pass != code ? '$code / $pass' : code;
          }(),
      ].join('\n');

  Widget _row(BuildContext context, String k, String? v, {bool bold = false}) {
    if (v == null || v.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(width: 110, child: Text(k, style: TextStyle(color: context.colors.onSurfaceVariant, fontSize: 13))),
          Expanded(child: Text(v, style: TextStyle(fontSize: 13, fontWeight: bold ? FontWeight.w800 : FontWeight.w600))),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final first = vouchers.isNotEmpty ? vouchers.first : const <String, dynamic>{};
    String? pick(String key) => str(first, key) ?? str(profileInfo, key);
    final price = numOf(first, 'sellingPrice') > 0 ? numOf(first, 'sellingPrice') : numOf(profileInfo, 'sellingPrice');
    return Scaffold(
      appBar: AppBar(title: Text(replayed ? 'تم استرجاع الدفعة' : 'تم إنشاء الكروت')),
      body: ListView(
        padding: EdgeInsets.fromLTRB(Gap.page, Gap.md, Gap.page, listBottomPadding(context)),
        children: [
          Container(
            padding: const EdgeInsets.all(Gap.md),
            decoration: BoxDecoration(color: c.surface, border: Border.all(color: c.outlineVariant), borderRadius: BorderRadius.circular(AppTheme.radiusCard)),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(replayed ? 'استُرجع ${vouchers.length} كرت دون خصم جديد' : 'تم إنشاء ${vouchers.length} كرت بنجاح', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800)),
                const SizedBox(height: Gap.sm),
                _row(context, 'الباقة', profileName),
                _row(context, 'رقم الدفعة', batchCode),
                _row(context, 'سعر البيع', price > 0 ? formatCurrency(price) : null),
                _row(context, 'مدة الصلاحية', pick('validity')),
                _row(context, 'السرعة', pick('speed')),
                _row(context, 'الحصة', pick('usageQuota')),
                _row(context, 'مدة الاستخدام', pick('usageDuration')),
                _row(context, 'الراوتر', str(first, 'routerName')),
                const Divider(height: Gap.lg),
                _row(context, deferred ? 'المبلغ الآجل' : 'المبلغ المخصوم', formatCurrency(cost), bold: true),
                _row(context, 'الرصيد بعد الإصدار', formatCurrency(newBalance), bold: true),
              ],
            ),
          ),
          const SizedBox(height: Gap.md),
          FilledButton.icon(
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(46)),
            onPressed: () => showVoucherPrintSheet(context, vouchers),
            icon: const Icon(Icons.print_rounded, size: 20),
            label: const Text('طباعة الكرت'),
          ),
          const SizedBox(height: Gap.sm),
          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () {
                    Clipboard.setData(ClipboardData(text: _codes));
                    showToast(context, 'تم نسخ قائمة الرموز');
                  },
                  icon: const Icon(Icons.copy_rounded, size: 18),
                  label: const Text('نسخ'),
                ),
              ),
              const SizedBox(width: Gap.sm),
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () => Share.share(_text, subject: 'كرت واي فاي'),
                  icon: const Icon(Icons.share_rounded, size: 18),
                  label: const Text('مشاركة'),
                ),
              ),
            ],
          ),
          const SizedBox(height: Gap.sm),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(44)),
            onPressed: () => sendVoucherWhatsApp(context, _text),
            icon: const Icon(Icons.chat_rounded, size: 18),
            label: const Text('إرسال إلى واتساب المشتري'),
          ),
          const SizedBox(height: Gap.lg),
          for (final v in vouchers) ...[
            Container(
              padding: const EdgeInsets.all(Gap.md),
              decoration: BoxDecoration(color: c.surface, border: Border.all(color: c.outlineVariant), borderRadius: BorderRadius.circular(AppTheme.radiusCard)),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SelectableText(str(v, 'code') ?? '-', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800, letterSpacing: 1)),
                        if (str(v, 'password') != null && str(v, 'password') != str(v, 'code')) Text('Password: ${str(v, 'password')}', style: TextStyle(fontSize: 13, color: c.onSurfaceVariant)),
                      ],
                    ),
                  ),
                  IconButton(
                    tooltip: 'طباعة',
                    onPressed: () => showVoucherPrintSheet(context, [v]),
                    icon: const Icon(Icons.print_outlined, size: 20),
                  ),
                ],
              ),
            ),
            const SizedBox(height: Gap.xs),
          ],
        ],
      ),
    );
  }
}


/// Pesan voucher yang sama dengan portal web agen: judul, daftar kode dengan paket dan status,
/// total, lalu penutup. Password hanya ditambahkan bila berbeda dari kode.
String voucherShareText(List<Map<String, dynamic>> vouchers, {String profileName = ''}) {
  final b = StringBuffer('*كروت الإنترنت الخاصة بك*\n\n');
  for (var i = 0; i < vouchers.length; i++) {
    final v = vouchers[i];
    final code = str(v, 'code') ?? '';
    final pass = str(v, 'password');
    b.write('${i + 1}. الرمز: *$code*\n');
    if (pass != null && pass.isNotEmpty && pass != code) b.write('   Password: $pass\n');
    b.write('   الباقة: ${str(v, 'profileName') ?? (profileName.isEmpty ? '-' : profileName)}\n');
    b.write('   الحالة: ${str(v, 'status') ?? 'WAITING'}\n\n');
  }
  b.write('الإجمالي: ${vouchers.length} كرت\n\nشكرًا لك!');
  return b.toString();
}

/// Minta nomor pembeli lalu buka WhatsApp dengan pesan voucher terisi.
Future<void> sendVoucherWhatsApp(BuildContext context, String message) async {
  final ctl = TextEditingController();
  final phone = await showDialog<String>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: const Text('إرسال عبر واتساب'),
      content: TextField(controller: ctl, keyboardType: TextInputType.phone, autofocus: true, decoration: const InputDecoration(labelText: 'رقم واتساب المشتري', hintText: '+967 7XX XXX XXX')),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('إلغاء')),
        FilledButton(onPressed: () => Navigator.pop(ctx, ctl.text.trim()), child: const Text('إرسال')),
      ],
    ),
  );
  if (phone == null || phone.isEmpty) return;
  final n = yemenMobile(phone);
  if (n.isEmpty) {
    if (context.mounted) showToast(context, 'أدخل رقم جوال يمنيًا صحيحًا.');
    return;
  }
  final ok = await launchUrl(Uri.parse('https://wa.me/$n?text=${Uri.encodeComponent(message)}'), mode: LaunchMode.externalApplication);
  if (!ok && context.mounted) showToast(context, 'تعذر فتح تطبيق واتساب.');
}
