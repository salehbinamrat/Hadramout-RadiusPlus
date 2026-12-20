import 'package:agent_app/features/dashboard/statement.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('repayments, commission shares and cash collections are distinct', () {
    expect(operationTitle({'kind':'adjustment','type':'repay'}),contains('دين'));
    expect(operationTitle({'kind':'issue','deferred':true,'count':2}),contains('آجل'));
    expect(operationTitle({'kind':'share'}),contains('حصة'));
    expect(operationAmount({'kind':'share','commission':20,'debit':300}),
        operationAmount({'kind':'adjustment','amount':20}));
    expect(operationAmount({'kind':'print','amount':50}),isEmpty);
  });
}
