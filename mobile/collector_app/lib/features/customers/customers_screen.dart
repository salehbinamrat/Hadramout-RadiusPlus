import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show yemenMobile;
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/location/route_launcher.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/widgets/state_views.dart';
import '../print/receipt_print.dart';

/// The collector's working list — mirrors the web portal's customers page:
/// search, status and area/router filters, the same columns per customer
/// (package, router, area, expiry, address, payment status), and the same
/// per-customer actions (تحصيل, Telepon, WhatsApp, المسار).
class CustomersScreen extends StatefulWidget {
  const CustomersScreen({super.key});

  @override
  State<CustomersScreen> createState() => _CustomersScreenState();
}

class _CustomersScreenState extends State<CustomersScreen> {
  static const _pageSize = 25;

  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _users = [];
  String _filter = 'all';
  String _query = '';
  int _shown = _pageSize;
  String _areaId = '';
  String _routerId = '';
  List<({String id, String name})> _areas = const [];
  List<({String id, String name})> _routers = const [];

  @override
  void initState() {
    super.initState();
    _loadScope();
    _load();
  }

  /// Areas and routers assigned to this collector (same source as the web
  /// ScopeFilter).
  Future<void> _loadScope() async {
    try {
      final res = await ApiClient.instance.get('/api/collector/auth/session');
      final filters = res is Map ? res['filters'] : null;
      List<({String id, String name})> pick(dynamic v) => [
            for (final o in v is List ? v : const [])
              if (o is Map && o['id'] != null) (id: '${o['id']}', name: '${o['name'] ?? o['id']}'),
          ];
      if (mounted && filters is Map) {
        setState(() {
          _areas = pick(filters['areas']);
          _routers = pick(filters['routers']);
        });
      }
    } on ApiException {
      // The list still works without the scope selects.
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await ApiClient.instance.get('/api/collector/users', query: {
        'filter': 'all',
        if (_areaId.isNotEmpty) 'areaId': _areaId,
        if (_routerId.isNotEmpty) 'routerId': _routerId,
      });
      final list = res is Map ? res['users'] : null;
      final users = [for (final u in list is List ? list : const []) Map<String, dynamic>.from(u as Map)]
        ..sort((a, b) => _nameOf(a).toLowerCase().compareTo(_nameOf(b).toLowerCase()));
      setState(() {
        _users = users;
        _shown = _pageSize;
      });
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  static String _nameOf(Map<String, dynamic> u) => (u['name'] ?? u['username'] ?? '').toString();
  static bool _isIsolir(Map<String, dynamic> u) => const ['isolated', 'suspended'].contains('${u['status']}');
  static num _n(dynamic v) => num.tryParse('$v') ?? 0;

  bool _matchesFilter(Map<String, dynamic> u, String f) => switch (f) {
        'active' => u['status'] == 'active',
        'isolir' => _isIsolir(u),
        'unpaid' => _n(u['unpaid_count']) > 0,
        'paid' => u['pay_status'] == 'paid',
        _ => true,
      };

  List<Map<String, dynamic>> get _visible {
    final q = _query.trim().toLowerCase();
    return _users.where((u) {
      if (!_matchesFilter(u, _filter)) return false;
      if (q.isEmpty) return true;
      return ['name', 'username', 'customerId', 'phone', 'address'].any((k) => '${u[k] ?? ''}'.toLowerCase().contains(q));
    }).toList();
  }

  List<(String, String)> get _filters {
    int count(String f) => _users.where((u) => _matchesFilter(u, f)).length;
    return [
      ('all', 'الكل ${count('all')}'),
      ('active', 'نشط ${count('active')}'),
      ('isolir', 'معزول ${count('isolir')}'),
      ('unpaid', 'غير مسدد ${count('unpaid')}'),
      ('paid', 'مدفوع ${count('paid')}'),
    ];
  }

  Widget _scopeSelect(String hint, IconData icon, String value, List<({String id, String name})> options, ValueChanged<String> onChanged) {
    return DropdownButtonFormField<String>(
      key: ValueKey('$hint-$value'),
      initialValue: value,
      isExpanded: true,
      decoration: InputDecoration(prefixIcon: Icon(icon, size: 20), isDense: true),
      items: [
        DropdownMenuItem(value: '', child: Text(hint, overflow: TextOverflow.ellipsis)),
        for (final o in options) DropdownMenuItem(value: o.id, child: Text(o.name, overflow: TextOverflow.ellipsis)),
      ],
      onChanged: (v) => onChanged(v ?? ''),
    );
  }

  @override
  Widget build(BuildContext context) {
    final users = _visible;
    final shown = users.take(_shown).toList();
    final totalUnpaid = users.fold<num>(0, (s, u) => s + _n(u['unpaid_amount']));
    final scope = context.colors;
    return Scaffold(
      appBar: AppBar(title: const Text('المشترك')),
      body: Column(
        children: [
          SearchField(hint: 'بحث في اسم, ID, username, No. HP, عنوان', onChanged: (v) => setState(() {
                _query = v;
                _shown = _pageSize;
              })),
          const SizedBox(height: Gap.xs),
          FilterChipRow(wrap: true, options: _filters, selected: _filter, onSelected: (v) => setState(() {
                _filter = v;
                _shown = _pageSize;
              })),
          if (_areas.isNotEmpty || _routers.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(Gap.page, 0, Gap.page, Gap.sm),
              child: Row(
                children: [
                  if (_areas.isNotEmpty)
                    Expanded(
                      child: _scopeSelect('جميع المناطق', Icons.place_outlined, _areaId, _areas, (v) {
                        _areaId = v;
                        _load();
                      }),
                    ),
                  if (_areas.isNotEmpty && _routers.isNotEmpty) const SizedBox(width: Gap.sm),
                  if (_routers.isNotEmpty)
                    Expanded(
                      child: _scopeSelect('جميع الراوترات', Icons.router_outlined, _routerId, _routers, (v) {
                        _routerId = v;
                        _load();
                      }),
                    ),
                ],
              ),
            ),
          if (!_loading && _error == null && users.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(Gap.page + 2, 0, Gap.page, Gap.sm),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Text.rich(
                  TextSpan(
                    text: '${users.length} مشترك',
                    children: [
                      if (totalUnpaid > 0) ...[
                        const TextSpan(text: ' · متأخرات '),
                        TextSpan(text: formatCurrency(totalUnpaid), style: TextStyle(fontWeight: FontWeight.w700, color: context.tone(Tone.danger))),
                      ],
                    ],
                  ),
                  style: TextStyle(fontSize: 12.5, color: scope.onSurfaceVariant),
                ),
              ),
            ),
          Expanded(
            child: DataStateView(
              loading: _loading,
              error: _error,
              isEmpty: users.isEmpty,
              emptyIcon: Icons.people_alt_outlined,
              emptyMessage: _users.isEmpty ? 'لا يوجد مشتركون في نطاق عملك' : 'لا يوجد مطابقة',
              emptyHint: _users.isEmpty ? 'اطلب من الإدارة مراجعة المناطق والراوترات المسندة إليك في إدارة المحصّلين.' : 'عدّل كلمة البحث أو اختر تصفية الكل.',
              onRetry: _load,
              child: RefreshableList(
                itemCount: shown.length + (shown.length < users.length ? 1 : 0),
                onRefresh: _load,
                itemBuilder: (_, i) {
                  if (i >= shown.length) {
                    return Padding(
                      padding: const EdgeInsets.symmetric(vertical: Gap.sm),
                      child: OutlinedButton(
                        onPressed: () => setState(() => _shown += _pageSize),
                        child: Text('عرض المزيد (${users.length - shown.length} إضافي)'),
                      ),
                    );
                  }
                  return _CustomerCard(user: shown[i], onChanged: _load);
                },
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// wa.me wants the number with country code and no symbols.
String _waNumber(String phone) => yemenMobile(phone);

class _CustomerCard extends StatelessWidget {
  const _CustomerCard({required this.user, required this.onChanged});

  final Map<String, dynamic> user;
  final VoidCallback onChanged;

  num _n(dynamic v) => num.tryParse('$v') ?? 0;

  (String, Tone) _payStatus() {
    final s = (user['pay_status'] ?? (_n(user['unpaid_count']) > 0 ? 'unpaid' : 'none')).toString();
    if (s == 'unpaid') {
      return user['has_overdue'] == true ? ('متأخر', Tone.danger) : ('غير مسدد', Tone.warning);
    }
    if (s == 'paid') return ('مدفوع', Tone.success);
    return ('لا يوجد فاتورة', Tone.neutral);
  }

  Widget _line(BuildContext context, IconData icon, String text, {int maxLines = 1}) {
    final muted = context.colors.onSurfaceVariant;
    return Padding(
      padding: const EdgeInsets.only(top: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(padding: const EdgeInsets.only(top: 1), child: Icon(icon, size: 15, color: muted)),
          const SizedBox(width: 8),
          Expanded(child: Text(text, maxLines: maxLines, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12.5, color: muted))),
        ],
      ),
    );
  }

  Widget _action(IconData icon, String label, VoidCallback onTap, {bool primary = false}) {
    const pad = EdgeInsets.symmetric(horizontal: 12);
    final style = ButtonStyle(
      padding: const WidgetStatePropertyAll(pad),
      minimumSize: const WidgetStatePropertyAll(Size(0, 40)),
      visualDensity: VisualDensity.compact,
    );
    final child = Row(mainAxisSize: MainAxisSize.min, children: [Icon(icon, size: 16), const SizedBox(width: 6), Text(label, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700))]);
    return primary ? FilledButton(onPressed: onTap, style: style, child: child) : OutlinedButton(onPressed: onTap, style: style, child: child);
  }

  @override
  Widget build(BuildContext context) {
    final muted = context.colors.onSurfaceVariant;
    final unpaidCount = _n(user['unpaid_count']);
    final unpaid = _n(user['unpaid_amount']);
    final (payLabel, payTone) = _payStatus();
    final profile = user['profile'] is Map ? user['profile'] as Map : null;
    final area = user['area'] is Map ? '${(user['area'] as Map)['name'] ?? ''}' : '';
    final router = user['router'] is Map ? '${(user['router'] as Map)['name'] ?? ''}' : '';
    final expired = DateTime.tryParse('${user['expiredAt'] ?? ''}');
    final lastPaid = DateTime.tryParse('${user['last_paid_at'] ?? ''}');
    final phone = '${user['phone'] ?? ''}'.trim();
    final lat = num.tryParse('${user['latitude']}');
    final lng = num.tryParse('${user['longitude']}');
    final name = _CustomersScreenState._nameOf(user);
    final ids = [user['customerId'], user['username']].where((s) => s != null && '$s'.isNotEmpty).join(' · ');
    final where = [router, area].where((s) => s.isNotEmpty).join(' · ');

    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => openCustomerSheet(context, user, onChanged),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(name.isEmpty ? '-' : name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
                        if (ids.isNotEmpty) Text(ids, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: muted)),
                      ],
                    ),
                  ),
                  const SizedBox(width: Gap.sm),
                  StatusPill.status('${user['status'] ?? ''}'),
                ],
              ),
              const SizedBox(height: 4),
              if (profile != null) _line(context, Icons.wifi_rounded, '${profile['name']} · ${formatCurrency(_n(profile['price']))}/bln'),
              if (where.isNotEmpty) _line(context, Icons.router_outlined, where),
              if (expired != null) _line(context, Icons.event_outlined, 'نشط حتى ${formatDate(expired.toLocal())}'),
              if ('${user['address'] ?? ''}'.isNotEmpty) _line(context, Icons.place_outlined, '${user['address']}', maxLines: 2),
              if (phone.isNotEmpty) _line(context, Icons.phone_outlined, phone),
              const Padding(padding: EdgeInsets.symmetric(vertical: Gap.md), child: Divider(height: 1)),
              Row(
                children: [
                  StatusPill(label: payLabel, tone: payTone),
                  const Spacer(),
                  if (unpaidCount > 0)
                    Text.rich(
                      TextSpan(
                        text: formatCurrency(unpaid),
                        style: TextStyle(fontSize: 13, fontWeight: FontWeight.w800, color: context.tone(Tone.danger)),
                        children: [TextSpan(text: ' · ${unpaidCount.toInt()} فاتورة', style: TextStyle(fontWeight: FontWeight.w500, fontSize: 12, color: muted))],
                      ),
                    )
                  else if (lastPaid != null)
                    Text('تم السداد ${formatDate(lastPaid.toLocal())}', style: TextStyle(fontSize: 12, color: muted)),
                ],
              ),
              const SizedBox(height: Gap.md),
              Wrap(
                spacing: Gap.sm,
                runSpacing: Gap.sm,
                children: [
                  if (unpaidCount > 0) _action(Icons.receipt_long_rounded, 'تحصيل', () => openCustomerSheet(context, user, onChanged), primary: true),
                  if (phone.isNotEmpty) ...[
                    _action(Icons.call_rounded, 'الهاتف', () => launchUrl(Uri.parse('tel:$phone'))),
                    if (_waNumber(phone).isNotEmpty) _action(Icons.chat_rounded, unpaidCount > 0 ? 'تذكير بفاتورة' : 'واتساب', () {
                      if (unpaidCount > 0) {
                        openCustomerSheet(context, user, onChanged);
                        return;
                      }
                      final text = Uri.encodeComponent('السلام عليكم، $name');
                      launchUrl(Uri.parse('https://wa.me/${_waNumber(phone)}?text=$text'), mode: LaunchMode.externalApplication);
                    }),
                  ],
                  if (lat != null && lng != null)
                    _action(Icons.directions_rounded, 'المسار', () => openRouteTo(context, lat, lng)),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Shared with BillingScreen — the detail sheet is the same everywhere a
/// customer row is tapped.
Future<void> openCustomerSheet(BuildContext context, Map<String, dynamic> user, VoidCallback onChanged) {
  return showDetailSheet<void>(
    context,
    header: DetailHeader(
      icon: Icons.person_rounded,
      tone: (num.tryParse('${user['unpaid_count']}') ?? 0) > 0 ? Tone.warning : Tone.success,
      title: (user['name'] ?? user['username'] ?? '-').toString(),
      subtitle: [user['username'], user['customerId']].whereType<String>().where((s) => s.isNotEmpty).join(' · '),
      status: StatusPill.status('${user['status'] ?? ''}'),
      figure: (num.tryParse('${user['unpaid_amount']}') ?? 0) > 0 ? formatCurrency(num.tryParse('${user['unpaid_amount']}') ?? 0) : null,
      figureLabel: 'مجموع الفواتير المفتوحة',
    ),
    sections: _customerSections(user, onChanged),
    actions: (_) => [
      if (user['latitude'] != null && user['longitude'] != null)
        ActionSpec(
          'الخريطة', Icons.map_outlined,
          () => launchUrl(Uri.parse('https://www.google.com/maps?q=${user['latitude']},${user['longitude']}'), mode: LaunchMode.externalApplication),
          kind: ActionKind.neutral,
        ),
    ],
  );
}

List<Widget> _customerSections(Map<String, dynamic> user, VoidCallback onChanged) {
  final profile = user['profile'] is Map ? user['profile'] : const {};
  final invoices = [for (final i in user['invoices'] is List ? user['invoices'] : const []) Map<String, dynamic>.from(i as Map)];
  final unpaid = invoices.where((i) => ['PENDING', 'OVERDUE', 'pending', 'overdue'].contains('${i['status']}')).toList();

  return [
    DetailSection(
      title: 'بيانات المشترك',
      rows: [
        InfoRow('الهاتف', str(user, 'phone')),
        InfoRow('العنوان', str(user, 'address')),
        InfoRow('الباقة', profile['name'] != null ? '${profile['name']} · ${formatCurrency(num.tryParse('${profile['price']}') ?? 0)}' : null),
        InfoRow('المنطقة', user['area'] is Map ? str(user['area'], 'name') : null),
        InfoRow('الراوتر', user['router'] is Map ? str(user['router'], 'name') : null),
        InfoRow('تاريخ الاستحقاق', str(user, 'expiredAt')?.split('T').first),
      ],
    ),
    if (unpaid.isNotEmpty)
      DetailSection(
        title: 'اختر فاتورة لعرض إجراءاتها (${unpaid.length})',
        rows: const [],
        trailing: Column(
          children: [
            for (final inv in unpaid)
              Builder(
                key: ValueKey(inv['id']),
                builder: (sheet) => _invoiceTile(sheet, user, inv, onChanged, unpaid.length == 1),
              ),
          ],
        ),
      ),
  ];
}

String _billTitle(Map<String, dynamic> inv) {
  final due = dateOf(inv, 'dueDate');
  return 'فاتورة ${inv['invoiceNumber']} · ${formatCurrency(numOf(inv, 'amount'))}'
      '\nالاستحقاق ${due == null ? 'غير محدد' : formatDate(due)}';
}

Map<String, dynamic> _billSelection(Map<String, dynamic> user, Map<String, dynamic> inv) => {
  'invoiceId': inv['id'],
  'userId': user['id'],
  'expectedAmount': inv['amount'],
  'expectedKind': inv['collectionKind'],
  'expectedInvoiceNumber': inv['invoiceNumber'],
  'expectedDueDate': inv['dueDate'],
};

// Bind each action to the same invoice row. Never infer the target from the
// ordering or from the amount (several bills can have the same total).
Widget _invoiceTile(BuildContext sheet, Map<String, dynamic> user, Map<String, dynamic> inv,
    VoidCallback onChanged, bool onlyBill) {
  final eligible = inv['id'] != null && inv['userId'] == user['id'] &&
      inv['transferPending'] != true && inv['collectionKind'] != null && numOf(inv, 'amount') > 0;
  final title = Text(_billTitle(inv), style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600));
  if (!eligible) {
    return ListTile(
      title: title,
      subtitle: Text(inv['transferPending'] == true ? 'إيصال التحويل قيد المراجعة' : 'تستلزم مراجعة الإدارة'),
    );
  }
  return ExpansionTile(
    initiallyExpanded: onlyBill,
    title: title,
    subtitle: Text('${inv['collectionLabel']} · ${inv['status'] == 'OVERDUE' ? 'متأخرة' : 'مفتوحة'}'),
    childrenPadding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
    children: [
      Wrap(
        spacing: Gap.sm,
        runSpacing: Gap.sm,
        children: [
          FilledButton(onPressed: () => _markPaid(sheet, user, inv, onChanged), child: const Text('تحصيل الفاتورة')),
          OutlinedButton(onPressed: () => _promise(sheet, user, inv, onChanged), child: const Text('وعد بالسداد')),
          if (_waNumber('${user['phone'] ?? ''}').isNotEmpty) ...[
            OutlinedButton(onPressed: () => _draft(sheet, user, inv, 'reminder'), child: const Text('تذكير واتساب')),
            OutlinedButton(onPressed: () => _draft(sheet, user, inv, 'payment-link'), child: const Text('رابط الدفع')),
          ],
        ],
      ),
    ],
  );
}

Future<void> _markPaid(BuildContext context, Map<String, dynamic> user, Map<String, dynamic> inv, VoidCallback onChanged) async {
  final method = await showModalBottomSheet<String>(
    context: context,
    builder: (ctx) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          ListTile(title: Text(_billTitle(inv))),
          for (final m in [('cash', 'نقدًا'), ('transfer', 'تحويل بنكي')])
            ListTile(
              leading: Icon(m.$1 == 'cash' ? Icons.payments_outlined : Icons.account_balance_outlined),
              title: Text(m.$2),
              onTap: () => Navigator.pop(ctx, m.$1),
            ),
        ],
      ),
    ),
  );
  if (method == null || !context.mounted) return;

  // A transfer needs a photo of the receipt: admin checks it before the
  // payment is final (same rule as the web portal and the API).
  String? proof;
  if (method == 'transfer') {
    proof = await _pickTransferProof(context);
    if (proof == null || !context.mounted) return;
  }

  final ok = await confirmAction(
    context,
    title: method == 'transfer' ? 'إرسال الإيصال للمراجعة؟' : 'تأكيد السداد النقدي؟',
    message: '${inv['collectionLabel'] ?? ''} · ${inv['number'] ?? inv['invoiceNumber'] ?? 'فاتورة'} ${formatCurrency(num.tryParse('${inv['amount']}') ?? 0)} — ${user['name'] ?? user['username']}\n${method == 'transfer' ? 'تبقى الفاتورة مفتوحة حتى اعتماد الإيصال.' : 'تأكد من استلام كامل المبلغ نقدًا.'}',
    confirmLabel: method == 'transfer' ? 'إرسال للمراجعة' : 'نعم، تم السداد',
  );
  if (!ok || !context.mounted) return;
  final done = await runAction(context, () async {
    final result = await ApiClient.instance.post('/api/collector/mark-paid', data: {
      ..._billSelection(user, inv),
      'paymentMethod': method,
      'expectedUserId': user['id'],
      if (proof != null) 'collectorProof': proof,
    });
    if (result is! Map || result['success'] != true || result['invoiceId'] != inv['id'] || result['status'] != (method == 'transfer' ? 'pending' : 'paid')) {
      throw ApiException('تعذر تأكيد حالة التحصيل. راجع الفاتورة قبل إعادة المحاولة.');
    }
  }, success: method == 'transfer' ? 'الإيصال قيد مراجعة الإدارة.' : 'تم تسجيل الدفعة النقدية.');
  if (done && context.mounted) {
    // Transfer menunggu pengecekan admin, jadi kuitansi hanya ditawarkan untuk tunai.
    if (method == 'cash') {
      final doPrint = await confirmAction(
        context,
        title: 'طباعة الإيصال؟',
        message: 'تم تسجيل الدفعة. هل تريد طباعة الإيصال على الطابعة الحرارية؟',
        confirmLabel: 'طباعة',
      );
      if (doPrint && context.mounted) {
        await showReceiptPrintSheet(
          context,
          ReceiptData(
            invoiceNumber: '${inv['number'] ?? inv['invoiceNumber'] ?? '-'}',
            customerName: '${user['name'] ?? user['username'] ?? '-'}',
            username: user['username']?.toString(),
            customerId: user['customerId']?.toString(),
            amount: num.tryParse('${inv['amount']}') ?? 0,
            method: method,
            paidAt: DateTime.now(),
            address: user['address']?.toString(),
          ),
        );
      }
    }
    if (context.mounted) Navigator.of(context).maybePop();
    onChanged();
  }
}

/// Photo of the transfer receipt as a data URL, the format the web portal sends.
Future<String?> _pickTransferProof(BuildContext context) async {
  final source = await showModalBottomSheet<ImageSource>(
    context: context,
    builder: (ctx) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const ListTile(title: Text('إيصال التحويل', style: TextStyle(fontWeight: FontWeight.w700))),
          ListTile(leading: const Icon(Icons.photo_camera_rounded), title: const Text('التقاط صورة بالكاميرا'), onTap: () => Navigator.pop(ctx, ImageSource.camera)),
          ListTile(leading: const Icon(Icons.photo_library_rounded), title: const Text('اختر من معرض الصور'), onTap: () => Navigator.pop(ctx, ImageSource.gallery)),
        ],
      ),
    ),
  );
  if (source == null) return null;
  final file = await ImagePicker().pickImage(source: source, maxWidth: 1200, imageQuality: 80);
  if (file == null) {
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('إيصال التحويل إلزامي لدفعات التحويل البنكي.')));
    }
    return null;
  }
  final bytes = await file.readAsBytes();
  final mime = file.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
  return 'data:$mime;base64,${base64Encode(bytes)}';
}

Future<void> _promise(BuildContext context, Map<String, dynamic> user, Map<String, dynamic> inv, VoidCallback onChanged) async {
  final picked = await showDatePicker(
    context: context,
    initialDate: DateTime.now().add(const Duration(days: 1)),
    firstDate: DateTime.now().add(const Duration(days: 1)),
    lastDate: DateTime.now().add(const Duration(days: 60)),
    helpText: 'وعد بسداد الفاتورة ${inv['invoiceNumber']}',
  );
  if (picked == null || !context.mounted) return;

  final confirmed = await confirmAction(
    context,
    title: 'تأكيد وعد السداد',
    message: '${_billTitle(inv)}\nموعد الوعد ${formatDate(picked)}',
    confirmLabel: 'تسجيل مع موقع الزيارة',
  );
  if (!confirmed || !context.mounted) return;

  // The backend rejects promises without coordinates — GPS is the proof
  // the collector actually visited the address.
  Position? pos;
  try {
    pos = await Geolocator.getCurrentPosition();
  } catch (_) {
    try {
      await Geolocator.requestPermission();
      pos = await Geolocator.getCurrentPosition();
    } catch (_) {}
  }
  if (!context.mounted) return;
  if (pos == null) {
    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('موقع GPS إلزامي — فعّل صلاحية الموقع ثم حاول مجددًا.')));
    return;
  }

  final done = await runAction(context, () async {
    final result = await ApiClient.instance.post('/api/collector/promise', data: {
      ..._billSelection(user, inv),
      'promiseDate': '${formatDate(picked)}T00:00:00+03:00',
      'latitude': pos!.latitude,
      'longitude': pos.longitude,
    });
    if (result is! Map || result['success'] != true || result['invoiceId'] != inv['id']) {
      throw ApiException('تعذّر التحقق من رقم الفاتورة. حدّث القائمة.');
    }
  }, success: 'تم تسجيل وعد سداد الفاتورة ${inv['invoiceNumber']}.');
  if (done && context.mounted) {
    Navigator.of(context).maybePop();
    onChanged();
  }
}

Future<void> _draft(BuildContext context, Map<String, dynamic> user, Map<String, dynamic> inv, String action) async {
  await runAction(context, () async {
    final data = await ApiClient.instance.post('/api/collector/invoice-draft', data: {
      ..._billSelection(user, inv),
      'action': action,
    });
    if (data is! Map || data['invoiceId'] != inv['id'] || data['invoiceNumber'] != inv['invoiceNumber'] ||
        data['phone'] != _waNumber('${user['phone']}') || data['message'] is! String) {
      throw ApiException('تغيّرت بيانات الفاتورة أو رقم المشترك. حدّث القائمة.');
    }
    if (!context.mounted) return;
    final ok = await confirmAction(
      context,
      title: action == 'payment-link' ? 'مشاركة رابط الدفع' : 'تذكير بالسداد',
      message: '${_billTitle(inv)}\n${user['name'] ?? user['username']} · +${data['phone']}\nراجع الرسالة في واتساب قبل إرسالها.',
      confirmLabel: 'فتح واتساب',
    );
    if (!ok || !context.mounted) return;
    final text = Uri.encodeComponent(data['message'] as String);
    try {
      if (await launchUrl(Uri.parse('https://wa.me/${data['phone']}?text=$text'), mode: LaunchMode.externalApplication)) return;
    } catch (_) {
      // No WhatsApp/browser handler available.
    }
    throw ApiException('تعذّر فتح واتساب. لم تُرسل الرسالة.');
  });
}
