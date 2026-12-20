import 'package:agent_app/features/print/private_pdf.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show VoucherPrintJob;

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final card = img.encodePng(img.Image(width: 576, height: 240));

  test('private PDF checks page dimensions and card count', () async {
    final bytes = await buildCardPdf([card, card]);
    expect(String.fromCharCodes(bytes.take(5)), '%PDF-');
    await expectLater(buildCardPdf(List.filled(maxSharedCards + 1, card)), throwsFormatException);
    final unexpected = img.encodePng(img.Image(width: 128, height: 240));
    await expectLater(buildCardPdf([unexpected]), throwsFormatException);
  });

  test('revocation before handoff blocks the share channel', () async {
    const print = MethodChannel('hadramout/voucher_print');
    const share = MethodChannel('radiusplus/agent/printer');
    final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    final calls = <String>[];
    messenger.setMockMethodCallHandler(print, (call) async => card);
    messenger.setMockMethodCallHandler(share, (call) async { calls.add(call.method); return null; });
    addTearDown(() {
      messenger.setMockMethodCallHandler(print, null);
      messenger.setMockMethodCallHandler(share, null);
    });
    var active = true;
    final job = VoucherPrintJob(paper: '80',count: 1,response: {
      'success':true,'times':[1],'count':1,'paper':'80','prefix':'<body>','suffix':'</body>','parts':['sample'],
    },checkSession: () {
      if (!active) throw const FormatException();
    },confirmStock: (times) async {
      active = false;
      return {'success': true,'confirmed': true};
    });
    await expectLater(shareCardPdf(job),throwsFormatException);
    expect(calls,isEmpty);
    await forgetCardPdf();
    expect(calls,['forgetPdf']);
  });
}
