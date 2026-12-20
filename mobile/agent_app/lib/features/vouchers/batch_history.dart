import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/widgets/dialogs.dart';
import '../auth/auth_provider.dart';
import '../print/voucher_print.dart';

/// Only issue receipts are listed. Fetch fresh stock on every print attempt.
class BatchHistory extends StatefulWidget {
  const BatchHistory({super.key});

  @override
  State<BatchHistory> createState() => _BatchHistoryState();
}

class _BatchHistoryState extends State<BatchHistory> {
  static const _path = '/api/agent/voucher-batches';
  late final _owner = context.read<AuthProvider>().user;
  final _generation = ApiClient.instance.uploads.generation;
  int _page = 1;
  bool _more = false;
  bool _busy = true;
  String? _error;
  List<Map<String, dynamic>> _items = [];

  bool get _current => mounted && _owner != null &&
      identical(context.read<AuthProvider>().user, _owner) &&
      _generation == ApiClient.instance.uploads.generation;

  @override
  void initState() {
    super.initState();
    _load(1);
  }

  Future<void> _load(int page) async {
    if (!_current) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final data = await ApiClient.instance.get(_path, query: {'page': page});
      if (!_current) return;
      if (data is! Map || data['page'] != page || data['batches'] is! List) {
        throw const FormatException();
      }
      _items = List<Map<String, dynamic>>.from(data['batches']);
      _more = data['hasMore'] == true;
      _page = page;
    } catch (e) {
      _error = e is ApiException ? e.message : 'تعذر قراءة سجل الدفعات';
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _print(Map<String, dynamic> item) async {
    if (_busy || !_current) return;
    setState(() => _busy = true);
    try {
      final data = await ApiClient.instance.get(_path, query: {'batchCode': item['batchCode']});
      if (!mounted || !_current) return;
      final cards = readBatchStock(item, data);
      if (cards.isEmpty) {
        showToast(context, 'لا توجد كروت متاحة للطباعة في هذه الدفعة.');
        return;
      }
      final selected = cards.map((card) => card['id'] as String).toSet();
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(builder: (ctx, update) => AlertDialog(
          title: Text(item['profileName']),
          content: SizedBox(
            width: 360,
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Text('المتاح ${cards.length} من ${item['quantity']} كرت. حدد ما تبقى بعد فحص الورق. لن يُخصم مبلغ جديد.'),
              CheckboxListTile(
                title: Text('تحديد الكل · ${selected.length}'),
                value: selected.length == cards.length,
                onChanged: (all) => update(() {
                  selected.clear();
                  if (all == true) selected.addAll(cards.map((card) => card['id'] as String));
                }),
              ),
              Flexible(child: SizedBox(
                height: 260,
                child: ListView.builder(
                  itemCount: cards.length,
                  itemBuilder: (_, index) {
                    final card = cards[index];
                    final id = card['id'] as String;
                    return CheckboxListTile(
                      title: Text(card['code'], textDirection: TextDirection.ltr),
                      value: selected.contains(id),
                      onChanged: (checked) => update(() {
                        if (checked == true) {
                          selected.add(id);
                        } else {
                          selected.remove(id);
                        }
                      }),
                    );
                  },
                ),
              )),
            ]),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('رجوع')),
            FilledButton(onPressed: selected.isEmpty ? null : () => Navigator.pop(ctx, true), child: const Text('خيارات الطباعة')),
          ],
        )),
      );
      if (mounted && _current && confirmed == true) {
        await showVoucherPrintSheet(context, cards.where((card) => selected.contains(card['id'])).toList());
      }
    } catch (e) {
      if (mounted && _current) showToast(context, e is ApiException ? e.message : 'تعذر التحقق من الدفعة.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    return Scaffold(
      appBar: AppBar(title: const Text('دفعات الإصدار'), actions: [
        IconButton(tooltip: 'تحديث', onPressed: _busy ? null : () => _load(1), icon: const Icon(Icons.refresh)),
      ]),
      body: !_current || auth.status != AuthStatus.authenticated
          ? const Center(child: Text('تغيّرت الجلسة. افتح السجل مجددًا.'))
          : SafeArea(child: Column(children: [
              if (_busy) const LinearProgressIndicator(),
              if (_error != null) Text(_error!),
              if (!_busy && _items.isEmpty && _error == null)
                const Expanded(child: Center(child: Text('لا توجد دفعات مسجّلة بعد'))),
              if (_items.isNotEmpty)
                Expanded(child: ListView.builder(
                  itemCount: _items.length,
                  itemBuilder: (_, index) {
                    final item = _items[index];
                    final date = formatDateTimeOrNull(dateOf(item, 'createdAt')) ?? '';
                    return Card(
                      margin: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                      child: ListTile(
                        title: Text("${item['profileName']} · ${item['quantity']} كرت"),
                        subtitle: Text("$date\n${item['payment'] == 'CREDIT' ? 'آجل' : 'الخصم'} ${formatCurrency(numOf(item, 'totalCost'))}\nالعمولة ${formatCurrency(numOf(item, 'totalCommission'))}\n${item['batchCode']}"),
                        trailing: IconButton(
                          tooltip: 'طباعة الكروت المتاحة',
                          icon: const Icon(Icons.print_outlined),
                          onPressed: _busy ? null : () => _print(item),
                        ),
                      ),
                    );
                  },
                )),
              Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
                TextButton(onPressed: _busy || _page <= 1 ? null : () => _load(_page - 1), child: const Text('السابق')),
                Text('$_page'),
                TextButton(onPressed: _busy || !_more ? null : () => _load(_page + 1), child: const Text('التالي')),
              ]),
            ])),
    );
  }
}

List<Map<String, dynamic>> readBatchStock(Map<String, dynamic> item, dynamic data) {
  if (data is! Map || item['batchCode'] is! String || data['batchCode'] != item['batchCode'] ||
      data['quantity'] != item['quantity'] || data['vouchers'] is! List) {
    throw const FormatException();
  }
  final quantity = item['quantity'];
  final rows = data['vouchers'] as List;
  if (quantity is! int || quantity < 1 || quantity > 500 || rows.length > quantity) {
    throw const FormatException();
  }
  final ids = <String>{};
  final codes = <String>{};
  return rows.map((row) {
    if (row is! Map) throw const FormatException();
    final id = row['id'];
    final code = row['code'];
    if (id is! String || id.isEmpty || !ids.add(id) ||
        code is! String || code.isEmpty || !codes.add(code.toLowerCase())) {
      throw const FormatException();
    }
    return <String, dynamic>{'id': id, 'code': code};
  }).toList();
}
