import 'dart:convert';
import 'dart:typed_data';

import 'package:customer_app/core/api/api_client.dart';
import 'package:customer_app/features/invoices/invoice_provider.dart';
import 'package:customer_app/models/invoice.dart';
import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

const due = <String, dynamic>{
  'id': 'old',
  'invoiceNumber': 'LAB-051',
  'status': 'OVERDUE',
  'amount': 4500,
  'dueDate': '2025-01-01T00:00:00Z',
  'canPayOnline': true,
  'canSubmitProof': true,
};

class _DebtAdapter implements HttpClientAdapter {
  bool settled = false;

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? stream, Future<void>? cancel) async {
    expect(options.path, '/api/customer/invoices');
    final number = options.queryParameters['page'] ?? 1;
    final selected = options.queryParameters['invoiceId'];
    final oldest = {...due, if (settled) 'status': 'PAID'};
    final rows = selected != null || number == 2
        ? [oldest]
        : List.generate(50, (i) => {
              ...due,
              'id': 'paid-$i',
              'status': 'PAID',
              'dueDate': '2025-01-02T00:00:00Z',
            });
    return ResponseBody.fromString(jsonEncode({
      'success': true,
      'data': {
        'invoices': rows,
        'oldestOpenInvoice': settled ? null : due,
        'pagination': {'page': number, 'totalPages': 2},
      },
    }), 200, headers: {Headers.contentTypeHeader: [Headers.jsonContentType]});
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('oldest bill is pinned once across history pages and cleared after settlement', () async {
    FlutterSecureStorage.setMockInitialValues({});
    final adapter = _DebtAdapter();
    ApiClient.instance.initForTest(adapter);
    final provider = InvoiceProvider();
    addTearDown(provider.dispose);
    await provider.load();
    expect(provider.error, isNull);
    expect(provider.nextUnpaid?.id, 'old');
    expect(provider.invoices.first.amount, 4500);
    expect(provider.hasMore, isTrue);
    await provider.loadMore();
    expect(provider.invoices.length, 51);
    expect(provider.invoices.where((row) => row.id == 'old'), hasLength(1));
    expect(provider.hasMore, isFalse);
    expect((await provider.fetchById('old')).invoiceNumber, 'LAB-051');
    await expectLater(provider.fetchById('missing'), throwsA(isA<ApiException>()));
    adapter.settled = true;
    await provider.load(force: true);
    expect(provider.nextUnpaid, isNull);
    expect(provider.invoices, hasLength(50));
  });

  test('actions depend on both invoice status and payment holds', () {
    for (final status in ['PAID', 'CANCELLED', 'UNKNOWN']) {
      expect(Invoice.fromJson({...due, 'status':status}).isPayable, isFalse);
    }
    final pending = Invoice.fromJson({...due, 'manualPaymentStatus':'pending'});
    expect(pending.isOpen, isTrue);
    expect(pending.isPayable, isFalse);
    final active = Invoice.fromJson({...due, 'canSubmitProof':false});
    expect(active.canPayOnline, isTrue);
    expect(active.canSubmitProof, isFalse);
  });
}
