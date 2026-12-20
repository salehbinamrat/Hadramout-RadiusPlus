import 'package:agent_app/features/vouchers/batch_history.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const issue = {'batchCode': 'AGENT-a', 'quantity': 2};
  const card = {'id': 'a', 'code': 'ABC'};
  test('partial recovery passes only the available print selection', () {
    expect(readBatchStock(issue, {...issue, 'vouchers': [{...card, 'password': 'unused'}]}), [card]);
    expect(readBatchStock(issue, {...issue, 'vouchers': []}), isEmpty);
  });
  test('rejects a changed receipt or duplicate selection', () {
    for (final response in [
      {...issue, 'batchCode': 'AGENT-b', 'vouchers': [card]},
      {...issue, 'quantity': 1, 'vouchers': [card]},
      {...issue, 'vouchers': [card, card]},
      {...issue, 'vouchers': [card, {'id': 'b', 'code': 'abc'}]},
    ]) {
      expect(() => readBatchStock(issue, response), throwsFormatException);
    }
  });
}
