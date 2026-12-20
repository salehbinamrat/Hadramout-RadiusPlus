import 'dart:convert';
import 'dart:typed_data';

import 'package:customer_app/core/api/api_client.dart';
import 'package:customer_app/features/topup/manual_topup.dart';
import 'package:customer_app/features/topup/topup_provider.dart';
import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

class _TopupAdapter implements HttpClientAdapter {
  final ids = <String>[];
  String status = 'PENDING';

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    final fields = Map.fromEntries((options.data as FormData).fields);
    await requestStream?.drain<void>();
    ids.add(fields['requestId']!);
    if (ids.length == 1) {
      throw DioException(requestOptions: options, type: DioExceptionType.receiveTimeout);
    }
    return ResponseBody.fromString(jsonEncode({
      'success': true,
      'transaction': {'id': 'receipt', 'amount': 10000, 'status': status},
      'replayed': true,
    }), 200, headers: {Headers.contentTypeHeader: [Headers.jsonContentType]});
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('manual top-up request id follows the exact submitted intent and belongs to one form', () {
    final attempt = ManualTopupAttempt();
    final proof = Uint8List.fromList([1, 2, 3]);
    final key = attempt.requestId(10000, 'TRANSFER', 'note', proof);
    expect(key, matches(RegExp(r'^[0-9a-f]{32}$')));
    expect(attempt.requestId(10000, ' TRANSFER ', 'note ', Uint8List.fromList(proof)), key);
    expect(ManualTopupAttempt().requestId(10000, 'TRANSFER', 'note', proof), isNot(key));
    proof[0] = 2;
    final changed = [
      key,
      attempt.requestId(10000, 'TRANSFER', 'note', proof),
      attempt.requestId(10000, 'TRANSFER', 'new note', proof),
      attempt.requestId(11000, 'TRANSFER', 'new note', proof),
      attempt.requestId(11000, 'EWALLET', 'new note', proof),
    ];
    expect(changed.toSet(), hasLength(changed.length));
    final cash = attempt.requestId(10000, 'نقدي', '', null);
    expect(attempt.requestId(10000, 'CASH', '', null), cash);
    attempt.complete();
    expect(attempt.requestId(10000, 'CASH', '', null), isNot(cash));
  });

  test('retry after a timeout or unknown receipt reuses the multipart key and respects the settled state', () async {
    FlutterSecureStorage.setMockInitialValues({});
    final adapter = _TopupAdapter();
    ApiClient.instance.initForTest(adapter);
    final provider = TopupProvider();
    addTearDown(provider.dispose);
    final attempt = ManualTopupAttempt();
    Future<ManualTopupStatus> send() =>
        provider.topupManual(attempt: attempt, amount: 10000, paymentMethod: 'CASH');

    final lost = expectLater(send(), throwsA(isA<ApiException>()));
    await expectLater(send(), throwsA(isA<ApiException>()));
    await lost;
    expect(adapter.ids, hasLength(1));
    expect(provider.submitting, isFalse);

    adapter.status = 'UNKNOWN';
    await expectLater(send(), throwsA(isA<ApiException>()));
    adapter.status = 'SUCCESS';
    expect(await send(), ManualTopupStatus.credited);
    expect(adapter.ids, hasLength(3));
    expect(adapter.ids.toSet(), hasLength(1));

    adapter.status = 'FAILED';
    expect(await send(), ManualTopupStatus.rejected);
    adapter.status = 'PENDING';
    expect(await send(), ManualTopupStatus.pending);
    expect(adapter.ids.toSet(), hasLength(3));
  });
}
