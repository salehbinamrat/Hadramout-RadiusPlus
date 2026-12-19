import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:technician_app/core/api/api_client.dart';
import 'package:technician_app/core/theme/app_theme.dart';
import 'package:technician_app/features/network/network_screen.dart';

class _NetworkAdapter implements HttpClientAdapter {
  final calls = <RequestOptions>[];
  bool failOnce = false;

  @override
  Future<ResponseBody> fetch(RequestOptions request, Stream<Uint8List>? body, Future<void>? cancel) async {
    calls.add(request);
    final online = request.path.endsWith('/monitor');
    final label = online ? 'online-301' : 'offline-101';
    final search = request.queryParameters['search'];
    final n = online ? 301 : 101;
    final page = request.queryParameters['page'] as int;
    final total = search == null ? n : search == label ? 1 : 0;
    final first = (page - 1) * 30;
    final items = [
      for (int i = first; i < total && i < first + 30; i++)
        {
          'username': 'account-$i',
          (online ? 'customerName' : 'name'): search ?? 'account-$i',
          'status': 'active',
          'framedIp': '192.0.2.10',
        },
    ];
    final status = failOnce ? 503 : 200;
    failOnce = false;
    return ResponseBody.fromString(jsonEncode({
      (online ? 'sessions' : 'users'): items,
      'pagination': {'page':page, 'limit':30, 'total':total, 'totalPages':(total / 30).ceil()},
      (online ? 'stats' : 'summary'): {'online':301, 'offline':101, 'unknown':0, 'total':402, 'isolated':0},
      'routers': [{'id':'a','name':'أ'}, {'id':'b','name':'ب'}],
    }), status, headers:{Headers.contentTypeHeader: [Headers.jsonContentType]});
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  for (final online in [true,false]) {
    final label = online ? 'online-301' : 'offline-101';
    testWidgets('search reaches $label on page one, preserves retry and clears empty results', (tester) async {
      final adapter = _NetworkAdapter();
      ApiClient.instance.initForTest(adapter);
      tester.view.physicalSize = const Size(393, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(MaterialApp(
        theme: online ? AppTheme.light : AppTheme.dark,
        home: NetworkScreen(offline: !online),
      ));
      await tester.pumpAndSettle();
      await tester.tap(find.text('التالي'));
      await tester.pumpAndSettle();
      expect(adapter.calls.last.queryParameters['page'], 2);
      adapter.failOnce = true;
      await tester.enterText(find.byType(TextField), label);
      await tester.pump(const Duration(milliseconds: 350));
      await tester.pumpAndSettle();
      final previous = adapter.calls.last;
      expect(previous.path, online ? '/api/technician/monitor' : '/api/technician/offline');
      expect(previous.queryParameters['page'], 1);
      expect(previous.queryParameters['search'], label);
      await tester.tap(find.text('إعادة المحاولة'));
      await tester.pumpAndSettle();
      expect(adapter.calls.last.queryParameters, previous.queryParameters);
      expect(find.text('النتائج المطابقة 1'), findsOneWidget);
      expect(find.text(label, findRichText: true), findsWidgets);
      await tester.enterText(find.byType(TextField), 'missing');
      await tester.pump(const Duration(milliseconds: 350));
      await tester.pumpAndSettle();
      expect(find.text('لا توجد نتائج مطابقة للتصفية.'), findsOneWidget);
      await tester.tap(find.byTooltip('مسح البحث'));
      await tester.pump(const Duration(milliseconds: 350));
      await tester.pumpAndSettle();
      expect(adapter.calls.last.queryParameters.containsKey('search'), false);
      expect(find.text('التالي'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
}
