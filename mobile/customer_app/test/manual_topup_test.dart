import 'package:customer_app/features/topup/manual_topup.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('manual top-up accepts grouped whole rials in Arabic and Latin digits', () {
    for (final input in ['١٠٬٠٠٠', '10,000', '10000', ' ۱۰۰۰۰ ']) {
      expect(manualTopupAmount(input), 10000);
    }
    for (final input in ['9999', '2147483648', '10,00', '10,000.5', '-10000', '10000ر', '1e4']) {
      expect(manualTopupAmount(input), isNull);
    }
  });

  test('bank and e-wallet transfers require a proof', () {
    for (final method in ['تحويل بنكي', 'EWALLET', 'TRANSFER']) {
      expect(cashTopupMethod(method), isFalse);
    }
    for (final method in ['نقدي', ' نقدًا ', 'cash', 'CASH']) {
      expect(cashTopupMethod(method), isTrue);
    }
  });
}
