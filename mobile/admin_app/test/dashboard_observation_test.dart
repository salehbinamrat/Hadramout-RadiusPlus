import 'package:admin_app/models/dashboard_stats.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  DashboardStats read(int ready, int pending) => DashboardStats.fromJson({
        'stats': {'activeSessionsPPPoE': 0, 'activeSessionsHotspot': 0},
        'unavailable': [if (ready != 2) 'mikrotik'],
        'sessionFreshness': {
          'expected': 2,
          'ready': ready,
          'pending': pending,
          'oldestSampleAt': '2026-12-19T07:02:15Z',
        },
      });

  test('missing data and a mismatched accounting month cannot be reported as zero receipts', () {
    const financials = {
      'monthKey': '2026-10', 'currency': 'YER', 'timezone': 'Asia/Aden', 'voucherSalesAvailable': false,
      'totals': {'collected': 0, 'paymentCount': 0, 'voucherSales': 0, 'voucherCount': 0, 'missingPrices': 0},
    };
    expect(DashboardFinancials.read(null, '2026-10'), isNull);
    expect(DashboardFinancials.read(financials, '2026-11'), isNull);
    final reading = DashboardFinancials.read(financials, '2026-10');
    expect(reading?.collected, 0);
    expect(reading?.voucherSales, isNull);
  });

  test('Complete zero, pending and failed observations are distinct', () {
    final empty = read(2, 0);
    expect(empty.activeSessionsPPPoE + empty.activeSessionsHotspot, 0);
    expect(empty.sessionNote, isNull);
    expect(empty.oldestSampleAt, DateTime.utc(2026, 12, 19, 7, 2, 15));
    expect(read(1, 1).pendingSessionReads, isTrue);
    expect(read(1, 1).sessionNote, 'بانتظار رصد الأجهزة');
    expect(read(0, 0).pendingSessionReads, isFalse);
    expect(read(0, 0).sessionNote, 'تعذّر تأكيد الإجمالي');
    expect(DashboardStats.fromJson({'unavailable': ['sessions']}).sessionNote, isNotNull);
  });
}
