import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_client.dart';
import '../../core/location/tracking_controller.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/state_views.dart';
import 'attendance_work_location.dart';

final _timeFmt = DateFormat('HH:mm');

String _clock(dynamic iso) {
  final d = DateTime.tryParse('${iso ?? ''}');
  return d == null ? '-' : _timeFmt.format(d.toLocal());
}

/// Today's shift: check in with a selfie and position, rest breaks, check out.
class AttendanceScreen extends StatefulWidget {
  const AttendanceScreen({super.key});

  @override
  State<AttendanceScreen> createState() => _AttendanceScreenState();
}

class _AttendanceScreenState extends State<AttendanceScreen> with WidgetsBindingObserver {
  Map<String, dynamic>? _data;
  String? _error;
  bool _loading = true;
  bool _busy = false;
  Position? _pos;
  String? _posNote;
  Timer? _posTimer;
  bool _reading = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
    // Jarak ke lokasi kerja diperbarui berkala selama layar ini terbuka.
    _posTimer = Timer.periodic(const Duration(seconds: 20), (_) {
      if (mounted && !_busy) _refreshPos();
    });
  }

  @override
  void dispose() {
    _posTimer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }


  Future<void> _refreshPos() async {
    if (_reading || attendanceWorkLocation(_data) == null) return;
    _reading = true;
    try {
      final p = await _currentPosition();
      if (!mounted) return;
      setState(() {
        _pos = p;
        _posNote = p.isMocked ? 'تم اكتشاف موقع وهمي. سيُرفض تسجيل الحضور.' : null;
      });
    } on ApiException catch (e) {
      if (mounted) setState(() => _posNote = e.message);
    } finally {
      _reading = false;
    }
  }

  Future<void> _enrollFace() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final XFile? shot;
      try {
        shot = await ImagePicker().pickImage(
          source: ImageSource.camera,
          preferredCameraDevice: CameraDevice.front,
          imageQuality: 80,
          maxWidth: 1280,
        );
      } on PlatformException catch (e) {
        throw ApiException(switch (e.code) {
          'camera_access_denied' => 'صلاحية الكاميرا مطلوبة لالتقاط صورة الوجه. فعّل الكاميرا من إعدادات الهاتف ثم حاول مجددًا.',
          'no_available_camera' => 'الكاميرا غير متوفرة في هذا الجهاز.',
          _ => 'تعذر فتح الكاميرا. حاول مرة أخرى.',
        });
      }
      if (shot == null) {
        if (mounted) showToast(context, 'تم إلغاء صورة الوجه. لم يتم التسجيل.');
        return;
      }
      await ApiClient.instance.postForm('/api/attendance/me/face', {}, filePath: shot.path);
      if (!mounted) return;
      showToast(context, 'تم تسجيل صورة الوجه');
      await _load();
    } on ApiException catch (e) {
      if (mounted) showToast(context, e.message);
      if (e.statusCode == 409) await _load();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _load();
  }

  Future<void> _load() async {
    try {
      final res = await ApiClient.instance.get('/api/attendance/me');
      if (!mounted) return;
      setState(() {
        _data = Map<String, dynamic>.from(res as Map);
        _error = null;
        _loading = false;
      });
      context.read<TrackingController>().sync();
      _refreshPos();
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  Future<Position> _currentPosition() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      throw ApiException('خدمة GPS متوقفة. فعّل الموقع ثم حاول مجددًا.');
    }
    var perm = await Geolocator.checkPermission();
    if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
    if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) {
      throw ApiException('تم رفض صلاحية الموقع. فعّلها من إعدادات التطبيق.');
    }
    try {
      return await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 25)),
      );
    } on TimeoutException {
      throw ApiException('لم يُقرأ الموقع بعد. جرّب في مكان مفتوح.');
    }
  }

  Future<void> _punch(bool checkIn) async {
    final data = _data;
    if (data == null || _busy) return;
    final rules = (checkIn ? data['shift'] : data['currentShift']) as Map?;
    final needPhoto = rules?['requirePhoto'] == true;
    setState(() => _busy = true);
    try {
      final pos = await _currentPosition();
      String? photoPath;
      if (needPhoto) {
        final XFile? shot;
        try {
          shot = await ImagePicker().pickImage(
            source: ImageSource.camera,
            preferredCameraDevice: CameraDevice.front,
            imageQuality: 70,
            maxWidth: 1280,
          );
        } on PlatformException catch (e) {
          throw ApiException(switch (e.code) {
            'camera_access_denied' => 'صلاحية الكاميرا مطلوبة لالتقاط صورة السيلفي. فعّل الكاميرا من إعدادات الهاتف ثم حاول مجددًا.',
            'no_available_camera' => 'الكاميرا غير متوفرة في هذا الجهاز.',
            _ => 'تعذر فتح الكاميرا. حاول مرة أخرى.',
          });
        }
        if (shot == null) return;
        photoPath = shot.path;
      }
      await ApiClient.instance.postForm(
        checkIn ? '/api/attendance/me/check-in' : '/api/attendance/me/check-out',
        {
          'lat': pos.latitude,
          'lng': pos.longitude,
          'accuracy': pos.accuracy,
          'mock': pos.isMocked ? '1' : '0',
        },
        filePath: photoPath,
      );
      if (!mounted) return;
      showToast(context, checkIn ? 'تم تسجيل الحضور' : 'تم تسجيل الانصراف');
      await _load();
    } on ApiException catch (e) {
      if (mounted) showToast(context, e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _toggleBreak(bool start) async {
    if (_busy) return;
    if (start) {
      final ok = await confirmAction(
        context,
        title: 'بدء الاستراحة؟',
        message: 'يتوقف تتبع الموقع أثناء الاستراحة ويُستأنف عند إنهائها.',
        confirmLabel: 'بدء الاستراحة',
      );
      if (!ok || !mounted) return;
    }
    setState(() => _busy = true);
    try {
      await ApiClient.instance.post('/api/tracking/break', data: {'action': start ? 'start' : 'end'});
      if (!mounted) return;
      showToast(context, start ? 'بدأت الاستراحة' : 'انتهت الاستراحة');
      await _load();
    } on ApiException catch (e) {
      if (mounted) showToast(context, e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _giveConsent() async {
    setState(() => _busy = true);
    try {
      await ApiClient.instance.post('/api/tracking/consent', data: {'deviceInfo': 'Android'});
      await Permission.locationWhenInUse.request();
      await Permission.notification.request();
      if (!mounted) return;
      await context.read<TrackingController>().sync();
      if (mounted) showToast(context, 'تم تسجيل الموافقة');
    } on ApiException catch (e) {
      if (mounted) showToast(context, e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tracking = context.watch<TrackingController>();
    final data = _data;
    return DataStateView(
      loading: _loading,
      error: _error,
      isEmpty: false,
      emptyIcon: Icons.fingerprint,
      emptyMessage: '',
      onRetry: _load,
      child: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.all(Gap.page),
          children: [
            Text('الحضور', style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800)),
            const SizedBox(height: Gap.lg),
            if (data != null) ..._body(context, data, tracking),
          ],
        ),
      ),
    );
  }

  List<Widget> _body(BuildContext context, Map<String, dynamic> data, TrackingController tracking) {
    final phase = '${data['phase']}';
    final trackingEnabled = (data['employee'] as Map?)?['trackingEnabled'] == true;
    final onBreak = data['onBreak'] == true;
    final widgets = <Widget>[];

    if (trackingEnabled && tracking.reason == 'NO_CONSENT') {
      widgets.add(_ConsentCard(busy: _busy, onAgree: _giveConsent));
      widgets.add(const SizedBox(height: Gap.lg));
    }

    final faceEnrolled = (data['face'] as Map?)?['enrolled'] == true;
    final loc = attendanceWorkLocation(data);
    final pos = _pos;
    final distance = (loc != null && pos != null)
        ? Geolocator.distanceBetween(pos.latitude, pos.longitude, (loc['latitude'] as num).toDouble(), (loc['longitude'] as num).toDouble())
        : null;
    final radius = (loc?['radiusMeters'] as num?)?.toDouble();
    final outside = distance != null && radius != null && distance > radius;

    if (!faceEnrolled && (phase == 'READY' || phase == 'IN')) {
      widgets.add(_FaceCard(busy: _busy, onEnroll: _enrollFace));
      widgets.add(const SizedBox(height: Gap.lg));
    }
    if (loc != null && (phase == 'READY' || phase == 'IN')) {
      widgets.add(_RadiusCard(
        name: '${loc['name']}',
        radius: radius ?? 0,
        distance: distance,
        accuracy: pos?.accuracy,
        note: _posNote,
        refreshing: _reading,
        onRefresh: _refreshPos,
      ));
      widgets.add(const SizedBox(height: Gap.lg));
    }

    if (phase == 'READY') {
      final shift = Map<String, dynamic>.from(data['shift'] as Map);
      final location = shift['location'] as Map?;
      widgets.add(_Panel(
        title: '${shift['name']}',
        subtitle: shift['isOnCall'] == true
            ? 'مناوبة 24 ساعة، تبدأ ${_clock(shift['start'])}'
            : '${_clock(shift['start'])} - ${_clock(shift['end'])}',
        lines: [
          if (location != null) 'الموقع: ${location['name']} (نطاق ${location['radiusMeters']} م)',
          if (shift['requirePhoto'] == true) 'مطلوب صورة شخصية مباشرة من الكاميرا',
        ],
      ));
      widgets.add(const SizedBox(height: Gap.lg));
      widgets.add(_BigButton(
        label: 'تسجيل حضور',
        icon: Icons.login,
        busy: _busy,
        onPressed: (!faceEnrolled && shift['requirePhoto'] == true) || outside ? null : () => _punch(true),
      ));
      if (outside) {
        widgets.add(const SizedBox(height: Gap.sm));
        widgets.add(Text('أنت خارج نطاق موقع العمل. توجه إلى الموقع لتسجيل الحضور.', style: Theme.of(context).textTheme.bodySmall));
      }
    } else if (phase == 'IN') {
      final cur = Map<String, dynamic>.from(data['current'] as Map);
      final late = (cur['lateMinutes'] as num?)?.toInt() ?? 0;
      widgets.add(_Panel(
        title: onBreak ? 'في استراحة' : 'في المناوبة',
        subtitle: '${cur['shiftName'] ?? 'المناوبة'}، دخول ${_clock(cur['checkInAt'])}',
        lines: [if (late > 0) 'متأخر $late دقيقة'],
      ));
      widgets.add(const SizedBox(height: Gap.md));
      widgets.add(_TrackingLine(tracking: tracking, trackingEnabled: trackingEnabled));
      widgets.add(const SizedBox(height: Gap.lg));
      if (trackingEnabled) {
        widgets.add(OutlinedButton.icon(
          onPressed: _busy ? null : () => _toggleBreak(!onBreak),
          icon: Icon(onBreak ? Icons.play_arrow : Icons.free_breakfast_outlined),
          label: Text(onBreak ? 'إنهاء الاستراحة' : 'بدء الاستراحة'),
          style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(52)),
        ));
        widgets.add(const SizedBox(height: Gap.md));
      }
      widgets.add(_BigButton(
        label: 'تسجيل انصراف',
        icon: Icons.logout,
        busy: _busy,
        onPressed: onBreak || outside || (!faceEnrolled && (data['currentShift'] as Map?)?['requirePhoto'] == true) ? null : () => _punch(false),
      ));
      if (onBreak) {
        widgets.add(const SizedBox(height: Gap.sm));
        widgets.add(Text('أنهِ الاستراحة أولًا قبل تسجيل الانصراف.', style: Theme.of(context).textTheme.bodySmall));
      }
    } else if (phase == 'DONE') {
      final cur = Map<String, dynamic>.from(data['current'] as Map);
      widgets.add(_Panel(
        title: 'اكتمل تسجيل حضور اليوم',
        subtitle: 'دخول ${_clock(cur['checkInAt'])}، انصراف ${_clock(cur['checkOutAt'])}',
        lines: [
          if ((cur['workMinutes'] as num? ?? 0) > 0) 'المدة ${(cur['workMinutes'] as num) ~/ 60} ساعة و${(cur['workMinutes'] as num) % 60} دقيقة',
        ],
      ));
    } else {
      widgets.add(const EmptyState(
        icon: Icons.event_busy,
        message: 'لا توجد وردية مجدولة لك اليوم.',
        hint: 'تواصل مع الإدارة لتحديد الجدول.',
      ));
    }
    return widgets;
  }
}

class _Panel extends StatelessWidget {
  const _Panel({required this.title, required this.subtitle, required this.lines});
  final String title;
  final String subtitle;
  final List<String> lines;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(Gap.lg),
      decoration: BoxDecoration(
        color: t.colorScheme.surfaceContainerHighest.withValues(alpha: 0.5),
        borderRadius: BorderRadius.circular(AppTheme.radiusCard),
        border: Border.all(color: t.colorScheme.outlineVariant),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: t.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
          const SizedBox(height: Gap.xs),
          Text(subtitle, style: t.textTheme.bodyMedium),
          for (final l in lines) ...[
            const SizedBox(height: Gap.xs),
            Text(l, style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.onSurfaceVariant)),
          ],
        ],
      ),
    );
  }
}

class _BigButton extends StatelessWidget {
  const _BigButton({required this.label, required this.icon, required this.busy, required this.onPressed});
  final String label;
  final IconData icon;
  final bool busy;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    return FilledButton.icon(
      onPressed: busy ? null : onPressed,
      icon: busy
          ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
          : Icon(icon),
      label: Text(label),
      style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(56), textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
    );
  }
}

class _TrackingLine extends StatelessWidget {
  const _TrackingLine({required this.tracking, required this.trackingEnabled});
  final TrackingController tracking;
  final bool trackingEnabled;

  @override
  Widget build(BuildContext context) {
    if (!trackingEnabled) return const SizedBox.shrink();
    final t = Theme.of(context);
    final (IconData icon, String text) = switch (tracking.reason) {
      _ when tracking.active => (Icons.my_location, 'تتبع الموقع نشط${tracking.pending > 0 ? ' (${tracking.pending} نقطة بانتظار الإرسال)' : ''}'),
      'ON_BREAK' => (Icons.pause_circle_outline, 'يتوقف التتبع أثناء الاستراحة'),
      'NO_CONSENT' => (Icons.info_outline, 'التتبع غير نشط: لم تُمنح الموافقة بعد'),
      'NO_PERMISSION' => (Icons.location_off, 'تعذرت قراءة الموقع. فعّل GPS وصلاحية الموقع'),
      _ => (Icons.location_disabled, 'التتبع غير نشط'),
    };
    return Row(
      children: [
        Icon(icon, size: 18, color: t.colorScheme.onSurfaceVariant),
        const SizedBox(width: Gap.sm),
        Expanded(child: Text(text, style: t.textTheme.bodySmall)),
      ],
    );
  }
}

class _ConsentCard extends StatelessWidget {
  const _ConsentCard({required this.busy, required this.onAgree});
  final bool busy;
  final VoidCallback onAgree;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Container(
      padding: const EdgeInsets.all(Gap.lg),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(AppTheme.radiusCard),
        border: Border.all(color: t.colorScheme.primary),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('موافقة تتبع الموقع', style: t.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
          const SizedBox(height: Gap.sm),
          const Text(
            'يسجّل النظام موقع هاتفك خلال فترة الوردية فقط، من تسجيل الحضور حتى تسجيل الانصراف. '
            'يتوقف التتبع تلقائيًا عند بدء الاستراحة وبعد تسجيل الانصراف. '
            'تُعرض الإحداثيات للإدارة لمتابعة العمل الميداني وتُحفظ لمدة 90 يومًا. '
            'أثناء عمل التتبع يظهر إشعار دائم على شاشة هاتفك. '
            'يمكنك سحب الموافقة في أي وقت من قائمة الحساب.',
          ),
          const SizedBox(height: Gap.md),
          FilledButton(
            onPressed: busy ? null : onAgree,
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
            child: const Text('أوافق'),
          ),
        ],
      ),
    );
  }
}

/// Absensi as a page opened from Menu, with its own app bar and back button.
class AttendancePage extends StatelessWidget {
  const AttendancePage({super.key});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('الحضور والانصراف')),
        body: const SafeArea(child: AttendanceScreen()),
      );
}

class _RadiusCard extends StatelessWidget {
  const _RadiusCard({required this.name, required this.radius, required this.distance, required this.accuracy, required this.note, required this.refreshing, required this.onRefresh});
  final String name;
  final double radius;
  final double? distance;
  final double? accuracy;
  final String? note;
  final bool refreshing;
  final VoidCallback onRefresh;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final d = distance;
    final inside = d != null && d <= radius;
    final tone = d == null ? Tone.neutral : (inside ? Tone.success : Tone.danger);
    final c = context.tone(tone);
    final status = d == null
        ? 'جاري تحديد موقعك...'
        : inside
            ? 'ضمن النطاق، على بُعد ${d.round()} م من نقطة الموقع'
            : 'خارج النطاق بمسافة ${(d - radius).round()} م عن الحد المسموح';
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(Gap.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(inside ? Icons.check_circle_outline : (d == null ? Icons.my_location : Icons.location_off_outlined), color: c, size: 22),
                const SizedBox(width: Gap.sm),
                Expanded(child: Text(name, style: t.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800))),
                IconButton(
                  onPressed: refreshing ? null : onRefresh,
                  tooltip: 'تحديث الموقع',
                  icon: refreshing ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.refresh),
                ),
              ],
            ),
            Text('نطاق الحضور ${radius.round()} م', style: t.textTheme.bodyMedium),
            const SizedBox(height: Gap.xs),
            Text(status, style: t.textTheme.bodyMedium?.copyWith(color: c, fontWeight: FontWeight.w700)),
            if (accuracy != null) Text('دقة تحديد الموقع \u00b1${accuracy!.round()} m', style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.onSurfaceVariant)),
            if (note != null) ...[
              const SizedBox(height: Gap.xs),
              Text(note!, style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.error)),
            ],
          ],
        ),
      ),
    );
  }
}

class _FaceCard extends StatelessWidget {
  const _FaceCard({required this.busy, required this.onEnroll});
  final bool busy;
  final VoidCallback onEnroll;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Container(
      padding: const EdgeInsets.all(Gap.lg),
      decoration: BoxDecoration(
        color: t.colorScheme.primary.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(AppTheme.radiusCard),
        border: Border.all(color: t.colorScheme.primary),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('تسجيل صورة الوجه', style: t.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
          const SizedBox(height: Gap.sm),
          const Text(
            'تُعتمد هذه الصورة كمرجع لتسجيل الحضور. التقطها مباشرة بالكاميرا الأمامية مع إضاءة واضحة. '
            'تُلتقط الصورة مرة واحدة فقط؛ لتغييرها اطلب من الإدارة إعادة الضبط. تُستخدم للتحقق من الحضور فقط.',
          ),
          const SizedBox(height: Gap.md),
          FilledButton.icon(
            onPressed: busy ? null : onEnroll,
            icon: const Icon(Icons.camera_alt_outlined),
            label: const Text('التقاط صورة الوجه'),
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
          ),
        ],
      ),
    );
  }
}
