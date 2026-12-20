import 'package:flutter/services.dart';

/// A printable snapshot must be approved again just before device handoff.
/// No card content or server errors are passed to the exception message.
class VoucherPrintJob {
  VoucherPrintJob({
    required this.paper,
    required this.count,
    required this.checkSession,
    required this.confirmStock,
    required Object? response,
  }) {
    if (count < 1 || count > 500 || response is! Map || response['success'] != true) {
      throw const FormatException();
    }
    final times = response['times'];
    if (times is! List || times.length != count || times.any((v) => v is! int)) {
      throw const FormatException();
    }
    _times = List<int>.unmodifiable(times);
    _response = response;
  }

  static const _channel = MethodChannel('hadramout/voucher_print');

  final String paper;
  final int count;
  final void Function() checkSession;
  final Future<Object?> Function(List<int> times) confirmStock;
  late final Map _response;
  late final List<int> _times;

  Future<void> confirm() async {
    checkSession();
    final result = await confirmStock(_times);
    checkSession();
    if (result is! Map || result['success'] != true || result['confirmed'] != true) {
      throw const FormatException();
    }
  }

  Future<void> printA4() async {
    final html = _response['html'];
    if (paper != 'a4' || html is! String || html.trim().isEmpty || _response['count'] != count) {
      throw const FormatException();
    }
    checkSession();
    final job = await _channel.invokeMethod<int>('prepare', {'paper': paper, 'html': html});
    if (job == null) throw const FormatException();
    try {
      await confirm();
      checkSession();
      await _channel.invokeMethod<void>('print', {'job': job});
    } catch (_) {
      // This also covers logout between rendering and the stock confirmation.
      try {
        await _channel.invokeMethod<void>('discard', {'job': job});
      } on PlatformException {
        // Android may have disposed the document on timeout already.
      }
      rethrow;
    }
  }

  Stream<Uint8List> thermalCards() async* {
    final prefix = _response['prefix'], suffix = _response['suffix'], parts = _response['parts'];
    if ((paper != '58' && paper != '80') || _response['paper'] != paper ||
        _response['count'] != count || prefix is! String || prefix.isEmpty ||
        suffix is! String || suffix.isEmpty || parts is! List || parts.length != count ||
        parts.any((part) => part is! String || part.trim().isEmpty)) {
      throw const FormatException();
    }
    for (final part in parts) {
      checkSession();
      final png = await _channel.invokeMethod<Uint8List>('prepare', {
        'paper': paper, 'html': '$prefix$part$suffix',
      });
      checkSession();
      if (png == null || png.isEmpty) throw const FormatException();
      yield png;
    }
  }
}
