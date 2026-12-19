import 'package:flutter_test/flutter_test.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show yemenMobile;

void main() {
  test('توحيد أرقام الجوال اليمنية ومنع الاتصال عند غياب الرقم', () {
    final local = '7${'1' * 8}';
    for (final prefix in ['', '0', '+967', '967', '00967']) {
      expect(yemenMobile('$prefix $local'), '967$local');
    }
    expect(yemenMobile('٧${'١' * 8}'), '967$local');
    expect(yemenMobile('۷${'۱' * 8}'), '967$local');
    for (final invalid in [null, '', '967', '+967 7XX XXX XXX', '+1$local', 'x$local', '${local}0']) {
      expect(yemenMobile(invalid), isEmpty);
    }
  });
}
