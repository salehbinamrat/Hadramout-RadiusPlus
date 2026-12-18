import 'dart:convert';
import 'dart:typed_data';

import 'package:admin_app/core/api/api_client.dart';
import 'package:admin_app/core/theme/app_theme.dart';
import 'package:admin_app/features/push_broadcast/push_broadcast_screen.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'test_support.dart';
import 'package:intl/date_symbol_data_local.dart';

/// Shapes from /api/admin/push-notifications and /api/payment-gateway/qris-mandiri.
class _Fixtures implements HttpClientAdapter {
  final requests = <RequestOptions>[];
  String secret = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6';

  @override
  Future<ResponseBody> fetch(RequestOptions o, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    requests.add(o);
    Object body = {'success': true, 'message': 'تم الإرسال إلى 3 أجهزة'};
    if (o.path == '/api/admin/push-notifications' && o.method == 'GET') {
      body = o.queryParameters['action'] == 'stats'
          ? {'stats': {'customersReachable': 5, 'totalUsers': 9, 'areas': []}}
          : {'broadcasts': []};
    }
    if (o.path == '/api/payment-gateway/qris-mandiri' && o.method == 'GET') {
      body = {'qrisEnabled': true, 'qrisMerchantName': 'حضرموت راديوس', 'qrisDeviceKey': 'devkey123', 'qrisDeviceSecret': secret, 'qrisUniqueMin': 1, 'qrisUniqueMax': 999};
    }
    if (o.path == '/api/payment-gateway/qris-mandiri' && o.method == 'POST' && (o.data as Map)['generateSecret'] == true) {
      secret = 'ffffeeeeddddccccbbbbaaaa99998888';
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
  });

  setUp(() {
    fixtures = _Fixtures();
    ApiClient.instance.initForTest(fixtures);
  });

  Future<void> pump(WidgetTester tester, Widget screen) async {
    tester.view.physicalSize = const Size(360, 1800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(AuthMaterialApp(theme: AppTheme.light, home: screen));
    await tester.pumpAndSettle();
  }

  testWidgets('Push broadcast can go to technicians as a whole group', (tester) async {
    await pump(tester, const PushBroadcastScreen());
    expect(find.text('المشترك المستهدف'), findsOneWidget);
    await tester.tap(find.text('الفني'));
    await tester.pumpAndSettle();
    // Customer targeting only applies to customers.
    expect(find.text('المشترك المستهدف'), findsNothing);
    await tester.enterText(find.byType(TextField).at(0), 'اجتماع الفنيين');
    await tester.enterText(find.byType(TextField).at(1), 'Kumpul jam 9');
    await tester.ensureVisible(find.text('إرسال إشعار'));
    await tester.tap(find.text('إرسال إشعار'));
    await tester.pumpAndSettle();
    expect(find.textContaining('جميع الفنيين'), findsOneWidget);
    await tester.tap(find.text('إرسال'));
    await tester.pumpAndSettle();
    final sent = fixtures.requests.lastWhere((r) => r.method == 'POST').data as Map;
    expect(sent['recipientRole'], 'technician');
    expect(sent['targetType'], 'all');
    expect(sent.containsKey('targetIds'), isFalse);
  });

}
