import 'package:admin_app/core/api/api_client.dart';
import 'package:admin_app/features/pppoe/customer_notice.dart';
import 'package:flutter_test/flutter_test.dart';

const _fields = {'notificationType': 'invoice', 'notificationMethod': 'both'};
const _eligible = {'userId': 'u1', 'name': 'الأول', 'invoiceId': 'old', 'invoiceNumber': 'INV-51', 'reason': null};
const _excluded = {'userId': 'u2', 'name': 'الثاني', 'reason': 'القالب معطّل'};
const _preview = {'success': true, 'recipients': [_eligible]};
const _done = {
  'success': true,
  'details': {'total': 1, 'success': 1, 'partial': 0, 'failed': 0, 'errors': []},
};

void main() {
  test('retry after a lost response uses the confirmed bill and the original request id', () async {
    final requests = <Map<String, dynamic>>[];
    final notice = CustomerNotice((request) async {
      requests.add(request);
      if (request['preview'] == true) return _preview;
      if (requests.length == 2) throw ApiException('انقطاع');
      return _done;
    });
    final plan = await notice.prepare(['u1'], _fields, expectedId: 'old', expectedNumber: 'INV-51');
    expect(plan.lines.single, contains('INV-51'));
    expect(requests.first['notificationType'], 'preview');
    expect(requests.first['previewType'], 'invoice');
    await expectLater(notice.send(plan), throwsA(isA<ApiException>()));
    expect(notice.retrying, isTrue);
    final retry = await notice.prepare(['u1'], {..._fields, 'additionalMessage': 'new'});
    expect((await notice.send(retry)).complete, isTrue);
    expect(requests, hasLength(3));
    expect(requests[1]['requestId'], matches(RegExp(r'^[a-f0-9-]{36}$')));
    expect(requests[1]['invoiceIds'], {'u1': 'old'});
    expect(requests[1]['notificationType'], 'invoice');
    expect(requests[1], requests[2]);
    expect(notice.retrying, isFalse);
  });

  test('partial, rejected and legacy acknowledgments cannot be reported as full delivery', () async {
    for (final partial in [0, 1]) {
      final notice = CustomerNotice((request) async => request['preview'] == true
          ? {'success': true, 'recipients': [_eligible, _excluded]}
          : {
              'success': false,
              'details': {'total': 1, 'success': 0, 'partial': partial, 'failed': 1 - partial, 'errors': ['تعذر الإرسال']},
            });
      final plan = await notice.prepare(['u1', 'u2'], _fields);
      expect(plan.excluded, 1);
      expect(plan.lines.last, contains('القالب معطّل'));
      expect(plan.request['userIds'], ['u1']);
      expect(plan.request['invoiceIds'], {'u1': 'old'});
      final result = await notice.send(plan);
      expect(result.complete, isFalse);
      expect(result.message, contains('جزئي $partial'));
      expect(result.message, contains('تعذر الإرسال'));
    }
    final legacy = CustomerNotice((_) async => {'success': true});
    await expectLater(legacy.prepare(['u1'], _fields), throwsA(isA<ApiException>()));
    final malformed = CustomerNotice((v) async => v['preview'] == true ? _preview : {'success': true});
    final plan = await malformed.prepare(['u1'], _fields);
    await expectLater(malformed.send(plan), throwsA(isA<ApiException>()));
  });

  test('stale invoice or recipient mismatch cannot be confirmed', () async {
    final notice = CustomerNotice((_) async => _preview);
    await expectLater(notice.prepare(['u1'], _fields, expectedId: 'new'), throwsA(isA<ApiException>()));
    await expectLater(notice.prepare(['u1'], _fields, expectedNumber: 'INV-52'), throwsA(isA<ApiException>()));
    await expectLater(notice.prepare(['u2'], _fields), throwsA(isA<ApiException>()));
    await expectLater(notice.prepare(['u1', 'u1'], _fields), throwsA(isA<ApiException>()));
    final blocked = CustomerNotice((_) async => {'success': true, 'recipients': [_excluded]});
    await expectLater(blocked.prepare(['u2'], _fields), throwsA(isA<ApiException>()));
  });

  test('outage does not bind a bill', () async {
    final notice = CustomerNotice((_) async => {
      'success': true,
      'recipients': [{'userId': 'u1', 'name': 'الأول', 'invoiceId': null, 'invoiceNumber': null, 'reason': null}],
    });
    final plan = await notice.prepare(['u1'], {..._fields, 'notificationType': 'outage', 'status': 'resolved', 'description': 'عاد الاتصال'});
    expect(plan.request.containsKey('invoiceIds'), isFalse);
    expect(plan.request['status'], 'resolved');
  });
}
