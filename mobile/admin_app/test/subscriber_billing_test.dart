import 'dart:convert';
import 'dart:typed_data';

import 'package:admin_app/core/api/api_client.dart';
import 'package:admin_app/core/theme/app_theme.dart';
import 'package:admin_app/features/pppoe/pppoe_detail_screen.dart';
import 'package:admin_app/features/pppoe/pppoe_provider.dart';
import 'package:admin_app/features/pppoe/subscriber_billing.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'test_support.dart';

const _old = {
  'id': 'old', 'userId': 'u51', 'invoiceNumber': 'INV-OLD', 'amount': 1500,
  'status': 'OVERDUE', 'dueDate': '2026-01-01T00:00:00Z',
};
const _user = {'id': 'u51', 'name': 'مشترك المختبر', 'status': 'active', 'username': 'fixture'};
final _billing = {
  'total': 22, 'unpaidCount': 2, 'unpaidAmount': 4500, 'oldestUnpaid': _old,
  'invoices': List.generate(20, (n) => {..._old, 'id': 'paid$n', 'invoiceNumber': 'INV-$n', 'status': 'PAID'}),
};

class _DebtApi implements HttpClientAdapter {
  final requests = <RequestOptions>[];
  bool failBilling = false;

  @override
  Future<ResponseBody> fetch(RequestOptions o, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    requests.add(o);
    final response = switch (o.path) {
      '/api/pppoe/users' => {
          'users': [_user], 'total': 1, 'totalPages': 1, 'invoiceCounts': {'u51': 2},
        },
      '/api/pppoe/users/u51' => {'user': _user},
      '/api/pppoe/users/u51/billing' => _billing,
      '/api/pppoe/users/u51/activity' => {'success': true, 'data': []},
      _ => {'online': []},
    };
    return ResponseBody.fromString(jsonEncode(response), failBilling && o.path.endsWith('/billing') ? 503 : 200,
        headers: {Headers.contentTypeHeader: [Headers.jsonContentType]});
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  test('an old unpaid bill is pinned once and the amount covers all pages', () {
    final debt = SubscriberBilling.fromJson(_billing, 'u51');
    expect(debt.invoices.length, 21);
    expect(debt.invoices.first.invoiceNumber, 'INV-OLD');
    expect(debt.confirmation(), {'expectedCount': 2, 'expectedAmount': 4500, 'expectedOldestId': 'old'});
    final receipt = {'success': true, 'markedCount': 2, 'totalAmount': 4500, 'numbers': ['INV-OLD', 'INV-2']};
    expect(debt.acknowledged(receipt), isTrue);
    expect(debt.acknowledged({...receipt, 'totalAmount': 1500}), isFalse);
    expect(debt.acknowledged({...receipt, 'success': false}), isFalse);
    expect(() => SubscriberBilling.fromJson({..._billing, 'oldestUnpaid': null}, 'u51'), throwsA(isA<ApiException>()));
    expect(() => SubscriberBilling.fromJson(_billing, 'other'), throwsA(isA<ApiException>()));
    final pinned = SubscriberBilling.fromJson({..._billing, 'invoices': [_old]}, 'u51');
    expect(pinned.invoices.length, 1);
  });

  test('unpaid filtering reaches the server before pagination', () async {
    final api = _DebtApi();
    ApiClient.instance.initForTest(api);
    final provider = PppoeProvider()..statusFilter = 'unpaid';
    await provider.load();
    expect(api.requests.first.queryParameters, {'page': 1, 'limit': 30, 'paymentStatus': 'unpaid', 'includeDebt': 1});
    expect(provider.users.single.id, 'u51');
    expect(provider.invoiceCounts['u51'], 2);
    provider.dispose();
  });

  testWidgets('billing failure keeps the subscriber visible and disables bulk settlement until retry', (tester) async {
    final api = _DebtApi()..failBilling = true;
    ApiClient.instance.initForTest(api);
    tester.view.physicalSize = const Size(640, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(AuthMaterialApp(theme: AppTheme.light, home: const PppoeDetailScreen(userId: 'u51')));
    await tester.pumpAndSettle();
    expect(find.text('مشترك المختبر'), findsWidgets);
    expect(find.textContaining('المديونية غير متاحة'), findsOneWidget);
    expect(find.text('تعيين كمدفوعة'), findsNothing);
    api.failBilling = false;
    await tester.tap(find.text('إعادة المحاولة'));
    await tester.pumpAndSettle();
    expect(find.textContaining('المديونية غير متاحة'), findsNothing);
    expect(find.text('INV-OLD'), findsOneWidget);
    await tester.tap(find.text('تعيين كمدفوعة'));
    await tester.pumpAndSettle();
    expect(find.textContaining('4,500 ر.ي لتسوية'), findsOneWidget);
    expect(api.requests.where((r) => r.method == 'POST'), isEmpty);
  });
}
