import 'package:agent_app/features/print/print_receipts.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('lost acknowledgement survives restart and is isolated by owner and server', () async {
    const attempt = 'print_00000000-1111-2222-3333-444444444444';
    final scope = printScope('https://one.test', 'agent');
    final store = <String, String>{};
    final sent = <String>[];
    PrintReceipts client() => PrintReceipts((k) async => store[k], (k, value) async {
      if (value == null) {
        store.remove(k);
      } else {
        store[k] = value;
      }
    }, (id, result) async {
      sent.add('$id $result');
      if (sent.length == 1) throw Exception('lost reply');
      return true;
    });
    expect(await client().record(scope, attempt, 'CONFIRMED', () => true), isFalse);
    expect(store[scope], '{"$attempt":"CONFIRMED"}');
    final app = client();
    await app.retry(printScope('https://two.test', 'agent'), () => true);
    await app.retry(printScope('https://one.test', 'other'), () => true);
    await app.retry(scope, () => false);
    expect(sent.length, 1);
    expect(await app.retry(scope, () => true), isTrue);
    expect(store, isEmpty);
    await app.retry(scope, () => true);
    expect(sent, ['$attempt CONFIRMED', '$attempt CONFIRMED']);
    await expectLater(app.record(scope, attempt, 'UNKNOWN', () => true), throwsFormatException);
    expect(store, isEmpty);
  });
}
