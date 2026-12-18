import 'dart:async';

import 'package:geolocator/geolocator.dart';

import '../api/api_client.dart';

/// One GPS fix, asking for the location permission when it has not been given yet.
/// Throws an [ApiException] with a message the technician can act on.
///
/// Indoors a high-accuracy fix often does not arrive in time. Then a coarser fix, or a
/// last known position from the past two minutes, is used: the server still checks the
/// geofence and flags low accuracy, so nothing is waved through.
Future<Position> readPosition() async {
  try {
    if (!await Geolocator.isLocationServiceEnabled()) {
      throw ApiException('خدمة GPS غير مفعّلة. فعّل الموقع في الهاتف ثم حاول مجددًا.');
    }
    var perm = await Geolocator.checkPermission();
    if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
    if (perm == LocationPermission.deniedForever) {
      throw ApiException('تم رفض صلاحية الموقع نهائيًا. افتح إعدادات الهاتف > التطبيقات > حضرموت راديوس - الفني > الأذونات، ثم فعّل الموقع.');
    }
    if (perm == LocationPermission.denied) {
      throw ApiException('صلاحية الموقع مطلوبة. اسمح بالوصول للموقع لهذا التطبيق ثم حاول مجددًا.');
    }

    try {
      return await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 20)),
      );
    } on TimeoutException {
      // Fall through to a coarser fix.
    }
    try {
      return await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.medium, timeLimit: Duration(seconds: 15)),
      );
    } on TimeoutException {
      // Fall through to the last known position.
    }
    final last = await Geolocator.getLastKnownPosition();
    if (last != null && DateTime.now().difference(last.timestamp).abs() < const Duration(minutes: 2)) {
      return last;
    }
    throw ApiException('لم تُقرأ الإحداثيات بعد. انتقل لمكان مفتوح أو قرب النافذة ثم حاول مجددًا.');
  } on ApiException {
    rethrow;
  } on LocationServiceDisabledException {
    throw ApiException('خدمة GPS غير مفعّلة. فعّل الموقع في الهاتف ثم حاول مجددًا.');
  } on PermissionDeniedException {
    throw ApiException('صلاحية الموقع مطلوبة. اسمح بالوصول للموقع لهذا التطبيق ثم حاول مجددًا.');
  } on PermissionRequestInProgressException {
    throw ApiException('طلب صلاحية الموقع لا يزال مفتوحًا. أكمله أولًا ثم حاول مجددًا.');
  } catch (_) {
    throw ApiException('تعذرت قراءة الموقع على هذا الجهاز. حاول مرة أخرى.');
  }
}
