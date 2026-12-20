import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../auth/auth_provider.dart';

import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/widgets/state_views.dart';
import '../../core/guides/guides.dart';

/// Daily cash reconciliation: what each collector took in on a date, broken
/// down per invoice, confirmed once the money is handed to the office.
/// This report aggregates the whole installation. Only global admins can open it.
class CollectorSettlementScreen extends StatefulWidget {
  const CollectorSettlementScreen({super.key});

  @override
  State<CollectorSettlementScreen> createState() => _CollectorSettlementScreenState();
}

class _CollectorSettlementScreenState extends State<CollectorSettlementScreen> {
  List<Map<String, dynamic>> _rows = [];
  bool _loading = true;
  String? _error;
  int _revision = 0;

  bool get _canConfirm {
    final user = context.read<AuthProvider>().user;
    return user != null && user.isSuperAdmin && user.can('keuangan.view') && user.can('keuangan.edit');
  }
  DateTime _date = DateTime.now();

  String get _dateParam => DateFormat('yyyy-MM-dd').format(_date);
  num get _dayTotal => _rows.fold<num>(0, (s, r) => s + numOf(r, 'total_amount'));

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final revision = ++_revision;
    if (context.read<AuthProvider>().user?.isSuperAdmin != true) {
      setState(() {
        _loading = false;
        _rows = [];
        _error = 'عرض التوريدات غير متاح لحسابك.';
      });
      return;
    }
    setState(() {
      _loading = _rows.isEmpty;
      _error = null;
    });
    try {
      final res = await ApiClient.instance.get('/api/collector/setoran', query: {'date': _dateParam});
      if (!mounted || revision != _revision) return;
      if (res is List) {
        // Collectors with nothing collected that day are noise here.
        _rows = res.map((e) => (e as Map).cast<String, dynamic>()).where((r) => numOf(r, 'invoice_count') > 0).toList();
      }
    } on ApiException catch (e) {
      if (mounted && revision == _revision) _error = e.message;
    } finally {
      if (mounted && revision == _revision) setState(() => _loading = false);
    }
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(context: context, initialDate: _date, firstDate: DateTime(2020), lastDate: DateTime.now());
    if (picked == null || !mounted) return;
    setState(() {
      _date = picked;
      _rows = [];
    });
    _load();
  }

  Future<void> _confirm(BuildContext ctx, Map<String, dynamic> r, {bool fromSheet = false}) async {
    if (!_canConfirm || !_rows.contains(r)) return;
    final date = _dateParam;
    final ok = await confirmAction(
      ctx,
      title: 'تأكيد التوريد',
      message: 'هل استلم المكتب مبلغ ${formatCurrency(numOf(r, 'total_amount'))} من ${str(r, 'collector_name')} ليوم ${formatDate(_date)}؟',
      confirmLabel: 'تم الاستلام',
    );
    if (!ok || !mounted || !ctx.mounted || date != _dateParam || !_rows.contains(r) || !_canConfirm) return;
    final done = await runAction(
      ctx,
      () async {
        final result = await ApiClient.instance.post('/api/collector/confirm-settlement', data: {
          'collectorId': r['collector_id'],
          'date': date,
          'expectedCount': r['invoice_count'],
          'expectedAmount': r['total_amount'],
        });
        if (result is! Map || result['success'] != true) throw ApiException('تعذّر تأكيد التسوية. حدّث القائمة.');
      },
      success: 'تم تأكيد التسوية.',
    );
    if (mounted && done) {
      if (fromSheet && ctx.mounted) Navigator.pop(ctx);
      _load();
    }
  }

  Future<void> _unconfirm(BuildContext sheet, Map<String, dynamic> r) async {
    if (!_canConfirm || !_rows.contains(r)) return;
    final date = _dateParam;
    final ok = await confirmAction(
      sheet,
      title: 'إلغاء التأكيد؟',
      message: 'سيعود توريد ${str(r, 'collector_name')} ليوم ${formatDate(_date)} إلى حالة غير مورَّد.',
      confirmLabel: 'إلغاء التأكيد',
      destructive: true,
    );
    if (!ok || !mounted || !sheet.mounted || date != _dateParam || !_rows.contains(r) || !_canConfirm) return;
    final done = await runAction(
      sheet,
      () async {
        final result = await ApiClient.instance.delete('/api/collector/confirm-settlement', query: {
          'collectorId': r['collector_id'],
          'date': date,
          'expectedCount': r['invoice_count'].toString(),
          'expectedAmount': r['total_amount'].toString(),
        });
        if (result is! Map || result['success'] != true) throw ApiException('تعذّر تأكيد التسوية. حدّث القائمة.');
      },
      success: 'تم إلغاء التأكيد.',
    );
    if (mounted && done) {
      if (sheet.mounted) Navigator.pop(sheet);
      _load();
    }
  }

  void _open(Map<String, dynamic> r) {
    final confirmed = r['confirmed_by'] != null;
    final invoices = ((r['invoices'] as List?) ?? []).map((e) => (e as Map).cast<String, dynamic>()).toList();
    showDetailSheet(
      context,
      header: DetailHeader(
        icon: Icons.badge_rounded,
        tone: confirmed ? Tone.success : Tone.warning,
        title: str(r, 'collector_name') ?? '-',
        subtitle: '${formatDate(_date)} · ${numOf(r, 'invoice_count')} فاتورة',
        status: StatusPill(label: confirmed ? 'مؤكد' : 'لم يُورّد', tone: confirmed ? Tone.success : Tone.warning),
        figureLabel: 'إجمالي المحصّل',
        figure: formatCurrency(numOf(r, 'total_amount')),
      ),
      sections: [
        DetailSection(
          title: 'التفاصيل',
          rows: [
            InfoRow('نقداً', formatCurrency(numOf(r, 'cash_amount'))),
            InfoRow('تحويل بنكي', formatCurrency(numOf(r, 'transfer_amount'))),
            InfoRow('تم التأكيد بواسطة', str(r, 'confirmed_by')),
            InfoRow('في', formatDateTimeOrNull(dateOf(r, 'confirmed_at'))),
          ],
        ),
        DetailSection(
          title: 'الفواتير المحصّلة',
          rows: invoices
              .map(
                (inv) => InfoRow(
                  str(inv, 'customerName') ?? str(inv, 'customerUsername') ?? '-',
                  '${formatCurrency(numOf(inv, 'amount'))} · ${(str(inv, 'paymentMethod') ?? 'نقدي')}${inv['has_proof'] == true ? ' · يوجد إيصال' : ''}',
                ),
              )
              .toList(),
        ),
      ],
      actions: (sheet) => !_canConfirm ? <ActionSpec>[] : confirmed
          ? [ActionSpec('إلغاء التأكيد', Icons.undo_rounded, () => _unconfirm(sheet, r), kind: ActionKind.danger)]
          : [ActionSpec('تأكيد التوريد', Icons.check_circle_rounded, () => _confirm(sheet, r, fromSheet: true), kind: ActionKind.success)],
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('توريدات المحصّلين'),
        actions: [const GuideAction(), IconButton(tooltip: 'اختر التاريخ', icon: const Icon(Icons.calendar_month_rounded), onPressed: _pickDate)],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(Gap.page, Gap.sm, Gap.page, 0),
            child: Card(
              clipBehavior: Clip.antiAlias,
              child: InkWell(
                onTap: _pickDate,
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: Gap.lg, vertical: Gap.md),
                  child: Row(
                    children: [
                      Expanded(
                        child: LabeledFigure(label: DateFormat('EEEE, d MMMM yyyy', 'ar').format(_date), value: formatCurrency(_dayTotal), valueSize: 18),
                      ),
                      Icon(Icons.edit_calendar_rounded, color: context.colors.onSurfaceVariant),
                    ],
                  ),
                ),
              ),
            ),
          ),
          Expanded(
            child: DataStateView(
              loading: _loading,
              error: _error,
              onRetry: _load,
              isEmpty: _rows.isEmpty,
              emptyIcon: Icons.badge_outlined,
              emptyMessage: 'لا توجد فواتير محصّلة في هذا التاريخ',
              emptyHint: 'اختر تاريخاً آخر عبر أيقونة التقويم.',
              child: RefreshableList(
                onRefresh: _load,
                itemCount: _rows.length,
                itemBuilder: (context, i) {
                  final r = _rows[i];
                  final confirmed = r['confirmed_by'] != null;
                  return EntityTile(
                    icon: Icons.badge_rounded,
                    tone: confirmed ? Tone.success : Tone.warning,
                    title: str(r, 'collector_name') ?? '-',
                    subtitle: '${numOf(r, 'invoice_count')} فاتورة · نقدي ${formatCurrency(numOf(r, 'cash_amount'))}',
                    meta: confirmed ? 'مؤكد بواسطة ${str(r, 'confirmed_by')}' : 'غير مؤكد',
                    trailing: AmountTrailing(
                      amount: formatCurrency(numOf(r, 'total_amount')),
                      pill: StatusPill(label: confirmed ? 'مستلم' : 'قيد الانتظار', tone: confirmed ? Tone.success : Tone.warning),
                    ),
                    onTap: () => _open(r),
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
