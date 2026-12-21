/// Keep the accounting key as a string so large session IDs survive paging.
class SessionPage {
  SessionPage._(this.items, this.total, this.next, this.partial);

  final List<Map<String, dynamic>> items;
  final int total;
  final String? next;
  final bool partial;

  factory SessionPage.parse(dynamic response) {
    const invalid = FormatException('تعذّر التحقق من بيانات الجلسات.');
    if (response is! Map || response['stats'] is! Map || response['partial'] is! bool) {
      throw invalid;
    }
    final rows = response['sessions'];
    final total = response['stats']['total'];
    final next = response['nextCursor'];
    if (rows is! List || total is! int || total < rows.length || rows.length > 50 ||
        (total > 0 && rows.isEmpty) || response['hasMore'] != (next != null)) {
      throw invalid;
    }
    final ids = <String>{};
    final items = <Map<String, dynamic>>[];
    for (final row in rows) {
      if (row is! Map<String, dynamic>) throw invalid;
      final id = row['id'];
      if (id is! String || !RegExp(r'^[1-9][0-9]{0,18}$').hasMatch(id) ||
          !ids.add(id) || row['username'] is! String) {
        throw invalid;
      }
      items.add(row);
    }
    if (next != null && (items.isEmpty || next != items.last['id'])) throw invalid;
    return SessionPage._(items, total, next as String?, response['partial'] as bool);
  }
}
