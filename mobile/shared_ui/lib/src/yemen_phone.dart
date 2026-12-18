/// يرجع أرقام الاتصال الدولي فقط. لا يُفترض رقم عند غياب البيانات.
String yemenMobile(String? raw) {
  final input = (raw ?? '').replaceAllMapped(
    RegExp('[٠-٩۰-۹]'),
    (m) => (m[0]!.codeUnitAt(0) & 15).toString(),
  ).replaceAll(RegExp(r'[\s\u200e\u200f()-]'), '');
  final local = RegExp(r'^(?:(?:\+|00)?967|0)?(7[0-9]{8})$').firstMatch(input);
  return local == null ? '' : '967${local[1]}';
}
