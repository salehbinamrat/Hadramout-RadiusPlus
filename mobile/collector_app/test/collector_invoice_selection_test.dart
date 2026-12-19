import 'dart:convert';
import 'dart:typed_data';

import 'package:collector_app/core/api/api_client.dart';
import 'package:collector_app/core/theme/app_theme.dart';
import 'package:collector_app/features/customers/customers_screen.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _PreviewAdapter implements HttpClientAdapter {
  final calls = <RequestOptions>[];

  @override
  Future<ResponseBody> fetch(RequestOptions request, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    calls.add(request);
    return ResponseBody.fromString(
      jsonEncode({
        'invoiceId': 'invoice-2',
        'invoiceNumber': 'LAB-02',
        'phone': '967700000000',
        'message': 'LAB-02',
        'status': 'paid',
        'success': true,
      }),
      200,
      headers: {Headers.contentTypeHeader: [Headers.jsonContentType]},
    );
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  testWidgets('two matching amounts keep the chosen invoice on each action', (tester) async {
    final adapter = _PreviewAdapter();
    ApiClient.instance.initForTest(adapter);
    tester.view.physicalSize = const Size(393, 1100);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final customer = <String, dynamic>{
      'id': 'subscriber',
      'name': 'مشترك تجريبي',
      'username': 'sample',
      'phone': '700000000',
      'status': 'active',
      'unpaid_count': 2,
      'unpaid_amount': 9000,
      'invoices': [
        for (final n in [1, 2])
          {
            'id': 'invoice-$n',
            'invoiceNumber': 'LAB-0$n',
            'userId': 'subscriber',
            'status': 'PENDING',
            'collectionKind': 'RENEWAL',
            'collectionLabel': 'تجديد',
            'amount': 4500,
            'dueDate': '2027-01-0${n}T00:00:00.000Z',
          },
      ],
    };
    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.light,
      home: Scaffold(
        body: Builder(builder: (context) => TextButton(
          onPressed: () => openCustomerSheet(context, customer, () {}),
          child: const Text('فتح'),
        )),
      ),
    ));
    Future<void> tap(Finder target) async {
      await tester.ensureVisible(target);
      await tester.tap(target);
      await tester.pumpAndSettle();
    }

    await tap(find.text('فتح'));
    expect(find.text('تحصيل الفاتورة'), findsNothing);
    await tap(find.textContaining('LAB-02'));
    for (final label in ['تذكير واتساب', 'رابط الدفع']) {
      await tap(find.text(label));
      expect(find.descendant(of: find.byType(AlertDialog), matching: find.textContaining('LAB-02')), findsOneWidget);
      await tap(find.text('إلغاء'));
    }
    // Stop before any real GPS, WhatsApp or printer interaction.
    await tap(find.text('وعد بالسداد'));
    expect(find.text('وعد بسداد الفاتورة LAB-02'), findsOneWidget);
    Navigator.of(tester.element(find.byType(DatePickerDialog))).pop();
    await tester.pumpAndSettle();
    await tap(find.text('تحصيل الفاتورة'));
    await tap(find.text('نقدًا'));
    await tap(find.text('نعم، تم السداد'));
    await tap(find.text('إلغاء'));

    expect(adapter.calls.map((call) => call.path), [
      '/api/collector/invoice-draft', '/api/collector/invoice-draft', '/api/collector/mark-paid',
    ]);
    for (final call in adapter.calls) {
      final data = call.data as Map;
      expect(data['invoiceId'], 'invoice-2');
      expect(data['expectedAmount'], 4500);
      expect(data['expectedInvoiceNumber'], 'LAB-02');
      expect(data['expectedDueDate'], '2027-01-02T00:00:00.000Z');
    }
    expect(tester.takeException(), isNull);
  });
}
