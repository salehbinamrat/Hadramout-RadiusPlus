typedef SessionRow = Map<String, dynamic>;

class SessionPage {
  const SessionPage(this.sessions, this.page, this.totalPages, this.total, this.download, this.upload);

  final List<SessionRow> sessions;
  final int page;
  final int totalPages;
  final int total;
  final num download;
  final num upload;

  factory SessionPage.fromJson(dynamic response) {
    if (response is! Map || response['sessions'] is! List || response['stats'] is! Map || response['pagination'] is! Map) {
      throw const FormatException('بيانات الجلسات غير مكتملة.');
    }
    final stats = response['stats'] as Map;
    final pagination = response['pagination'] as Map;
    return SessionPage(
      (response['sessions'] as List).cast<SessionRow>().toList(),
      pagination['page'] as int,
      pagination['totalPages'] as int,
      (stats['total'] ?? pagination['total']) as int,
      stats['totalDownload'] as num,
      stats['totalUpload'] as num,
    );
  }
}

bool canDisconnect(SessionRow row) {
  final router = row['router'];
  if (router is! Map || router['id'] == 'unknown') return false;
  return [row['id'], row['username'], row['sessionId'], router['id']].every((value) => value is String && value.trim().isNotEmpty);
}

// A failed batch can still contain confirmed rows. Never infer success from HTTP 200.
Set<String> _confirmedRows(List<SessionRow> rows, dynamic response) {
  if (response is! Map || response['summary'] is! Map || response['results'] is! List) return {};
  final summary = response['summary'] as Map;
  final results = response['results'] as List;
  if (results.length != rows.length || results.any((r) => r is! Map)) return {};
  final bySession = {for (final r in results) r['sessionId']: r};
  final count = results.where((r) => r['success'] == true).length;
  if (bySession.length != rows.length ||
      summary['total'] != rows.length ||
      summary['successful'] != count ||
      summary['failed'] != rows.length - count ||
      response['success'] != (count == rows.length)) {
    return {};
  }
  final confirmed = <String>{};
  for (final row in rows) {
    final sessionId = row['sessionId'] as String;
    final result = bySession[sessionId];
    final method = sessionId.startsWith('local:') ? 'api' : 'coa';
    if (result != null && result['success'] == true && result['username'] == row['username'] && result['method'] == method) {
      confirmed.add(row['id'] as String);
    }
  }
  return confirmed;
}

Future<Set<String>> disconnectSessions(List<SessionRow> rows, Future<dynamic> Function(Map<String, dynamic>) send) async {
  final groups = <String, List<SessionRow>>{};
  for (final row in rows.where(canDisconnect)) {
    final routerId = row['router']['id'] as String;
    (groups[routerId] ??= []).add(row);
  }
  final confirmed = <String>{};
  for (final group in groups.entries) {
    final counts = <String, int>{};
    for (final row in group.value) {
      counts.update(row['sessionId'] as String, (n) => n + 1, ifAbsent: () => 1);
    }
    final unique = group.value.where((row) => counts[row['sessionId']] == 1).toList();
    if (unique.isEmpty) continue;
    final ids = unique.map((row) => row['sessionId'] as String).toList();
    try {
      final result = await send({'routerId': group.key, 'sessionIds': ids});
      confirmed.addAll(_confirmedRows(unique, result));
    } catch (_) {
      // Timeouts leave only this router's rows unconfirmed. Never replay a disconnect.
    }
  }
  return confirmed;
}
