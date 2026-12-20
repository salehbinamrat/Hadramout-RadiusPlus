import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';

import '../api/api_client.dart';

/// Takes a photo with the camera, or picks one from the gallery. Null when cancelled.
/// The camera permission is asked by the system when the camera opens.
/// Throws an [ApiException] with a readable message when the camera cannot be used.
Future<String?> pickPhoto({bool camera = true}) async {
  try {
    final shot = await ImagePicker().pickImage(
      source: camera ? ImageSource.camera : ImageSource.gallery,
      imageQuality: 75,
      maxWidth: 1600,
    );
    return shot?.path;
  } on PlatformException catch (e) {
    throw ApiException(switch (e.code) {
      'camera_access_denied' => 'صلاحية الكاميرا مطلوبة. فعّل الكاميرا من إعدادات الهاتف ثم حاول مجددًا.',
      'photo_access_denied' => 'صلاحية المعرض مطلوبة. فعّل الوصول إلى الصور من إعدادات الهاتف ثم حاول مجددًا.',
      'no_available_camera' => 'الكاميرا غير متوفرة في هذا الجهاز.',
      _ => 'تعذر فتح الكاميرا. حاول مرة أخرى.',
    });
  }
}

/// Uploads a photo to /api/technician/upload and returns its server path.
/// [type] is one of ticket, idCard, installation.
Future<String> uploadPhoto(String path, String type) async {
  final res = await ApiClient.instance.postForm('/api/technician/upload', {'type': type}, filePath: path, fileField: 'file');
  final url = res is Map ? res['url'] : null;
  if (url is! String || url.trim().isEmpty) throw ApiException('فشل رفع الصورة.');
  return url;
}
