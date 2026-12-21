import 'dart:convert';

import '../../core/api/api_client.dart';
import '../../core/storage/app_storage.dart';

String printScope(String server, String owner) =>
    base64Url.encode(utf8.encode(jsonEncode([server, owner])));

/// Only an explicit operator decision is retried. No printer or voucher data
/// is involved. The server accepts the same decision for an attempt once.
class PrintReceipts {
  PrintReceipts(this.read, this.write, this.send);

  final Future<String?> Function(String scope) read;
  final Future<void> Function(String scope, String? value) write;
  final Future<bool> Function(String attempt, String result) send;

  static final instance = PrintReceipts(
    AppStorage.instance.readPrintReceipts,
    AppStorage.instance.writePrintReceipts,
    (attempt, status) async {
      final response = await ApiClient.instance.post('/api/agent/vouchers/print-html', data: {
        'output': 'report-print', 'attemptId': attempt, 'status': status,
      });
      return response is Map && response['success'] == true;
    },
  );

  // Serialize storage mutations only. A slow network must not delay saving
  // the result of a different job before the app is closed.
  Future<void> _tail = Future.value();
  Future<Map<String, String>> _update(String scope, {String? attempt, String? status}) {
    final next = _tail.then((_) async {
      final raw = await read(scope);
      final pending = raw == null ? <String,String>{} : Map<String,String>.from(jsonDecode(raw) as Map);
      if (attempt != null) {
        if (status != null) {
          if (!_valid(attempt, status) || pending.containsKey(attempt) && pending[attempt] != status) {
            throw const FormatException('Invalid print acknowledgement');
          }
          pending[attempt] = status;
        } else {
          pending.remove(attempt);
        }
        await write(scope, pending.isEmpty ? null : jsonEncode(pending));
      }
      return pending;
    });
    _tail = next.then<void>((_) {}, onError: (Object _) {});
    return next;
  }

  bool _valid(String id, String status) =>
      RegExp(r'^print_[0-9a-f-]{36}$').hasMatch(id) && (status == 'CONFIRMED' || status == 'FAILED');

  Future<bool> record(String scope, String attempt, String status, bool Function() current) async {
    await _update(scope, attempt: attempt, status: status);
    return _deliver(scope, attempt, status, current);
  }

  Future<bool> _deliver(String scope, String id, String result, bool Function() current) async {
    if (!current() || !_valid(id, result)) return false;
    try {
      if (!await send(id, result)) return false;
      await _update(scope, attempt: id);
      return true;
    } catch (_) {
      return false;
    }
  }

  Future<bool> retry(String scope, bool Function() current) async {
    final pending = await _update(scope);
    var complete = true;
    for (final entry in pending.entries) {
      if (!current()) return false;
      if (!await _deliver(scope, entry.key, entry.value, current)) complete = false;
    }
    return complete;
  }
}
