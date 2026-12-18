import 'package:flutter_test/flutter_test.dart';
import 'package:technician_app/features/attendance/attendance_work_location.dart';

void main() {
  const next = {'name': 'Next site', 'latitude': 15.0, 'longitude': 48.0, 'radiusMeters': 100};
  const current = {'name': 'Current site', 'latitude': 16.0, 'longitude': 49.0, 'radiusMeters': 50};

  test('READY uses scheduled work location, not current shift', () {
    expect(attendanceWorkLocation({
      'phase': 'READY',
      'shift': {'location': next},
      'currentShift': {'workLocation': current},
    }), next);
  });

  test('IN uses current shift work location, not next shift', () {
    expect(attendanceWorkLocation({
      'phase': 'IN',
      'shift': {'location': next},
      'currentShift': {'workLocation': current},
    }), current);
  });

  test('missing, invalid and other phase data do not crash or select stale locations', () {
    for (final Map<String, dynamic>? data in [
      null, {},
      {'phase': 'DONE', 'shift': {'location': next}},
      {'phase': 'READY'},
      {'phase': 'READY', 'shift': 42},
      {'phase': 'READY', 'shift': {'location': 'invalid'}},
      {'phase': 'IN', 'currentShift': null},
      {'phase': 'IN', 'currentShift': {'workLocation': {1: 'invalid'}}},
    ]) {
      expect(attendanceWorkLocation(data), isNull);
    }
  });

  test('returns a copy of selected work location', () {
    final result = attendanceWorkLocation({'phase': 'READY', 'shift': {'location': next}});
    result!['name'] = 'changed';
    expect(next['name'], 'Next site');
  });
}
