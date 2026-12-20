import 'dart:math';
import 'dart:typed_data';

import 'package:flutter/foundation.dart' show listEquals;

/// Never turn a decimal amount or a signed value into a larger positive
/// integer by stripping all non-digits from a payment field.
int? manualTopupAmount(String input) {
  const digits = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹';
  final value = input.trim().replaceAllMapped(
        RegExp(r'[٠-٩۰-۹]'),
        (match) => (digits.indexOf(match[0]!) % 10).toString(),
      );
  if (!RegExp(r'^(?:[0-9]+|[0-9]{1,3}(?:[,٬][0-9]{3})+)$').hasMatch(value)) return null;
  final amount = int.tryParse(value.replaceAll(RegExp('[,٬]'), ''));
  return amount != null && amount >= 10000 && amount <= 2147483647 ? amount : null;
}

bool cashTopupMethod(String input) => const {'CASH', 'نقدي', 'نقدًا', 'نقدا'}.contains(input.trim().toUpperCase());

/// Owned by one manual form, never shared across accounts or stored on disk.
/// Compare the actual bytes sent, since a new photo can reuse the same path.
class ManualTopupAttempt {
  (int, String, String)? _fields;
  Uint8List? _proof;
  String? _id;

  String requestId(int amount, String method, String note, Uint8List? proof) {
    final fields = (amount, cashTopupMethod(method) ? 'CASH' : method.trim(), note.trim());
    if (_fields != fields || !listEquals<int>(_proof, proof)) {
      final random = Random.secure();
      _id = List.generate(16, (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
      _fields = fields;
      _proof = proof == null ? null : Uint8List.fromList(proof);
    }
    return _id!;
  }

  void complete() {
    _fields = null;
    _proof = null;
    _id = null;
  }
}

enum ManualTopupStatus {
  pending('طلب الشحن بانتظار مراجعة الإدارة.'),
  credited('سبق اعتماد طلب الشحن وإضافة المبلغ إلى رصيدك.'),
  rejected('سبق رفض طلب الشحن. لم يُضف المبلغ إلى رصيدك.');

  const ManualTopupStatus(this.message);
  final String message;
}
