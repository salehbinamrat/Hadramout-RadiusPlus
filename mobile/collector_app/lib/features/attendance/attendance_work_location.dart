/// Resolve the work location for the current attendance phase, without
/// interpreting nullable indexing as a conditional operator.
Map<String, dynamic>? attendanceWorkLocation(Map<String, dynamic>? data) {
  if (data == null) return null;
  final phase = data['phase'];
  final Object? raw;
  if (phase == 'READY') {
    final shift = data['shift'];
    raw = shift is Map ? shift['location'] : null;
  } else if (phase == 'IN') {
    final shift = data['currentShift'];
    raw = shift is Map ? shift['workLocation'] : null;
  } else {
    return null;
  }
  if (raw is! Map || raw.keys.any((key) => key is! String)) return null;
  return Map<String, dynamic>.from(raw);
}
