import 'package:flutter/services.dart';

/// Raw ESC/POS is only available on the directly attached printer network.
bool isPrinterAddress(String host) {
  final parts = host.split('.');
  if (parts.length != 4) return false;
  final octets = <int>[];
  for (final part in parts) {
    final n = int.tryParse(part);
    if (n == null || n < 0 || n > 255 || n.toString() != part) return false;
    octets.add(n);
  }
  return octets.first == 10 ||
      (octets.first == 172 && octets[1] >= 16 && octets[1] <= 31) ||
      (octets.first == 192 && octets[1] == 168);
}

class LocalPrinter {
  static const _channel = MethodChannel('radiusplus/agent/printer');
  static Future<void> pair() async {
    await _channel.invokeMethod<void>('pair');
  }

  static Future<List<String>> devices() async =>
      await _channel.invokeListMethod<String>('list') ?? const [];

  static Future<bool> open(String port, String address) async {
    if (port == 'wifi' && !isPrinterAddress(address)) return false;
    if (port != 'usb' && port != 'wifi') return false;
    return await _channel.invokeMethod<bool>(port, address) == true;
  }

  static Future<bool> write(List<int> bytes) async =>
      await _channel.invokeMethod<bool>('write', Uint8List.fromList(bytes)) == true;

  static Future<void> close() async {
    await _channel.invokeMethod<bool>('close');
  }
}
