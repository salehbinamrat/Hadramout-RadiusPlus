import 'dart:convert';
import 'dart:typed_data';

import 'package:customer_app/core/api/api_client.dart';
import 'package:customer_app/features/invoices/invoice_provider.dart';
import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

class _Invoices implements HttpClientAdapter {
  bool failHistory = false;
  bool failOutstanding = false;

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    final query = options.uri.queryParameters;
    final page = int.parse(query['page']!);
    final unpaid = query['status'] == 'unpaid';
    const overdue = {'id': 'oldest', 'amount': 4500, 'status': 'OVERDUE', 'manualPaymentStatus': 'pending', 'dueDate': '2024-01-01T00:00:00Z'};
    const later = {'id': 'later', 'amount': 3600, 'status': 'PENDING', 'dueDate': '2024-02-01T00:00:00Z'};
    final records = unpaid
        ? [if (page == 1) later else overdue]
        : page == 1
            ? List.generate(50, (i) => {'id': 'paid-$i', 'status': 'PAID', 'dueDate': '2025-03-01T00:00:00Z'})
            : [later, overdue, {'id': 'receipt', 'status': 'PAID', 'dueDate': '2023-03-01T00:00:00Z'}];
    final error = page == 2 && (unpaid ? failOutstanding : failHistory);
    return ResponseBody.fromString(jsonEncode({
      'success': !error,
      'data': {
        'invoices': records,
        'pagination': {'page': page, 'totalPages': 2},
      },
    }), error ? 503 : 200, headers: {Headers.contentTypeHeader: [Headers.jsonContentType]});
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('outstanding invoices are independent of history, oldest first, without duplicates on retry', () async {
    FlutterSecureStorage.setMockInitialValues({});
    final api = _Invoices();
    ApiClient.instance.initForTest(api);
    final provider = InvoiceProvider();
    addTearDown(provider.dispose);
    await provider.load();
    expect(provider.error, isNull);
    expect(provider.nextUnpaid?.id, 'oldest');
    expect(provider.nextUnpaid?.isPayable, isFalse);
    expect(provider.invoices.take(2).map((i) => i.id), ['oldest', 'later']);
    expect(provider.invoices.length, 52);
    expect(provider.hasMoreHistory, isTrue);

    api.failHistory = true;
    await provider.loadMoreHistory();
    expect(provider.historyError, isNotNull);
    expect(provider.invoices.length, 52);
    api.failHistory = false;
    await provider.loadMoreHistory();
    expect(provider.historyError, isNull);
    expect(provider.hasMoreHistory, isFalse);
    expect(provider.invoices.length, 53);
    expect(provider.invoices.last.id, 'receipt');

    api.failOutstanding = true;
    await provider.load(force: true);
    expect(provider.error, isNotNull);
    expect(provider.nextUnpaid?.id, 'oldest');
    expect(provider.invoices.length, 53);
  });
}
