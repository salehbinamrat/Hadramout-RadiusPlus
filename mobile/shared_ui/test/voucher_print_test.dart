import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('hadramout/voucher_print');
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  final calls = <String>[];
  var active = true;
  var available = true;
  const html = '<html dir="rtl">كرت</html>';
  const image = '<html dir="rtl">';

  VoucherPrintJob job(String paper, {Object? response}) => VoucherPrintJob(
    paper: paper, count: 2,
    response: response ?? {
      'success': true, 'paper': paper, 'count': 2, 'times': [10, 20],
      'html': html, 'prefix': image, 'parts': ['الأول', 'الثاني'], 'suffix': '</html>',
    },
    checkSession: () {
      if (!active) throw StateError('session changed');
    },
    confirmStock: (times) async {
      calls.add('confirm');
      expect(times, [10, 20]);
      return {'success': true, 'confirmed': available};
    },
  );

  setUp(() {
    active = true;
    available = true;
    calls.clear();
    messenger.setMockMethodCallHandler(channel, (call) async {
      final args = call.arguments as Map;
      if (call.method == 'prepare') {
        calls.add('prepare ${args['paper']} ${args['html']}');
        if (args['paper'] == 'a4') return 71;
        return Uint8List.fromList([1, 2]);
      }
      calls.add('${call.method} ${args['job']}');
      return null;
    });
  });
  tearDown(() => messenger.setMockMethodCallHandler(channel, null));

  test('A4 renders the original document, then checks the inventory before handoff', () async {
    await job('a4').printA4();
    expect(calls, ['prepare a4 $html', 'confirm', 'print 71']);
  });
  test('A4 discards the pending document when the server rejects the stock', () async {
    available = false;
    await expectLater(job('a4').printA4(), throwsFormatException);
    expect(calls, ['prepare a4 $html', 'confirm', 'discard 71']);
  });
  test('changing the account while rendering prevents handoff and confirmation', () async {
    final print = job('a4').printA4();
    active = false;
    await expectLater(print, throwsStateError);
    expect(calls, ['prepare a4 $html', 'discard 71']);
  });
  for (final paper in ['58', '80']) {
    test('thermal $paper renders each card in its own document in order', () async {
      final batch = job(paper);
      final images = await batch.thermalCards().toList();
      expect(images, [[1, 2], [1, 2]]);
      await batch.confirm();
      expect(calls, [
        'prepare $paper <html dir="rtl">الأول</html>',
        'prepare $paper <html dir="rtl">الثاني</html>',
        'confirm',
      ]);
    });
  }
  test('a revoked thermal job cannot continue to render or send', () async {
    final batch = job('58');
    await expectLater(batch.thermalCards().forEach((_) => active = false), throwsStateError);
    await expectLater(batch.confirm(), throwsStateError);
    expect(calls.length, 1);
  });
  test('missing stamps and incomplete thermal data fail before native rendering', () async {
    expect(() => job('a4', response: {'success': true, 'count': 2, 'html': html}), throwsFormatException);
    final incomplete = job('58', response: {
      'success': true, 'count': 2, 'times': [10, 20], 'paper': '58',
      'prefix': image, 'parts': ['الأول'], 'suffix': '</html>',
    });
    await expectLater(incomplete.thermalCards().toList(), throwsFormatException);
    expect(calls, isEmpty);
  });
}
