import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../core/api/api_client.dart';
import '../../core/crud/crud_list_screen.dart';
import '../../core/crud/lookups.dart';
import '../../core/crud/paging.dart';
import '../../core/files.dart';
import '../../core/formatters.dart';
import '../../core/forms/field_spec.dart';
import '../../core/forms/form_screen.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/widgets/state_views.dart';
import '../../core/guides/guides.dart';

/// Ledger: income/expense per period with add, edit, delete, categories
/// and export — the web Keuangan page.
class KeuanganScreen extends StatefulWidget {
  const KeuanganScreen({super.key});

  @override
  State<KeuanganScreen> createState() => _KeuanganScreenState();
}

class _KeuanganScreenState extends State<KeuanganScreen> {
  List<Map<String, dynamic>> _tx = [];
  Map<String, dynamic>? _stats;
  bool _loading = true;
  String? _error;
  String _period = 'month';
  String _type = 'all';
  int _generation = 0;
  bool _filteredTotal = false;

  (String, String)? get _range {
    final now = DateTime.now().toUtc().add(const Duration(hours: 3));
    final f = DateFormat('yyyy-MM-dd', 'en_US');
    switch (_period) {
      case 'today':
        return (f.format(now), f.format(now));
      case 'month':
        return (f.format(DateTime(now.year, now.month, 1)), f.format(DateTime(now.year, now.month + 1, 0)));
      case 'lastMonth':
        return (f.format(DateTime(now.year, now.month - 1, 1)), f.format(DateTime(now.year, now.month, 0)));
      default:
        return null;
    }
  }

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (!mounted) return;
    final generation = ++_generation;
    setState(() {
      _loading = _tx.isEmpty;
      _error = null;
    });
    try {
      final r = _range;
      Map<String, dynamic>? summary;
      var filtered = false;
      int? expected;
      final rows = await fetchAllPages(
        '/api/keuangan/transactions',
        listKey: 'transactions',
        pageSize: 200,
        query: {'type': _type, if (r != null) 'startDate': r.$1, if (r != null) 'endDate': r.$2},
        onFirst: (res) {
          if (res is! Map<String, dynamic>) return;
          expected = totalOf(res);
          filtered = res['resultStats'] is Map;
          summary = mapOf(res, filtered ? 'resultStats' : 'stats');
        },
      );
      if (!mounted || generation != _generation) return;
      if (summary?['balance'] is! num || summary?['totalIncome'] is! num ||
          summary?['totalExpense'] is! num || (expected != null && rows.length != expected) ||
          rows.map((row) => row['id']).toSet().length != rows.length) {
        throw ApiException('تعذّر تأكيد كل الحركات. أعد المحاولة أو اختر فترة أقصر.');
      }
      _stats = summary;
      _filteredTotal = filtered;
      _tx = rows;
    } on ApiException catch (e) {
      if (mounted && generation == _generation) _error = e.message;
    } finally {
      if (mounted && generation == _generation) setState(() => _loading = false);
    }
  }

  List<FieldSpec> _fields() => [
    const FieldSpec('type', 'النوع', type: FieldType.select, required: true, initial: 'INCOME', options: [('INCOME', 'الإيرادات'), ('EXPENSE', 'المصروفات')]),
    FieldSpec('categoryId', 'الفئة', type: FieldType.select, required: true, loadOptions: Lookups.keuanganCategories),
    const FieldSpec('amount', 'المبلغ (ر.ي)', type: FieldType.integer, required: true, min: 1),
    const FieldSpec('description', 'البيان', required: true),
    const FieldSpec('date', 'التاريخ', type: FieldType.date, required: true),
    const FieldSpec('reference', 'المرجع'),
    const FieldSpec('notes', 'ملاحظة', type: FieldType.multiline),
  ];

  Future<void> _add() async {
    final ok = await openForm(
      context,
      title: 'إضافة معاملة',
      fields: _fields(),
      initial: {'date': DateTime.parse(formatDate(DateTime.now().toUtc())), 'type': _type == 'EXPENSE' ? 'EXPENSE' : 'INCOME'},
      success: 'تم تسجيل المعاملة.',
      onSubmit: (v) => ApiClient.instance.post('/api/keuangan/transactions', data: v),
    );
    if (ok) _load();
  }

  Future<bool> _edit(BuildContext ctx, Map<String, dynamic> t) => openForm(
    ctx,
    title: 'تعديل المعاملة',
    fields: _fields(),
    initial: {...t, 'categoryId': mapOf(t, 'category')?['id'] ?? t['categoryId'], 'notes': (str(t, 'notes')?.startsWith('{') ?? false) ? null : t['notes']},
    success: 'تم حفظ المعاملة.',
    onSubmit: (v) => ApiClient.instance.put('/api/keuangan/transactions', data: {'id': t['id'], ...v}),
  );

  Future<bool> _delete(BuildContext ctx, Map<String, dynamic> t) async {
    final ok = await confirmAction(
      ctx,
      title: 'حذف المعاملة؟',
      message: 'سيتم حذف "${t['description']}" (${formatCurrency(numOf(t, 'amount'))}) من دفتر الصندوق.',
      confirmLabel: 'حذف',
      destructive: true,
    );
    if (!ok || !ctx.mounted) return false;
    return runAction(ctx, () => ApiClient.instance.delete('/api/keuangan/transactions', query: {'id': t['id']}), success: 'تم حذف المعاملة.');
  }

  Future<void> _export() async {
    final r = _range;
    await downloadAndShare(
      context,
      '/api/keuangan/export',
      'الحركة-المالية-${formatDate(DateTime.now().toUtc())}.xlsx',
      query: {'format': 'excel', 'type': _type, if (r != null) 'startDate': r.$1, if (r != null) 'endDate': r.$2},
    );
  }

  void _open(Map<String, dynamic> t) {
    final income = t['type'] == 'INCOME';
    showDetailSheet(
      context,
      header: DetailHeader(
        icon: income ? Icons.south_west_rounded : Icons.north_east_rounded,
        tone: income ? Tone.success : Tone.danger,
        title: str(t, 'description') ?? '-',
        subtitle: str(mapOf(t, 'category'), 'name'),
        status: StatusPill(label: income ? 'الإيرادات' : 'المصروفات', tone: income ? Tone.success : Tone.danger),
        figureLabel: 'المبلغ',
        figure: formatCurrency(numOf(t, 'amount')),
      ),
      sections: [
        DetailSection(
          rows: [
            InfoRow('التاريخ', formatDateTimeOrNull(dateOf(t, 'date'))),
            InfoRow('المرجع', str(t, 'reference'), copyable: true),
            InfoRow('سُجّل بواسطة', str(t, 'createdBy')),
            // notes is sometimes a JSON blob written by automated flows;
            // only show it when it reads as a human note.
            InfoRow('ملاحظة', (str(t, 'notes')?.startsWith('{') ?? true) ? null : str(t, 'notes')),
          ],
        ),
      ],
      actions: (sheet) => [
        ActionSpec('تعديل', Icons.edit_rounded, () async {
          if (await _edit(sheet, t)) {
            if (sheet.mounted) Navigator.pop(sheet);
            _load();
          }
        }),
        ActionSpec('حذف', Icons.delete_outline_rounded, () async {
          if (await _delete(sheet, t)) {
            if (sheet.mounted) Navigator.pop(sheet);
            _load();
          }
        }, kind: ActionKind.danger),
      ],
    );
  }

  void _setPeriod(String v) {
    setState(() {
      _period = v;
      _tx = [];
    });
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final s = _stats;
    return Scaffold(
      appBar: AppBar(
        title: const Text('سجل المعاملات'),
        actions: [
          const GuideAction(),
          PopupMenuButton<String>(
            tooltip: 'نوع المعاملة',
            icon: Icon(Icons.filter_list_rounded, color: _type == 'all' ? null : context.colors.primary),
            onSelected: (v) {
              setState(() {
                _type = v;
                _tx = [];
              });
              _load();
            },
            itemBuilder: (_) => [
              CheckedPopupMenuItem(value: 'all', checked: _type == 'all', child: const Text('الكل')),
              CheckedPopupMenuItem(value: 'INCOME', checked: _type == 'INCOME', child: const Text('الإيرادات')),
              CheckedPopupMenuItem(value: 'EXPENSE', checked: _type == 'EXPENSE', child: const Text('المصروفات')),
            ],
          ),
          PopupMenuButton<String>(
            onSelected: (v) async {
              if (v == 'categories') {
                await CrudListScreen.open(context, keuanganCategoriesConfig());
              } else {
                await _export();
              }
            },
            itemBuilder: (_) => const [
              PopupMenuItem(
                value: 'categories',
                child: ListTile(leading: Icon(Icons.category_rounded), title: Text('الفئة'), contentPadding: EdgeInsets.zero),
              ),
              PopupMenuItem(
                value: 'export',
                child: ListTile(leading: Icon(Icons.ios_share_rounded), title: Text('تصدير Excel'), contentPadding: EdgeInsets.zero),
              ),
            ],
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(onPressed: _add, icon: const Icon(Icons.add_rounded), label: const Text('المعاملة')),
      body: Column(
        children: [
          FilterChipRow(
            options: const [('today', 'اليوم'), ('month', 'هذا الشهر'), ('lastMonth', 'الشهر الماضي'), ('all', 'الكل')],
            selected: _period,
            onSelected: _setPeriod,
          ),
          Expanded(
            child: DataStateView(
              loading: _loading,
              error: _error,
              onRetry: _load,
              isEmpty: false,
              emptyIcon: Icons.account_balance_outlined,
              emptyMessage: '',
              child: RefreshableList(
                onRefresh: _load,
                hasFab: true,
                header: s == null
                    ? null
                    : Card(
                        child: Padding(
                          padding: const EdgeInsets.all(Gap.md),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              LabeledFigure(label: _filteredTotal ? 'رصيد النتائج' : 'رصيد الفترة', value: formatCurrency(numOf(s, 'balance')), valueSize: 24),
                              const SizedBox(height: Gap.md),
                              const Divider(),
                              const SizedBox(height: Gap.md),
                              Row(
                                children: [
                                  Expanded(
                                    child: LabeledFigure(
                                      label: 'الإيرادات · ${numOf(s, 'incomeCount')}',
                                      value: formatCurrency(numOf(s, 'totalIncome')),
                                      color: context.tone(Tone.success),
                                      valueSize: 15,
                                    ),
                                  ),
                                  Expanded(
                                    child: LabeledFigure(
                                      label: 'المصروفات · ${numOf(s, 'expenseCount')}',
                                      value: formatCurrency(numOf(s, 'totalExpense')),
                                      color: context.tone(Tone.danger),
                                      valueSize: 15,
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                itemCount: _tx.isEmpty ? 1 : _tx.length,
                itemBuilder: (context, i) {
                  if (_tx.isEmpty) {
                    return Padding(
                      padding: const EdgeInsets.symmetric(vertical: Gap.xl),
                      child: Center(
                        child: Text('لا توجد معاملات في هذه الفترة.', style: TextStyle(color: context.colors.onSurfaceVariant)),
                      ),
                    );
                  }
                  final t = _tx[i];
                  final income = t['type'] == 'INCOME';
                  return EntityTile(
                    icon: income ? Icons.south_west_rounded : Icons.north_east_rounded,
                    tone: income ? Tone.success : Tone.danger,
                    title: str(t, 'description') ?? '-',
                    subtitle: str(mapOf(t, 'category'), 'name'),
                    meta: formatDateOrNull(dateOf(t, 'date')),
                    trailing: Text(
                      '${income ? '+' : '−'}${formatCurrency(numOf(t, 'amount'))}',
                      style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13, color: context.tone(income ? Tone.success : Tone.danger)),
                    ),
                    onTap: () => _open(t),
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

/// Kategori transaksi — the web Keuangan page's category manager.
CrudConfig keuanganCategoriesConfig() => CrudConfig(
  title: 'تصنيفات المالية',
  noun: 'الفئة',
  icon: Icons.category_rounded,
  fetch: (_) => ApiClient.instance.get('/api/keuangan/categories'),
  listKey: 'categories',
  filters: const [('all', 'الكل'), ('INCOME', 'الإيرادات'), ('EXPENSE', 'المصروفات')],
  filterOf: (c) => str(c, 'type'),
  initialFilter: 'all',
  titleOf: (c) => str(c, 'name') ?? '-',
  subtitleOf: (c) => c['type'] == 'INCOME' ? 'الإيرادات' : 'المصروفات',
  metaOf: (c) => str(c, 'description'),
  toneOf: (c) => c['type'] == 'INCOME' ? Tone.success : Tone.danger,
  statusOf: (c) => c['isActive'] == false ? const StatusPill(label: 'غير نشط', tone: Tone.neutral) : null,
  fields: (c) => [
    const FieldSpec('name', 'اسم الفئة', required: true),
    const FieldSpec('type', 'النوع', type: FieldType.select, required: true, initial: 'INCOME', options: [('INCOME', 'الإيرادات'), ('EXPENSE', 'المصروفات')]),
    const FieldSpec('description', 'الوصف'),
    if (c != null) const FieldSpec('isActive', 'نشط', type: FieldType.toggle, initial: true),
  ],
  create: CrudRoutes.postTo('/api/keuangan/categories'),
  update: CrudRoutes.putWithBodyId('/api/keuangan/categories'),
  delete: CrudRoutes.deleteWithQueryId('/api/keuangan/categories'),
);
