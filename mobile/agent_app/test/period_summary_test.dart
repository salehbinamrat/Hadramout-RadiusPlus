import 'package:agent_app/features/dashboard/period_summary.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('separate sales and commission without adding up overlapping gaps', () {
    const period = AgentPeriodSummary({
      'count': 3, 'income': 1000, 'total': 100, 'unestablishedCount': 1,
      'missingSalePrices': 1, 'missingFees': 1, 'missingCosts': 0,
      'incompleteVouchers': [{'code': 'DEMO', 'sellingPrice': null, 'resellerFee': null}],
    });
    expect(period.sales, '1,000 ر.ي');
    expect(period.commission, '100 ر.ي');
    expect(period.incompleteCount, 1);
    expect(period.notice, contains('أسعار بيع (1)، عمولات (1)'));
    expect(period.details, ['DEMO · ينقص الكرت سعر البيع، العمولة']);
  });

  test('zero, unknown and unavailable amounts stay distinct', () {
    const period = AgentPeriodSummary({'count': 1, 'income': 0, 'total': 0, 'missingSalePrices': 1});
    expect(period.sales, 'غير موثّق');
    expect(period.commission, '0 ر.ي');
    expect(const AgentPeriodSummary(null).sales, 'غير متاح');
    expect(const AgentPeriodSummary({'count': 0, 'income': 0}).sales, '0 ر.ي');
  });
}
