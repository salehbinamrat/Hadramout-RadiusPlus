import 'package:admin_app/features/sessions/session_actions.dart';
import 'package:flutter_test/flutter_test.dart';

SessionRow row(String id, String router, String session) => {
  'id': id, 'username': 'shared', 'sessionId': session, 'router': {'id': router},
};

void main() {
  test('the server provides the total and traffic, including sessions on other pages', () {
    final data = SessionPage.fromJson({
      'sessions': List.generate(100, (i) => row('$i', 'a', '$i')),
      'pagination': {'page': 1, 'limit': 100, 'total': 150, 'totalPages': 2},
      'stats': {'total': 150, 'totalDownload': 90000, 'totalUpload': 20000},
    });
    expect(data.sessions.length, 100);
    expect(data.total, 150);
    expect(data.totalPages, 2);
    expect((data.download, data.upload), (90000, 20000));
  });

  test('only the row confirmed by the correct router and method is removed', () async {
    final sent = <Map<String, dynamic>>[];
    const localId = 'local:routerB:pppoe:*1:shared';
    final confirmed = await disconnectSessions([
      row('1', 'routerA', 'same'),
      row('2', 'routerB', 'same'),
      row('3', 'routerB', localId),
      row('4', 'routerB', ''),
      row('5', 'unknown', 'orphan'),
    ], (request) async {
      sent.add(request);
      if (request['routerId'] == 'routerA') throw Exception('timeout');
      return {
        'success': false,
        'summary': {'total': 2, 'successful': 1, 'failed': 1},
        'results': [
          {'sessionId': localId, 'username': 'shared', 'method': 'api', 'success': true},
          {'sessionId': 'same', 'success': false},
        ],
      };
    });
    expect(sent, [
      {'routerId': 'routerA', 'sessionIds': ['same']},
      {'routerId': 'routerB', 'sessionIds': ['same', localId]},
    ]);
    expect(confirmed, {'3'});
  });

  test('a rejected, missing or mismatched acknowledgment is not a success', () async {
    final rows = [row('1', 'a', 's1')];
    for (final response in [
      null,
      {'success': false},
      {
        'success': false,
        'summary': {'total': 1, 'successful': 0, 'failed': 1},
        'results': [{'sessionId': 's1', 'success': false}],
      },
      {
        'success': true,
        'summary': {'total': 1, 'successful': 1, 'failed': 0},
        'results': [{'sessionId': 'other', 'username': 'shared', 'method': 'coa', 'success': true}],
      },
    ]) {
      expect(await disconnectSessions(rows, (_) async => response), isEmpty);
    }
  });
}
