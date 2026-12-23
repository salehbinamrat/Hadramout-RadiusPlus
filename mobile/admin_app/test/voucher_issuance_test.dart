import 'dart:convert';
import 'dart:typed_data';

import 'package:admin_app/core/api/api_client.dart';
import 'package:admin_app/features/resources/hotspot_resources.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

class _Receipts implements HttpClientAdapter {
  final calls = <Map<String, dynamic>>[];
  bool mismatch = false;

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    expect(options.uri.path, '/api/hotspot/voucher/issue/part');
    final body = Map<String, dynamic>.from(options.data as Map);
    calls.add(body);
    // Part 2 committed, but the client lost the response before recording it.
    if (calls.length == 2) {
      throw DioException(requestOptions: options, type: DioExceptionType.receiveTimeout);
    }
    final issued = calls.length == 1 ? 2000 : 4000;
    return ResponseBody.fromString(jsonEncode({
      'part': body['part'], 'count': body['quantity'], 'totalQuantity': 4000,
      'batchCode': mismatch ? 'other' : body['batchCode'],
      'issued': issued, 'remaining': 4000 - issued, 'replayed': calls.length >= 3,
    }), 200, headers: {Headers.contentTypeHeader: [Headers.jsonContentType]});
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  test('Voucher list shows the router name and supports filtering by creation day', () {
    final config = vouchersConfig();
    final card = <String, dynamic>{
      'batchCode': 'BATCH-hidden',
      'profile': {'name': 'يومية'},
      'router': {'name': 'نجم نت', 'shortname': 'abc-123'},
    };
    expect(config.createdOnFilter, isTrue);
    expect(config.subtitleOf!(card), 'يومية');
    expect(config.metaOf!(card), 'نجم نت');
  });

  test('Admin issues numbered parts and resumes a lost response under one batch key', () async {
    final receipts = _Receipts();
    ApiClient.instance.initForTest(receipts);
    final config = vouchersConfig();
    final fields = config.fields!(null);
    expect(fields.where((f) => f.key == 'lockMac'), isEmpty);
    expect(fields.any((f) => !f.carriesValue && f.label.contains('ربط الكرت بأول جهاز')), isTrue);
    await expectLater(config.create!({'lockMac': true, 'quantity': 1}), throwsA(isA<ApiException>()));
    expect(receipts.calls, isEmpty);
    final key = fields.singleWhere((f) => f.key == 'batchCode');
    expect(key.readOnly, isTrue);
    expect(key.initial, isNotNull);
    final form = <String, dynamic>{'profileId': 'fixture', 'quantity': 4000, 'batchCode': key.initial};
    await expectLater(config.create!(form), throwsA(isA<ApiException>()));
    expect(receipts.calls, isEmpty);
    form['routerId'] = 'nas-test';
    await expectLater(config.create!(form), throwsA(isA<ApiException>()));
    await config.create!(form);
    expect(receipts.calls.map((r) => r['part']), orderedEquals([1, 2, 1]));
    expect(receipts.calls.every((r) => r['batchCode'] == key.initial && r['quantity'] == 2000 && r['totalQuantity'] == 4000), isTrue);
    expect(receipts.calls.every((r) => r['routerId'] == 'nas-test' && r['allRadius'] == false), isTrue);
    await config.create!({...form, 'routerId': '*', 'batchCode': 'new-batch'});
    expect(receipts.calls.last['routerId'], isEmpty);
    expect(receipts.calls.last['allRadius'], isTrue);
    receipts.mismatch = true;
    await expectLater(config.create!(form), throwsA(isA<ApiException>()));
  });
}
