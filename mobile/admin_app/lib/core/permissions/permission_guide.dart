import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart';

const _store = FlutterSecureStorage(aOptions: AndroidOptions(encryptedSharedPreferences: true));
const _shownKey = 'permission_guide_at';

PermissionItem _item(IconData icon, String title, String reason, Permission p) => PermissionItem(
      icon: icon,
      title: title,
      reason: reason,
      isGranted: () async => (await p.status).isGranted || (await p.status).isLimited,
      request: () async => (await p.request()).isGranted,
    );

/// Izin yang dipakai aplikasi ini beserta alasannya, ditampilkan ke pengguna.
List<PermissionItem> _items() => [
      _item(Icons.notifications_outlined, 'الإشعارات', 'استلام تنبيهات الدفع والتذاكر والشبكة حتى عندما يكون التطبيق مغلقًا', Permission.notification),
      _item(Icons.location_on_outlined, 'الموقع', 'فتح المسار إلى موقع المشترك وخريطة الشبكة', Permission.locationWhenInUse),
      _item(Icons.photo_camera_outlined, 'الكاميرا', 'تصوير الإيصالات ورموز QR والمرفقات', Permission.camera),
      _item(Icons.print_outlined, 'Bluetooth', 'توصيل طابعة الإيصالات والكروت', Permission.bluetoothConnect),
      _item(Icons.battery_charging_full_outlined, 'استثناء من توفير البطارية', 'لضمان عدم تأخر الإشعارات عندما يعمل التطبيق في الخلفية', Permission.ignoreBatteryOptimizations),
    ];

/// Menampilkan pop-up izin bila ada yang belum diberikan. Paling sering sekali
/// sehari, supaya tidak mengganggu pengguna yang memilih "لاحقًا saja".
Future<void> maybeShowPermissionGuide(BuildContext context) async {
  try {
    final last = DateTime.tryParse(await _store.read(key: _shownKey) ?? '');
    if (last != null && DateTime.now().difference(last) < const Duration(hours: 24)) return;
    final items = _items();
    final missing = await missingPermissions(items);
    if (missing.isEmpty || !context.mounted) return;
    if (ModalRoute.of(context)?.isCurrent != true) return;
    await _store.write(key: _shownKey, value: DateTime.now().toIso8601String());
    if (!context.mounted) return;
    await showPermissionGuide(context, items: missing, openSettings: () async { await openAppSettings(); });
  } catch (_) {
    // Pop-up izin hanya bantuan; kegagalannya tidak boleh mengganggu aplikasi.
  }
}
