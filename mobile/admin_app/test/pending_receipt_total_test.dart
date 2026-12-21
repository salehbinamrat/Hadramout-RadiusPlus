import 'package:admin_app/features/dashboard/dashboard_provider.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('pending transfers count uses the scoped total, independent of page size', () {
    for (final n in [0, 1, 499, 500, 501, 1001]) {
      expect(DashboardProvider.pendingReceiptTotal({
        'success': true,
        'data': [if (n > 0) {'id': 'first'}],
        'pagination': {'total': n, 'limit': 1},
      }), n);
    }
    for (final invalid in [null, -1, 0.5, '501']) {
      expect(DashboardProvider.pendingReceiptTotal({
        'success': true,
        'data': [],
        'pagination': {'total': invalid},
      }), isNull);
    }
    expect(DashboardProvider.pendingReceiptTotal({'data': []}), isNull);
  });
}
