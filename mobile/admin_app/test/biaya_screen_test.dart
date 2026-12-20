import 'dart:convert';

import 'package:admin_app/core/api/api_client.dart';
import 'package:admin_app/core/formatters.dart';
import 'package:admin_app/core/theme/app_theme.dart';
import 'package:admin_app/features/keuangan/biaya_screen.dart';
import 'package:admin_app/features/keuangan/expense_month.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'test_support.dart';
import 'package:intl/date_symbol_data_local.dart';

/// Answers like GET /api/keuangan/expenses and records writes.
class _Fixtures implements HttpClientAdapter {
  final requests = <RequestOptions>[];
  final saved = <String>{};
  bool large = false;
  bool loseReply = false;

  static Map<String, dynamic> _month(String m) => {
    'success': true,
    'month': m,
    'totalCount': 2,
    'nextCursor': null,
    'totalIncome': 182750000,
    'totalExpense': 41000000,
    'totalExpensePrev': 38500000,
    'net': 141750000,
    'byCategory': [
      {'id': 'bw', 'name': 'Bandwidth & Upstream', 'isActive': true, 'amount': 35000000, 'count': 1, 'previousAmount': 35000000},
      {'id': 'gaji', 'name': 'رواتب الموظفين', 'isActive': true, 'amount': 6000000, 'count': 1, 'previousAmount': 3500000},
      {'id': 'sewa', 'name': 'Sewa Tempat', 'isActive': true, 'amount': 0, 'count': 0, 'previousAmount': 0},
    ],
    'expenses': [
      {'id': '$m-1', 'updatedAt': '2036-01-05T03:00:00.000Z', 'categoryId': 'bw', 'amount': 35000000, 'description': 'Bayar bandwidth upstream 1 Gbps', 'date': '$m-05T03:00:00Z', 'createdBy': 'admin', 'category': {'id': 'bw', 'name': 'Bandwidth & Upstream'}},
      {'id': '$m-2', 'updatedAt': '2036-01-30T03:00:00.000Z', 'categoryId': 'gaji', 'amount': 6000000, 'description': 'رواتب الفنيين الميدانيين', 'date': '$m-30T03:00:00Z', 'createdBy': 'admin', 'category': {'id': 'gaji', 'name': 'رواتب الموظفين'}},
    ],
  };

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    requests.add(options);
    Map<String, dynamic> body = {'success': true};
    if (options.path == '/api/keuangan/expenses' && options.method == 'GET') {
      final month = options.queryParameters['month'] as String;
      body = _month(month);
      if (large) {
        final after = options.queryParameters['after'];
        final start = after == null ? 1 : 1001;
        body['totalCount'] = 1001;
        body['totalExpense'] = 501501;
        body['nextCursor'] = after == null ? '1000' : null;
        body['expenses'] = [
          for (var i = start; i <= (start == 1 ? 1000 : 1001); i++)
            {'id': '$i', 'amount': i, 'updatedAt': '2036-01-05T03:00:00.000Z'},
        ];
      }
    } else if (options.path == '/api/keuangan/expenses/repeat' && options.method == 'POST') {
      final items = (options.data as Map)['items'] as List;
      final created = items.where((item) => saved.add(item['id'] as String)).length;
      if (loseReply) {
        loseReply = false;
        throw DioException(requestOptions: options, type: DioExceptionType.receiveTimeout);
      }
      body = {'success': true, 'batchRef': 'EXP-2036-01-2036-02', 'created': created, 'skipped': items.length - created};
    }
    return ResponseBody.fromString(jsonEncode(body), 200, headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    });
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  late _Fixtures fixtures;

  setUpAll(() async {
    await initializeDateFormatting('ar', null);
    final loader = FontLoader('Cairo')..addFont(rootBundle.load('assets/fonts/Cairo-Regular.ttf'));
    await loader.load();
  });

  setUp(() {
    fixtures = _Fixtures();
    ApiClient.instance.initForTest(fixtures);
  });

  Future<void> pump(WidgetTester tester, ThemeData theme, double width) async {
    tester.view.physicalSize = Size(width, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(AuthMaterialApp(theme: theme, home: const BiayaScreen()));
    await tester.pumpAndSettle();
  }

  for (final width in [320.0, 360.0]) {
    for (final theme in {'light': AppTheme.light, 'dark': AppTheme.dark}.entries) {
      testWidgets('Biaya Operasional renders and filters at ${width.toInt()}dp ${theme.key}', (tester) async {
        await pump(tester, theme.value, width);
        expect(find.text(formatCurrency(141750000)), findsOneWidget);
        expect(find.textContaining('22% من الإيرادات · زيادة ${formatCurrency(2500000)}'), findsOneWidget);
        expect(find.text('سجل المصروفات · 2'), findsOneWidget);

        await tester.tap(find.text('رواتب الموظفين').first);
        await tester.pumpAndSettle();
        expect(find.text('رواتب الموظفين · 1'), findsOneWidget);
        expect(find.text('Bayar bandwidth upstream 1 Gbps'), findsNothing);
        await tester.tap(find.text('عرض الكل'));
        await tester.pumpAndSettle();
        expect(find.text('سجل المصروفات · 2'), findsOneWidget);
      });
    }
  }

  testWidgets('Repeat submits only source IDs and versions in one request', (tester) async {
    await pump(tester, AppTheme.light, 360);
    await tester.tap(find.byTooltip('تكرار مصروفات الشهر الماضي'));
    await tester.pumpAndSettle();
    expect(find.textContaining('ستُنسخ المصروفات المحددة'), findsOneWidget);
    await tester.tap(find.text('نسخ المصروفات'));
    await tester.pumpAndSettle();
    final post = fixtures.requests.where((r) => r.method == 'POST').single;
    expect(post.path, '/api/keuangan/expenses/repeat');
    final body = post.data as Map;
    expect(body['month'], fixtures.requests.first.queryParameters['month']);
    final source = fixtures.requests[1].queryParameters['month'];
    expect(body['items'], [
      {'id': '$source-1', 'updatedAt': '2036-01-05T03:00:00.000Z'},
      {'id': '$source-2', 'updatedAt': '2036-01-30T03:00:00.000Z'},
    ]);
  });

  test('1,001 expenses load completely and replay a lost receipt without duplicates', () async {
    fixtures.large = true;
    final loaded = await loadExpenseMonth('2036-01');
    final rows = loaded['expenses'] as List<Map<String, dynamic>>;
    expect(rows.length, 1001);
    expect(rows.fold<int>(0, (sum, row) => sum + (row['amount'] as int)), 501501);
    expect(fixtures.requests.last.queryParameters['after'], '1000');
    fixtures.loseReply = true;
    await expectLater(repeatExpenses('2036-02', rows), throwsA(isA<ApiException>()));
    expect(fixtures.saved.length, 500);
    expect(await repeatExpenses('2036-02', rows), (created: 501, skipped: 500));
    expect(fixtures.saved.length, 1001);
    expect(fixtures.saved.map(int.parse).reduce((a, b) => a + b), 501501);
  });
}
