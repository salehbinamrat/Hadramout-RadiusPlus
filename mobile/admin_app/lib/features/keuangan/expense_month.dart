import '../../core/api/api_client.dart';
import '../../core/crud/crud_list_screen.dart' show Json;
import '../../core/forms/field_spec.dart' show extractList;

/// Both the register and the selection form require a complete month.
Future<Json> loadExpenseMonth(String month) async {
  final changed = ApiException('تغيّرت قائمة المصروفات أو لم تكتمل. حدّث الشهر وأعد المحاولة.');
  final rows = <Json>[];
  final seen = <String>{};
  late Json first;
  String? after;
  var total = 0;
  do {
    final page = await ApiClient.instance.get('/api/keuangan/expenses', query: {
      'month': month,
      if (after != null) 'after': after,
    });
    if (page is! Json || page['success'] != true || page['month'] != month || page['expenses'] is! List) {
      throw changed;
    }
    if (after == null) first = page;
    if (page['totalCount'] != first['totalCount'] || page['totalExpense'] != first['totalExpense']) throw changed;
    final entries = extractList(page['expenses']);
    for (final entry in entries) {
      final id = entry['id'];
      final amount = entry['amount'];
      if (id is! String || id.isEmpty || !seen.add(id) || amount is! int) throw changed;
      rows.add(entry);
      total += amount;
    }
    final next = page['nextCursor'];
    if (next != null && (next is! String || entries.isEmpty || next != entries.last['id'] ||
        first['totalCount'] is! int || rows.length >= (first['totalCount'] as int))) {
      throw changed;
    }
    after = next as String?;
  } while (after != null);
  if (rows.length != first['totalCount'] || total != first['totalExpense']) throw changed;
  return {...first, 'expenses': rows, 'nextCursor': null};
}

/// Replaying a request after a lost response uses the same source IDs.
/// Amounts, categories and Aden calendar dates are derived by the server.
Future<({int created, int skipped})> repeatExpenses(String month, List<Json> rows) async {
  var created = 0;
  var skipped = 0;
  String? batchRef;
  for (var i = 0; i < rows.length; i += 500) {
    final items = [
      for (final row in rows.skip(i).take(500)) {'id': row['id'], 'updatedAt': row['updatedAt']},
    ];
    final result = await ApiClient.instance.post('/api/keuangan/expenses/repeat', data: {'month': month, 'items': items});
    if (result is! Json || result['success'] != true || result['batchRef'] is! String ||
        (batchRef != null && batchRef != result['batchRef']) ||
        result['created'] is! int || result['skipped'] is! int || result['created'] + result['skipped'] != items.length) {
      throw ApiException('تعذّر تأكيد عدد المصروفات المنسوخة.');
    }
    batchRef = result['batchRef'] as String;
    created += result['created'] as int;
    skipped += result['skipped'] as int;
  }
  return (created: created, skipped: skipped);
}
