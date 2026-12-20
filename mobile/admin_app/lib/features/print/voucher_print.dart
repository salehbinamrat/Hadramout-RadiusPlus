
import 'package:esc_pos_utils_plus/esc_pos_utils_plus.dart';
import 'package:flutter/material.dart';
import 'package:image/image.dart' as img;
import 'package:print_bluetooth_thermal/print_bluetooth_thermal.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:provider/provider.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show VoucherPrintJob;

import '../../core/api/api_client.dart';
import '../auth/auth_provider.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/dialogs.dart';

/// Buka sheet cetak untuk daftar voucher (A4 biasa atau thermal Bluetooth).
Future<void> showVoucherPrintSheet(BuildContext context, List<Map<String, dynamic>> vouchers) {
  final auth = context.read<AuthProvider>();
  final user = auth.user;
  final server = ApiClient.instance.baseUrl;
  final generation = ApiClient.instance.uploads.generation;
  if (user == null || user.id.isEmpty) return Future<void>.value();
  bool canPrint() => auth.status == AuthStatus.authenticated && identical(auth.user, user) &&
      generation == ApiClient.instance.uploads.generation && ApiClient.instance.baseUrl == server && user.can('vouchers.view');
  if (!canPrint()) return Future<void>.value();
  final selection = [for (final v in vouchers) <String, dynamic>{'id': v['id'], 'code': v['code']}];
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (_) => _PrintSheet(
      vouchers: selection,
      owner: user, canPrint: canPrint,
    ),
  );
}

enum _Mode { a4, thermalTheme, thermalText }

class _PrintSheet extends StatefulWidget {
  const _PrintSheet({required this.vouchers, required this.owner, required this.canPrint});
  final Object owner;
  final bool Function() canPrint;
  final List<Map<String, dynamic>> vouchers;

  @override
  State<_PrintSheet> createState() => _PrintSheetState();
}

class _PrintSheetState extends State<_PrintSheet> {
  static final _lastMac = Expando<String>();

  void _checkSession() {
    if (!mounted || !widget.canPrint() || ModalRoute.of(context)?.isCurrent != true) {
      throw ApiException('تغيّرت الجلسة أو صلاحيات الطباعة. افتح قائمة الكروت مجددًا.');
    }
  }

  List<Map<String, dynamic>> _templates = [];
  String? _templateId;
  _Mode _mode = _Mode.a4;
  String _paper = '58';
  List<BluetoothInfo> _devices = [];
  String? _mac;
  bool _loadingTpl = true;
  bool _loadingDev = false;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _mac = _lastMac[widget.owner];
    _loadTemplates();
  }

  Future<void> _loadTemplates() async {
    try {
      final res = await ApiClient.instance.get('/api/voucher-templates');
      final raw = res is List ? res : (res is Map ? res['templates'] : null);
      // Endpoint admin mengembalikan semua template; hanya yang aktif yang dipakai cetak.
      final list = (raw as List?)?.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).where((t) => t['isActive'] != false).toList() ?? [];
      if (!mounted || !widget.canPrint()) return;
      setState(() {
        _templates = list;
        final def = list.where((t) => t['isDefault'] == true);
        _templateId = (def.isNotEmpty ? def.first : (list.isNotEmpty ? list.first : null))?['id']?.toString();
      });
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _loadingTpl = false);
    }
  }

  /// Minta izin Bluetooth, cek printer terpasang, lalu tampilkan daftar pilihan (atau penjelasan kalau kosong).
  Future<void> _loadDevices() async {
    if (_loadingDev) return;
    setState(() {
      _loadingDev = true;
      _error = null;
    });
    String? problem;
    var needSettings = false;
    List<BluetoothInfo> list = [];
    try {
      final perm = await Permission.bluetoothConnect.request();
      if (!perm.isGranted && !perm.isLimited) {
        problem = 'لم يُمنح التطبيق صلاحية البلوتوث. اسمح بصلاحية "الأجهزة القريبة" لاختيار الطابعة الحرارية.';
        needSettings = perm.isPermanentlyDenied;
      } else if (!await PrintBluetoothThermal.bluetoothEnabled) {
        problem = 'البلوتوث متوقف في الهاتف. قم بتشغيل البلوتوث ثم اضغط البحث عن الطابعة مجددًا.';
      } else {
        list = await PrintBluetoothThermal.pairedBluetooths;
        if (list.isEmpty) {
          problem = 'لا توجد طابعة مقترنة.\n\nشغّل الطابعة الحرارية، افتح إعدادات البلوتوث في الهاتف واقترن بها (الرمز عادةً 0000 أو 1234)، ثم عُد إلى هنا.';
        }
      }
    } catch (_) {
      problem = 'تعذر قراءة قائمة البلوتوث. تأكد من منح صلاحية البلوتوث.';
      needSettings = true;
    }
    if (!mounted) return;
    setState(() {
      _loadingDev = false;
      _devices = list;
    });
    if (problem != null) {
      final open = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          icon: const Icon(Icons.bluetooth_disabled_rounded),
          title: const Text('الطابعة غير متاحة حاليًا'),
          content: Text(problem!),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إغلاق')),
            if (needSettings) FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('فتح الإعدادات')),
          ],
        ),
      );
      if (open == true) await openAppSettings();
      return;
    }
    final picked = await showDialog<String>(
      context: context,
      builder: (ctx) => SimpleDialog(
        title: const Text('اختر الطابعة'),
        children: [
          for (final d in list)
            SimpleDialogOption(
              onPressed: () => Navigator.pop(ctx, d.macAdress),
              child: Row(
                children: [
                  Icon(d.macAdress == _mac ? Icons.radio_button_checked : Icons.radio_button_off, size: 20),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(d.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                        Text(d.macAdress, style: const TextStyle(fontSize: 11.5)),
                      ],
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
    if (picked != null && mounted) setState(() => _mac = picked);
  }

  List<String> get _codes => [for (final v in widget.vouchers) if (v['code'] != null) v['code'].toString()];

  Future<void> _print() async {
    if (_busy || _loadingDev || _loadingTpl) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      _checkSession();
      final paper = _mode == _Mode.a4 ? 'a4' : _paper;
      if (_mode != _Mode.a4 && _mac == null) throw ApiException('اختر طابعة بلوتوث أولًا.');
      final selection = {
        'codes': _codes,
        'voucherIds': [for (final v in widget.vouchers) v['id']],
      };
      const path = '/api/hotspot/voucher/print-html';
      final res = await ApiClient.instance.post(path, data: {
        ...selection,
        'paper': paper,
        if (_templateId != null) 'templateId': _templateId,
        if (_mode == _Mode.a4) 'confirmBeforePrint': true,
        if (_mode == _Mode.thermalTheme) 'output': 'thermal-raster',
        if (_mode == _Mode.thermalText) 'output': 'thermal-text',
      });
      _checkSession();
      if (res is! Map) throw const FormatException();
      final job = VoucherPrintJob(
        response: res, count: widget.vouchers.length, paper: paper,
        checkSession: _checkSession,
        confirmStock: (times) => ApiClient.instance.post(path, data: {
          ...selection, 'output': 'confirm-print', 'times': times,
        }),
      );
      switch (_mode) {
        case _Mode.a4:
          await job.printA4();
        case _Mode.thermalTheme:
          await _send(job, await _themeBytes(job));
        case _Mode.thermalText:
          await _send(job, await _textBytes(res['cards']));
      }
      if (mounted && widget.canPrint() && _mode != _Mode.a4) showToast(context, 'تم الإرسال إلى الطابعة');
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } on FormatException {
      if (mounted) setState(() => _error = 'تعذّر تأكيد الكروت. تحقّق من إصدار الخادم وحدّث قائمة الكروت.');
    } catch (_) {
      if (mounted) setState(() => _error = 'تعذّرت الطباعة. تحقّق من القالب والطابعة.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _send(VoucherPrintJob job, List<int> bytes) async {
    _checkSession();
    final ok = await PrintBluetoothThermal.connect(macPrinterAddress: _mac!);
    if (!ok) throw ApiException('تعذر الاتصال بالطابعة. تأكد من تشغيلها وقربها من الجهاز.');
    try {
      await job.confirm();
      _checkSession();
      final sent = await PrintBluetoothThermal.writeBytes(bytes);
      if (!sent) throw ApiException('تعذر إرسال البيانات إلى الطابعة.');
      _lastMac[widget.owner] = _mac;
    } finally {
      await PrintBluetoothThermal.disconnect;
    }
  }

  Future<List<int>> _themeBytes(VoucherPrintJob job) async {
    final profile = await CapabilityProfile.load();
    final gen = Generator(_paper == '58' ? PaperSize.mm58 : PaperSize.mm80, profile);
    final targetW = _paper == '58' ? 384 : 576;
    final out = <int>[...gen.reset()];
    await for (final png in job.thermalCards()) {
      var image = img.decodeImage(png);
      if (image == null || image.width != targetW || image.height > 2600) throw ApiException('تعذر تجهيز صورة الكرت للطباعة.');
      image = _trimBottom(image);
      out.addAll(gen.imageRaster(image, align: PosAlign.center));
      out.addAll(gen.feed(1));
    }
    out.addAll(gen.feed(2));
    out.addAll(gen.cut());
    return out;
  }

  img.Image _trimBottom(img.Image im) {
    var last = im.height - 1;
    bool rowBlank(int y) {
      for (var x = 0; x < im.width; x += 2) {
        final p = im.getPixel(x, y);
        if (p.r < 245 || p.g < 245 || p.b < 245) return false;
      }
      return true;
    }
    while (last > 0 && rowBlank(last)) {
      last--;
    }
    if (last == 0 && rowBlank(0)) throw ApiException('أعاد القالب صورة فارغة. راجع التصميم.');
    final h = (last + 12).clamp(1, im.height);
    return img.copyCrop(im, x: 0, y: 0, width: im.width, height: h);
  }

  /// نص polos ESC/POS (cepat, tidak butuh rendering).
  Future<List<int>> _textBytes(Object? cards) async {
    final profile = await CapabilityProfile.load();
    final gen = Generator(_paper == '58' ? PaperSize.mm58 : PaperSize.mm80, profile);
    final out = <int>[...gen.reset()];
    if (cards is! List || cards.length != widget.vouchers.length) {
      throw ApiException('تعذّر تأكيد الكروت. حدّث القائمة قبل الطباعة.');
    }
    for (var i = 0; i < cards.length; i++) {
      final v = Map<String, dynamic>.from(cards[i] as Map);
      if (v['id'] != widget.vouchers[i]['id'] || v['code'] != widget.vouchers[i]['code']) {
        throw ApiException('تغيّرت بيانات أحد الكروت. حدّث القائمة.');
      }
      final code = (v['code'] ?? '').toString();
      final pass = (v['password'] ?? '').toString();
      out.addAll(gen.text('كرت واي فاي', styles: const PosStyles(align: PosAlign.center, bold: true)));
      final pkg = (v['profileName'] ?? '').toString();
      if (pkg.isNotEmpty) out.addAll(gen.text(pkg, styles: const PosStyles(align: PosAlign.center)));
      out.addAll(gen.hr());
      if (pass.isNotEmpty && pass != code) {
        out.addAll(gen.text('Username', styles: const PosStyles(align: PosAlign.center)));
        out.addAll(gen.text(code, styles: const PosStyles(align: PosAlign.center, bold: true, height: PosTextSize.size2, width: PosTextSize.size2)));
        out.addAll(gen.text('Password', styles: const PosStyles(align: PosAlign.center)));
        out.addAll(gen.text(pass, styles: const PosStyles(align: PosAlign.center, bold: true, height: PosTextSize.size2, width: PosTextSize.size2)));
      } else {
        out.addAll(gen.text('رمز الكرت', styles: const PosStyles(align: PosAlign.center)));
        out.addAll(gen.text(code, styles: const PosStyles(align: PosAlign.center, bold: true, height: PosTextSize.size2, width: PosTextSize.size2)));
      }
      out.addAll(gen.hr());
      final validity = (v['validity'] ?? '').toString();
      final price = numOf(v, 'sellingPrice');
      if (validity.isNotEmpty) out.addAll(gen.text('الصلاحية: $validity', styles: const PosStyles(align: PosAlign.center)));
      if (price > 0) out.addAll(gen.text('السعر: ${formatCurrency(price)}', styles: const PosStyles(align: PosAlign.center)));
      out.addAll(gen.feed(2));
      out.addAll(gen.cut());
    }
    return out;
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final thermal = _mode != _Mode.a4;
    final inset = MediaQuery.viewPaddingOf(context).bottom;
    return SingleChildScrollView(
      padding: EdgeInsets.fromLTRB(Gap.page, Gap.md, Gap.page, inset + Gap.page),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text('طباعة الكروت', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
          const SizedBox(height: 2),
          Text('${widget.vouchers.length} كرت', style: TextStyle(fontSize: 12.5, color: c.onSurfaceVariant)),
          const SizedBox(height: Gap.lg),
          if (_loadingTpl)
            const LinearProgressIndicator()
          else if (_templates.isNotEmpty)
            DropdownButtonFormField<String>(
              key: ValueKey(_templateId),
              initialValue: _templateId,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'تصميم الكرت'),
              items: [for (final t in _templates) DropdownMenuItem(value: t['id'].toString(), child: Text('${t['name']}${t['isDefault'] == true ? ' (افتراضي)' : ''}', overflow: TextOverflow.ellipsis))],
              onChanged: _busy ? null : (v) => setState(() => _templateId = v),
            )
          else
            Text('لا يوجد تصميم كرت نشط؛ سيتم استخدام العرض القياسي.', style: TextStyle(fontSize: 12.5, color: c.onSurfaceVariant)),
          const SizedBox(height: Gap.md),
          SegmentedButton<_Mode>(
            showSelectedIcon: false,
            segments: const [
              ButtonSegment(value: _Mode.a4, label: Text('A4'), icon: Icon(Icons.description_outlined, size: 18)),
              ButtonSegment(value: _Mode.thermalTheme, label: Text('حرارية'), icon: Icon(Icons.receipt_long_outlined, size: 18)),
              ButtonSegment(value: _Mode.thermalText, label: Text('نص'), icon: Icon(Icons.text_snippet_outlined, size: 18)),
            ],
            selected: {_mode},
            onSelectionChanged: _busy || _loadingDev ? null : (s) {
              setState(() => _mode = s.first);
              if (s.first != _Mode.a4 && _mac == null) _loadDevices();
            },
          ),
          const SizedBox(height: 6),
          Text(
            switch (_mode) {
              _Mode.a4 => 'الطباعة على طابعة عادية أو الحفظ بصيغة PDF وفق تصميم الإدارة.',
              _Mode.thermalTheme => 'طابعة بلوتوث حرارية بتصميم الكرت المعتمد (تُطبع كصورة).',
              _Mode.thermalText => 'يتطلب النمط النصي دعم العربية في الطابعة. اختر النمط الحراري لطباعة التصميم ورمز QR.',
            },
            style: TextStyle(fontSize: 12, color: c.onSurfaceVariant),
          ),
          if (thermal) ...[
            const SizedBox(height: Gap.md),
            SegmentedButton<String>(
              showSelectedIcon: false,
              segments: const [ButtonSegment(value: '58', label: Text('ورق 58 مم')), ButtonSegment(value: '80', label: Text('ورق 80 مم'))],
              selected: {_paper},
              onSelectionChanged: _busy ? null : (s) => setState(() => _paper = s.first),
            ),
            const SizedBox(height: Gap.md),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48), alignment: Alignment.centerLeft),
              onPressed: _loadingDev || _busy ? null : _loadDevices,
              icon: _loadingDev ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.bluetooth_searching_rounded, size: 20),
              label: Text(
                _mac == null ? 'اختر طابعة بلوتوث' : 'الطابعة ${_devices.where((d) => d.macAdress == _mac).map((d) => d.name).firstOrNull ?? _mac}',
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: Gap.md),
            Text(_error!, style: TextStyle(color: context.tone(Tone.danger), fontWeight: FontWeight.w600)),
          ],
          const SizedBox(height: Gap.lg),
          FilledButton.icon(
            onPressed: _busy || _loadingDev || _loadingTpl ? null : _print,
            icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.print_rounded, size: 20),
            label: Text(_busy ? 'جارٍ التجهيز…' : 'طباعة'),
          ),
        ],
      ),
    );
  }
}
