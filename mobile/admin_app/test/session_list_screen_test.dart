import 'dart:convert';
import 'dart:typed_data';

import 'package:admin_app/core/api/api_client.dart';
import 'package:admin_app/core/theme/app_theme.dart';
import 'package:admin_app/features/sessions/session_list_screen.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'test_support.dart';

class _SessionApi implements HttpClientAdapter {
  bool partial = false;
  final pages = <int>[];
  final requests = <Object>[];

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    Object response;
    if (options.path == '/api/sessions/disconnect') {
      requests.add(options.data as Object);
      response = {
        'success': false,
        'summary': {'total': 2, 'successful': 1, 'failed': 1},
        'results': [
          {'sessionId': 's100', 'username': 'user100', 'success': true, 'method': 'coa'},
          {'sessionId': 's101', 'success': false},
        ],
      };
    } else {
      final page = int.parse(options.uri.queryParameters['page']!);
      pages.add(page);
      final total = requests.isEmpty ? 150 : 149;
      response = {
        'freshness': {'ready': partial ? 1 : 2, 'expected': 2, 'pending': 0, 'stale': 0},
        'sessions': [
          for (var i = (page - 1) * 100; i < 150 && i < page * 100; i++)
            if (i != 100 || requests.isEmpty)
              {'id': 'r$i', 'sessionId': 's$i', 'username': 'user$i', 'router': {'id': 'nas', 'name': 'R1'}},
        ],
        'pagination': {'page': page, 'total': total, 'totalPages': 2, 'limit': 100},
        'stats': {'total': total, 'totalDownload': 2048, 'totalUpload': 1024},
      };
    }
    return ResponseBody.fromString(jsonEncode(response), 200, headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    });
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  testWidgets('partial readings remain visible when switching pages', (tester) async {
    final api = _SessionApi()..partial = true;
    ApiClient.instance.initForTest(api);
    await tester.pumpWidget(AuthMaterialApp(theme: AppTheme.light, home: const SessionListScreen()));
    await tester.pumpAndSettle();
    expect(find.text('150 (جزئي)'), findsOneWidget);
    await tester.tap(find.text('التالي'));
    await tester.pumpAndSettle();
    expect(find.textContaining('بيانات جزئية'), findsOneWidget);
    api.partial = false;
    await tester.tap(find.textContaining('إعادة القراءة'));
    await tester.pumpAndSettle();
    expect(api.pages, [1, 2, 2]);
    expect(find.text('150'), findsOneWidget);
    expect(find.textContaining('بيانات جزئية'), findsNothing);
  });

  testWidgets('the operator sees all 150 sessions and only unconfirmed rows stay selected', (tester) async {
    final api = _SessionApi();
    ApiClient.instance.initForTest(api);
    await tester.pumpWidget(AuthMaterialApp(theme: AppTheme.light, home: const SessionListScreen()));
    await tester.pumpAndSettle();
    expect(find.text('150'), findsOneWidget);
    await tester.tap(find.text('التالي'));
    await tester.pumpAndSettle();
    expect(find.text('user100'), findsOneWidget);
    await tester.tap(find.byType(Checkbox).first);
    await tester.pumpAndSettle();
    await tester.tap(find.byType(Checkbox).at(1));
    await tester.pumpAndSettle();
    await tester.tap(find.text('قطع الجلسات المحددة (2)'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'قطع الاتصال'));
    await tester.pumpAndSettle();
    expect(api.pages, [1, 2, 2]);
    expect(api.requests.single, {'routerId': 'nas', 'sessionIds': ['s100', 's101']});
    expect(find.textContaining('تأكد فصل 1 من 2'), findsOneWidget);
    expect(find.text('قطع الجلسات المحددة (1)'), findsOneWidget);
    expect(find.text('149'), findsOneWidget);
  });
}
