import 'package:intl/intl.dart';

final _currencyFormat = NumberFormat.decimalPattern('en_US');
final _dateFormat = DateFormat('yyyy-MM-dd', 'en_US');
final _dateTimeFormat = DateFormat('yyyy-MM-dd HH:mm', 'en_US');

String formatCurrency(num value) => '${_currencyFormat.format(value.round())} ر.ي';
/// Short money for tight tiles: Rp 51.000, Rp 3,16 jt, Rp 1,2 M. Full value stays in detail views.
String formatCompactCurrency(num value) {
  final v = value.abs();
  String trim(double d) => d.toStringAsFixed(2).replaceFirst(RegExp(r'0+$'), '').replaceFirst(RegExp(r'\.$'), '').replaceAll('.', ',');
  final sign = value < 0 ? '-' : '';
  if (v >= 1000000000) return '${sign}${trim(v / 1000000000)} مليار ر.ي';
  if (v >= 1000000) return '${sign}${trim(v / 1000000)} مليون ر.ي';
  return formatCurrency(value);
}

// UTC instants are displayed in Aden. Keep timezone-free date-only inputs unchanged.
DateTime _aden(DateTime value) => value.isUtc ? value.add(const Duration(hours: 3)) : value;
String formatDate(DateTime date) => _dateFormat.format(_aden(date));
String formatDateTime(DateTime date) => _dateTimeFormat.format(_aden(date));

/// How long a PPPoE session has been up, e.g. "2 hari 4 jam" or "12 menit".
/// Coarsened to the two largest units — a customer checking uptime doesn't
/// need seconds.
String formatDuration(Duration d) {
  if (d.inDays > 0) return '${d.inDays} يوم ${d.inHours % 24} ساعة';
  if (d.inHours > 0) return '${d.inHours} ساعة ${d.inMinutes % 60} دقيقة';
  if (d.inMinutes > 0) return '${d.inMinutes} دقيقة';
  return 'الآن';
}

/// Safe accessors for the raw JSON maps the lighter screens render
/// directly — the backend mixes numbers, numeric strings and nulls.
String? str(Map<String, dynamic>? m, String key) {
  final v = m?[key];
  if (v == null) return null;
  final s = v.toString();
  return s.isEmpty ? null : s;
}

num numOf(Map<String, dynamic>? m, String key) {
  final v = m?[key];
  if (v is num) return v;
  return num.tryParse('${v ?? ''}') ?? 0;
}

DateTime? dateOf(Map<String, dynamic>? m, String key) => DateTime.tryParse('${m?[key] ?? ''}');

Map<String, dynamic>? mapOf(Map<String, dynamic>? m, String key) => (m?[key] as Map?)?.cast<String, dynamic>();

String? formatDateOrNull(DateTime? d) => d == null ? null : formatDate(d);
String? formatDateTimeOrNull(DateTime? d) => d == null ? null : formatDateTime(d);

/// "Diperbarui X lalu" caption for data pulled by a background refresh — this
/// is a real client-side fetch timestamp, not a decorative freshness claim.
String formatRelativeTime(DateTime time) {
  final diff = DateTime.now().difference(time);
  if (diff.inSeconds < 10) return 'الآن';
  if (diff.inSeconds < 60) return 'منذ ${diff.inSeconds} ثانية';
  if (diff.inMinutes < 60) return 'منذ ${diff.inMinutes} دقيقة';
  if (diff.inHours < 24) return 'منذ ${diff.inHours} ساعة';
  return formatDate(time);
}
