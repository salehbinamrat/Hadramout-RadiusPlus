import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart';

void main() {
  test('operator URL normalization keeps LAN and HTTPS configuration', () {
    expect(normalizeHadramoutServer('radius.operator.test'), 'https://radius.operator.test');
    expect(normalizeHadramoutServer('http://192.168.1.20:8080/'), 'http://192.168.1.20:8080');
  });
  test('placeholder, upstream and malformed origins are refused', () {
    for (final value in ['', 'https://hadramout.invalid', 'https://radius.salfa.my.id',
      'https://RADIUS.SALFA.MY.ID.', 'https://user:pass@operator.test',
      'https://operator.test/api', 'https://operator.test/?q=1', 'ftp://operator.test']) {
      expect(normalizeHadramoutServer(value), isNull, reason: value);
    }
    for (final value in ['https://@operator.test', 'https://operator.test:0',
      'https://operator.test:65536', r'https://operator.test\api',
      'https://operator.test\u0000', 'https://operator.test/#fragment']) {
      expect(normalizeHadramoutServer(value), isNull, reason: value);
    }
    expect(normalizeHadramoutServer('https://192.168.1.20:8443/'), 'https://192.168.1.20:8443');
    expect(hadramoutServerLabel('https://hadramout.invalid'), 'إعداد الخادم أولاً');
    expect(hadramoutServerLabel('https://radius.operator.test'), contains('radius.operator.test'));
  });
  testWidgets('authentication theme is RTL and burgundy on white', (tester) async {
    await tester.pumpWidget(MaterialApp(home: HadramoutAuthSurface(
      child: Builder(builder: (context) {
        expect(Directionality.of(context), TextDirection.rtl);
        expect(Theme.of(context).colorScheme.primary, hadramoutBrand);
        expect(Theme.of(context).colorScheme.surface, Colors.white);
        return const Text('حضرموت راديوس');
      }),
    )));
    expect(find.text('حضرموت راديوس'), findsOneWidget);
  });
}
