import 'dart:math';

import '../../core/api/api_client.dart';

typedef NoticePost = Future<dynamic> Function(Map<String, dynamic> body);

String _requestId() {
  final random = Random.secure();
  final bytes = List.generate(16, (_) => random.nextInt(256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  final hex = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
}

class NoticePreview {
  const NoticePreview(this.request, this.lines, this.excluded);

  final Map<String, dynamic> request;
  final List<String> lines;
  final int excluded;
  int get eligible => (request['userIds'] as List).length;
}

class NoticeOutcome {
  const NoticeOutcome(this.complete, this.message);
  final bool complete;
  final String message;
}

/// The same form retains the exact confirmed request until the server
/// acknowledges it. Retrying an uncertain send must not select a newer bill.
class CustomerNotice {
  CustomerNotice(this._post);

  final NoticePost _post;
  NoticePreview? _pending;
  bool get retrying => _pending != null;

  Future<NoticePreview> prepare(
    List<String> ids,
    Map<String, dynamic> fields, {
    String? expectedId,
    String? expectedNumber,
  }) async {
    final pending = _pending;
    if (pending != null) return pending;
    final remaining = ids.toSet();
    if (ids.isEmpty || ids.length > 500 || ids.length != remaining.length || ids.any((id) => id.trim().isEmpty)) {
      throw ApiException('حدّد من مشترك واحد إلى 500 مشترك دون تكرار.');
    }
    final type = fields['notificationType'];
    if (!const ['invoice', 'payment', 'outage'].contains(type)) throw ApiException('نوع الإشعار غير صالح.');
    final response = await _post({
      ...fields,
      'userIds': ids,
      'notificationType': 'preview',
      'previewType': type,
      'preview': true,
    });
    final invalid = ApiException('لم يؤكد الخادم بيانات المعاينة. لم تُرسل الرسالة.');
    if (response is! Map || response['success'] != true || response['recipients'] is! List) throw invalid;
    final lines = <String>[];
    final eligible = <String>[];
    final invoices = <String, String>{};
    for (final row in response['recipients'] as List) {
      if (row is! Map) throw invalid;
      final id = row['userId'];
      if (id is! String || !remaining.remove(id)) throw invalid;
      final name = row['name'] ?? id;
      if (row['reason'] != null) {
        lines.add('$name — مستبعد، ${row['reason']}');
        continue;
      }
      if (type != 'outage') {
        final bill = row['invoiceId'], number = row['invoiceNumber'];
        if (bill is! String || bill.trim().isEmpty || number is! String || number.trim().isEmpty) throw invalid;
        if ((expectedId != null && expectedId != bill) || (expectedNumber != null && expectedNumber != number)) {
          throw ApiException('تغيّرت الفاتورة. حدّث تفاصيل المشترك قبل التذكير.');
        }
        invoices[id] = bill;
        lines.add('$name — الفاتورة $number');
      } else {
        lines.add('$name — إشعار عطل');
      }
      eligible.add(id);
    }
    if (remaining.isNotEmpty) throw invalid;
    if (eligible.isEmpty) throw ApiException('لا يوجد مستلم مؤهل. ${lines.take(3).join('\n')}');
    return NoticePreview({
      ...fields,
      'userIds': eligible,
      if (type != 'outage') 'invoiceIds': invoices,
      'requestId': _requestId(),
    }, lines, ids.length - eligible.length);
  }

  Future<NoticeOutcome> send(NoticePreview preview) async {
    _pending = preview;
    final uncertain = ApiException('لم يؤكد الخادم الإرسال. أعد المحاولة من النموذج نفسه للتحقق من الطلب السابق.');
    dynamic response;
    try {
      response = await _post(preview.request);
    } on ApiException catch (e) {
      if (e.statusCode == 400 || e.statusCode == 403 || e.statusCode == 422) {
        _pending = null;
        rethrow;
      }
      if (e.statusCode == 409) {
        throw ApiException('تغيّرت البيانات أو لا يزال الطلب قيد المعالجة. راجع حالة الإرسال قبل إنشاء طلب جديد.');
      }
      throw uncertain;
    }
    if (response is! Map || response['details'] is! Map) throw uncertain;
    final details = response['details'] as Map;
    final sent = details['success'], failed = details['failed'], partial = details['partial'];
    if (details['total'] != preview.eligible || sent is! int || failed is! int || partial is! int ||
        sent < 0 || failed < 0 || partial < 0 || sent + failed + partial != preview.eligible ||
        response['success'] != (sent == preview.eligible)) {
      throw uncertain;
    }
    _pending = null;
    final complete = sent == preview.eligible && preview.excluded == 0;
    final errors = details['errors'];
    final summary = [
      'مكتمل $sent، جزئي $partial، فشل $failed، مستبعد ${preview.excluded}.',
      if (errors is List) ...errors.whereType<String>().take(10),
    ];
    return NoticeOutcome(complete, summary.join('\n'));
  }
}
