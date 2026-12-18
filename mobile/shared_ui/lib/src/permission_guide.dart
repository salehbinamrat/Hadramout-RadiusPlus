import 'package:flutter/material.dart';

import 'role_icon_tile.dart';

/// Satu izin yang dijelaskan ke pengguna. Pengecekan dan permintaan izin
/// dikirim pemanggil (permission_handler ada di aplikasi, bukan di paket ini).
class PermissionItem {
  const PermissionItem({
    required this.icon,
    required this.title,
    required this.reason,
    required this.isGranted,
    required this.request,
  });
  final IconData icon;
  final String title;
  final String reason;
  final Future<bool> Function() isGranted;
  final Future<bool> Function() request;
}

/// Daftar item yang izinnya belum diberikan.
Future<List<PermissionItem>> missingPermissions(List<PermissionItem> items) async {
  final out = <PermissionItem>[];
  for (final i in items) {
    if (!await i.isGranted()) out.add(i);
  }
  return out;
}

/// Lembar pop-up yang menjelaskan izin yang dibutuhkan dan memintanya satu
/// per satu. [openSettings] dipakai untuk izin yang sudah ditolak permanen.
Future<void> showPermissionGuide(
  BuildContext context, {
  required List<PermissionItem> items,
  required Future<void> Function() openSettings,
  String title = 'امنح الأذونات المطلوبة لتشغيل جميع الميزات',
}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: true,
    builder: (_) => PermissionGuideSheet(items: items, openSettings: openSettings, title: title),
  );
}

class PermissionGuideSheet extends StatefulWidget {
  const PermissionGuideSheet({super.key, required this.items, required this.openSettings, this.title = 'امنح الأذونات المطلوبة لتشغيل جميع الميزات'});
  final List<PermissionItem> items;
  final Future<void> Function() openSettings;
  final String title;

  @override
  State<PermissionGuideSheet> createState() => _PermissionGuideSheetState();
}

class _PermissionGuideSheetState extends State<PermissionGuideSheet> {
  late List<bool> _granted = List.filled(widget.items.length, false);
  bool _busy = false;
  bool _asked = false;

  @override
  void initState() {
    super.initState();
    _refresh();
  }

  Future<void> _refresh() async {
    final res = <bool>[for (final i in widget.items) await i.isGranted()];
    if (mounted) setState(() => _granted = res);
  }

  Future<void> _requestAll() async {
    setState(() => _busy = true);
    for (var i = 0; i < widget.items.length; i++) {
      if (!_granted[i]) {
        try {
          await widget.items[i].request();
        } catch (_) {}
      }
    }
    await _refresh();
    if (!mounted) return;
    setState(() {
      _busy = false;
      _asked = true;
    });
    if (_granted.every((g) => g)) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    final allDone = _granted.every((g) => g);
    final needSettings = _asked && !allDone;
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(widget.title, style: text.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
          const SizedBox(height: 6),
          Text('تُستخدم هذه الأذونات فقط للميزات الموضحة أدناه، ويمكنك تغييرها في أي وقت من إعدادات الهاتف.', style: text.bodySmall?.copyWith(color: scheme.onSurfaceVariant)),
          const SizedBox(height: 16),
          for (var i = 0; i < widget.items.length; i++)
            Padding(
              padding: const EdgeInsets.only(bottom: 14),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                RoleIconTile(icon: widget.items[i].icon, color: scheme.primary, size: 40),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(widget.items[i].title, style: text.bodyMedium?.copyWith(fontWeight: FontWeight.w700)),
                    const SizedBox(height: 2),
                    Text(widget.items[i].reason, style: text.bodySmall?.copyWith(color: scheme.onSurfaceVariant)),
                  ]),
                ),
                const SizedBox(width: 8),
                Icon(_granted[i] ? Icons.check_circle_rounded : Icons.radio_button_unchecked, size: 22, semanticLabel: _granted[i] ? 'مسموح' : 'غير مسموح', color: _granted[i] ? (Theme.of(context).brightness == Brightness.dark ? const Color(0xFF4ADE80) : const Color(0xFF15803D)) : scheme.outline),
              ]),
            ),
          const SizedBox(height: 4),
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              onPressed: _busy ? null : (needSettings ? () async { await widget.openSettings(); } : _requestAll),
              child: Text(_busy ? 'جاري طلب الإذن…' : (needSettings ? 'فتح الإعدادات' : 'السماح الآن')),
            ),
          ),
          SizedBox(
            width: double.infinity,
            child: TextButton(onPressed: () => Navigator.of(context).pop(), child: Text(allDone ? 'إغلاق' : 'لاحقاً')),
          ),
        ]),
      ),
    );
  }
}
