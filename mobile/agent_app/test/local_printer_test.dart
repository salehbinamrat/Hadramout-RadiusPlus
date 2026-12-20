import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:agent_app/features/print/local_printer.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('accept canonical private printer IPs only', () {
    for (final ip in ['192.168.0.19','10.0.1.5','172.16.0.1','172.31.255.1']) {
      expect(isPrinterAddress(ip), isTrue);
    }
    for (final ip in ['192.169.0.1','127.0.0.1','172.32.0.1','169.254.1.2','localhost',
      '10.01.0.2','10.0.1.5:80','10.0.1.256','10.0.0.-1','::1','10.0.1','0.0.0.0']) {
      expect(isPrinterAddress(ip), isFalse);
    }
  });

  test('invalid destinations stay local and uncertain writes are never replayed', () async {
    final log = <MethodCall>[];
    const channel = MethodChannel('radiusplus/agent/printer');
    final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      log.add(call);
      return call.method != 'write';
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    expect(await LocalPrinter.open('wifi','example.org'), isFalse);
    expect(await LocalPrinter.open('write','192.168.0.1'), isFalse);
    expect(log, isEmpty);
    expect(await LocalPrinter.open('usb','1:2:3'),isTrue);
    expect(await LocalPrinter.write([27,64,255]),isFalse);
    await LocalPrinter.close();
    expect(log.map((e)=>e.method),['usb','write','close']);
    expect(log[1].arguments,isA<Uint8List>());
  });
}
