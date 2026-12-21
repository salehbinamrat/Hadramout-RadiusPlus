import 'dart:async';

import 'package:agent_app/features/sessions/session_page.dart';
import 'package:agent_app/features/sessions/sessions_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> result(String name, {String? next}) => {
  'sessions': [
    <String, dynamic>{'id': next ?? '9', 'username': name},
  ],
  'nextCursor': next,
  'hasMore': next != null,
  'partial': false,
  'stats': {'total': 5000},
};

void main() {
  test('session counts cannot be inferred from a partial or inconsistent reply', () {
    final row = result('one');
    expect(SessionPage.parse(row).total, 5000);
    for (final invalid in [
      null, {}, {...row, 'stats': {'total': 0}}, {...row, 'sessions': []},
      {...row, 'hasMore': true, 'nextCursor': '10'},
      {...row, 'sessions': [...row['sessions'], ...row['sessions']]},
    ]) {
      expect(() => SessionPage.parse(invalid), throwsFormatException);
    }
  });

  testWidgets('paging and a debounced search ignore stale sessions', (tester) async {
    const cursor = '9007199254740993';
    final pending = Completer<dynamic>();
    final calls = <Map<String, dynamic>>[];
    await tester.pumpWidget(MaterialApp(home: SessionsScreen(readPage: (query) async {
      calls.add(query);
      if (query['after'] != null) return pending.future;
      if (query['search'] == 'new') return result('recent');
      return result('first', next: cursor);
    })));
    await tester.pumpAndSettle();
    expect(find.text('first'), findsOneWidget);
    await tester.tap(find.byTooltip('الصفحة التالية'));
    await tester.pump();
    expect(calls.last['after'], cursor);
    await tester.enterText(find.byType(TextField), 'n');
    await tester.enterText(find.byType(TextField), 'new');
    await tester.pump(const Duration(milliseconds: 310));
    await tester.pumpAndSettle();
    expect(calls.length, 3);
    expect(calls.last.containsKey('after'), isFalse);
    pending.complete(result('old'));
    await tester.pumpAndSettle();
    expect(find.text('old'), findsNothing);
    expect(find.text('recent'), findsOneWidget);
  });
}
