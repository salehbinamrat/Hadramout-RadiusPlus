import 'dart:convert';

import 'package:esc_pos_utils_plus/esc_pos_utils_plus.dart';
import 'package:flutter/material.dart';
import 'package:image/image.dart' as img;
import 'package:print_bluetooth_thermal/print_bluetooth_thermal.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:provider/provider.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show VoucherPrintJob;

import '../../core/api/api_client.dart';
import '../../core/storage/app_storage.dart';
import '../auth/auth_provider.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/dialogs.dart';
import 'thermal_delivery.dart';
import 'print_receipts.dart';
import 'local_printer.dart';
import 'private_pdf.dart';

/// Buka sheet cetak untuk daftar voucher (A4 biasa atau thermal Bluetooth).
Future<void> showVoucherPrintSheet(BuildContext context, List<Map<String, dynamic>> vouchers) {
  final auth = context.read<AuthProvider>();
  final user = auth.user;
  final server = ApiClient.instance.baseUrl;
  final generation = ApiClient.instance.uploads.generation;
  if (user == null || user.id.isEmpty) return Future<void>.value();
  bool canPrint() => auth.status == AuthStatus.authenticated && identical(auth.user, user) &&
      generation == ApiClient.instance.uploads.generation && ApiClient.instance.baseUrl == server;
  if (!canPrint()) return Future<void>.value();
  final selection = [for (final v in vouchers) <String, dynamic>{'id': v['id'], 'code': v['code']}];
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (_) => _PrintSheet(
      vouchers: selection,
      owner: user, canPrint: canPrint,
      printerScope: printScope(server, user.id),
    ),
  );
}

enum _Mode { a4, thermalTheme, thermalText }

class _PrintSheet extends StatefulWidget {
  const _PrintSheet({required this.vouchers, required this.owner, required this.printerScope, required this.canPrint});
  final Object owner;
  final String printerScope;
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
  int _spacing = 1;
  int _sent = 0;
  int _contrast = 0;
  List<BluetoothInfo> _devices = [];
  String? _mac;
  String _port = 'bluetooth';
  String? _local;
  bool _tested = false;
  bool get _bluetooth => _port == 'bluetooth';
  String? get _target => _bluetooth ? _mac : _local;

  Future<bool> _open() => _bluetooth
      ? PrintBluetoothThermal.connect(macPrinterAddress: _mac!)
      : LocalPrinter.open(_port, _local!);

  Future<bool> _write(List<int> bytes) => _bluetooth
      ? PrintBluetoothThermal.writeBytes(bytes) : LocalPrinter.write(bytes);

  Future<void> _close() async {
    if (_bluetooth) {
      await PrintBluetoothThermal.disconnect;
    } else {
      await LocalPrinter.close();
    }
  }

  Future<void> _chooseLocal() async {
    if (_loadingDev || _busy) return;
    setState(() { _loadingDev = true; _error = null; });
    try {
      String? picked;
      if (_port == 'wifi') {
        var host = _local ?? '';
        picked = await showDialog<String>(context: context, builder: (ctx) =>
          StatefulBuilder(builder: (ctx, update) => AlertDialog(
            title: const Text('طابعة Wi-Fi محلية'),
            content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
              const Text('يستخدم ESC/POS المنفذ 9100 دون تشفير. استخدم شبكة خاصة موثوقة وتحقق من عنوان الطابعة قبل تسليم أي كرت.'),
              TextFormField(initialValue: host, textDirection: TextDirection.ltr, maxLength: 15,
                decoration: const InputDecoration(hintText:'192.168.1.20'),
                onChanged: (value)=>update(()=>host=value.trim())),
            ])),
            actions: [
              TextButton(onPressed: ()=>Navigator.pop(ctx),child: const Text('إلغاء')),
              FilledButton(onPressed: isPrinterAddress(host) ? ()=>Navigator.pop(ctx,host) : null,
                child: const Text('اختيار')),
            ],
          )));
      } else {
        final devices = await LocalPrinter.devices();
        _checkSession();
        if (devices.isEmpty) throw ApiException('وصّل طابعة USB من فئة الطابعات عبر OTG ثم أعد البحث.');
        if (!mounted) return;
        picked = await showDialog<String>(context: context, builder: (ctx) => SimpleDialog(
          title: const Text('طابعات USB المتصلة'),
          children: [for (final id in devices) SimpleDialogOption(
            onPressed: ()=>Navigator.pop(ctx,id), child: Text('USB · $id',textDirection:TextDirection.ltr))],
        ));
      }
      if (mounted && picked != null && widget.canPrint()) {
        setState(() { _local = picked; _tested = false; });
      }
    } on ApiException catch(e) {
      if (mounted) setState(()=>_error=e.message);
    } catch (_) {
      if (mounted) setState(()=>_error='تعذر اختيار الطابعة.');
    } finally {
      if (mounted) setState(()=>_loadingDev=false);
    }
  }
  bool _loadingTpl = true;
  bool _loadingDev = false;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _mac = _lastMac[widget.owner];
    _restorePrinter();
    _loadTemplates();
  }

  Future<void> _restorePrinter() async {
    try {
      final raw = await AppStorage.instance.readPrinter(widget.printerScope);
      if (!mounted || !widget.canPrint() || raw == null || _mode != _Mode.a4 || _busy) return;
      final saved = jsonDecode(raw);
      if (saved is Map && ['58', '80'].contains(saved['paper'])) {
        setState(() {
          if (saved['mac'] is String) _mac ??= saved['mac'];
          if (saved['port'] == 'wifi' && saved['address'] is String && isPrinterAddress(saved['address'])) {
            _port = 'wifi';
            _local = saved['address'];
          } else if (saved['port'] == 'usb') {
            _port = 'usb';
            // USB device numbers can be reused after unplugging.
          }
          _paper = saved['paper'];
          if (saved['spacing'] is int && [1, 2, 3].contains(saved['spacing'])) _spacing = saved['spacing'];
          if (saved['contrast'] is int && [-1, 0, 1].contains(saved['contrast'])) _contrast = saved['contrast'];
        });
      }
    } catch (_) {
      // Device selection remains available if secure storage is unavailable.
    }
  }

  Future<void> _testPrinter() async {
    if (_busy || _target == null || !widget.canPrint()) return;
    setState(() { _busy = true; _error = null; _tested = false; });
    try {
      final profile = await CapabilityProfile.load();
      final gen = Generator(_paper == '58' ? PaperSize.mm58 : PaperSize.mm80, profile);
      final bytes = [...gen.reset(), ...gen.text('Hadramout RadiusPlus - $_paper mm'),
        ...gen.qrcode('Hadramout-RadiusPlus-test'), ...gen.feed(3)];
      await _send(null, bytes);
      if (!mounted || !widget.canPrint()) return;
      final read = await confirmAction(context, title: 'نتيجة الاختبار',
        message: 'هل خرجت ورقة الاختبار من الطابعة الصحيحة وقرأت رمز Hadramout-RadiusPlus-test؟',
        confirmLabel: 'تحققت من الطابعة');
      if (!read || !mounted || !widget.canPrint()) return;
      setState(()=>_tested=true);
      await _savePrinter();
    } catch (_) {
      if (mounted) setState(() => _error = 'تعذر إرسال اختبار الطابعة.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _loadTemplates() async {
    try {
      final res = await ApiClient.instance.get('/api/agent/voucher-templates');
      final list = ((res is Map ? res['templates'] : null) as List?)?.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList() ?? [];
      if (!mounted || !widget.canPrint()) return;
      setState(() {
        _templates = list;
        _templateId = null;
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

  Future<void> _print({bool share = false}) async {
    if (_busy || _loadingDev || _loadingTpl) return;
    setState(() {
      _busy = true;
      _sent = 0;
      _error = null;
    });
    try {
      _checkSession();
      if (share) {
        if (widget.vouchers.length > maxSharedCards) throw ApiException('الحد الأقصى للمشاركة $maxSharedCards كرتًا.');
        final accepted = await confirmAction(context, title:'مشاركة ملف يحتوي بيانات دخول',
          message:'اختر جهة موثوقة فقط. ينتهي إذن القراءة بعد دقيقتين أو عند تسجيل الخروج. قد يحتفظ المستلم بنسخة من الكروت.',
          confirmLabel:'تجهيز الملف');
        if (!accepted) return;
        _checkSession();
      }
      final paper = share ? '80' : _mode == _Mode.a4 ? 'a4' : _paper;
      if (_mode != _Mode.a4 && _target == null) throw ApiException('اختر الطابعة أولًا.');
      if (_mode != _Mode.a4 && !_bluetooth && !_tested) throw ApiException('تحقق من ورقة الاختبار أولًا.');
      final selection = {
        'codes': _codes,
        'voucherIds': [for (final v in widget.vouchers) v['id']],
      };
      const path = '/api/agent/vouchers/print-html';
      final res = await ApiClient.instance.post(path, data: {
        ...selection,
        'paper': paper,
        'trackAttempt': true,
        if (_templateId != null) 'templateId': _templateId,
        if (share) 'output':'share-pdf',
        if (_mode == _Mode.a4 && !share) 'confirmBeforePrint': true,
        if (_mode == _Mode.thermalTheme) 'output': 'thermal-raster',
        if (_mode == _Mode.thermalText) 'output': 'thermal-text',
      });
      _checkSession();
      if (res is! Map) throw const FormatException();
      final attempt = res['attemptId'];
      if (attempt is! String || attempt.isEmpty) throw const FormatException();
      final job = VoucherPrintJob(
        response: res, count: widget.vouchers.length, paper: paper,
        checkSession: _checkSession,
        confirmStock: (times) => ApiClient.instance.post(path, data: {
          ...selection, 'output': 'confirm-print', 'times': times,
        }),
      );
      if (share) {
        if (res['sharePrepared'] != true) throw const FormatException();
        await shareCardPdf(job);
        return;
      }
      switch (_mode) {
        case _Mode.a4:
          await job.printA4();
        case _Mode.thermalTheme:
          await _sendTheme(job);
        case _Mode.thermalText:
          await _send(job, await _textBytes(res['cards']));
      }
      if (!mounted || !widget.canPrint()) return;
      final status = await showDialog<String>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('نتيجة الطباعة'),
          content: const Text('تحقّق من خروج جميع الكروت ووضوحها. إذا طُبع جزء فقط أو لم تتأكد من النتيجة، اختر غير مؤكدة.'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('غير مؤكدة')),
            TextButton(onPressed: () => Navigator.pop(ctx, 'FAILED'), child: const Text('لم تُطبع')),
            FilledButton(onPressed: () => Navigator.pop(ctx, 'CONFIRMED'), child: const Text('طُبعت كاملة')),
          ],
        ),
      );
      if (status == null || !mounted || !widget.canPrint()) return;
      try {
        final saved = await PrintReceipts.instance.record(widget.printerScope, attempt, status, widget.canPrint);
        if (!mounted || !widget.canPrint()) return;
        if (saved) {
          showToast(context, 'سُجّلت نتيجة الطباعة.');
        } else {
          setState(() => _error = 'حُفظت النتيجة على الجهاز. حدّث اللوحة لإعادة إرسال التأكيد دون إعادة الطباعة.');
        }
      } catch (_) {
        if (mounted) setState(() => _error = 'تعذّر حفظ النتيجة محليًا. راجع سجل الطباعة قبل إعادة المحاولة.');
      }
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

  Future<void> _send(VoucherPrintJob? job, List<int> bytes) async {
    _checkSession();
    final ok = await _open();
    if (!ok) throw ApiException('تعذر الاتصال بالطابعة. تأكد من تشغيلها وقربها من الجهاز.');
    try {
      if (job != null) await job.confirm();
      _checkSession();
      final sent = await _write(bytes);
      if (!sent) throw ApiException('تعذر إرسال البيانات إلى الطابعة.');
      if (job != null) await _savePrinter();
    } finally {
      await _close();
    }
  }

  Future<void> _savePrinter() async {
    _lastMac[widget.owner] = _mac;
    try {
      await AppStorage.instance.savePrinter(widget.printerScope, jsonEncode({'mac': _mac, 'port':_port, if (_port == 'wifi') 'address':_local, 'paper': _paper, 'spacing': _spacing, 'contrast': _contrast}));
    } catch (_) {
      // A settings write failure must not trigger another print.
    }
  }

  Future<void> _sendTheme(VoucherPrintJob job) async {
    final profile = await CapabilityProfile.load();
    final gen = Generator(_paper == '58' ? PaperSize.mm58 : PaperSize.mm80, profile);
    final targetW = _paper == '58' ? 384 : 576;
    var connected = false;
    Stream<List<int>> prepare() async* {
      var index = 0;
      await for (final png in job.thermalCards()) {
        final decoded = img.decodeImage(png);
        if (decoded == null || decoded.width != targetW || decoded.height > 2600) {
          throw ApiException('تعذر تجهيز صورة الكرت للطباعة.');
        }
        final image = _trimBottom(decoded);
        if (_contrast != 0) {
          final threshold = 128 + _contrast * 30;
          for (final pixel in image) {
            final value = pixel.luminance < threshold ? 0 : 255;
            pixel.setRgb(value, value, value);
          }
        }
        if (index == 0) {
          _checkSession();
          if (!mounted) throw const FormatException();
          final preview = MemoryImage(img.encodePng(image));
          final accepted = await showDialog<bool>(
            context: context,
            builder: (ctx) => AlertDialog(
              title: Text('معاينة أول كرت · $_paper مم'),
              content: SingleChildScrollView(child: Image(image: preview)),
              actions: [
                TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('رجوع')),
                FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text('إرسال ${job.count} كرت')),
              ],
            ),
          );
          await preview.evict();
          if (accepted != true) throw ApiException('أُغلقت المعاينة دون إرسال الكروت.');
          _checkSession();
          connected = await _open();
          if (!connected) throw ApiException('تعذر الاتصال بالطابعة.');
        }
        index++;
        yield [
          if (index == 1) ...gen.reset(),
          ...gen.imageRaster(image, align: PosAlign.center),
          ...gen.feed(_spacing),
          if (index == job.count) ...[...gen.feed(2), ...gen.cut()],
        ];
      }
    }

    try {
      await deliverThermal(
        cards: prepare(),
        confirm: job.confirm,
        send: (bytes) async {
          _checkSession();
          if (!await _write(bytes)) {
            throw ApiException('توقف الإرسال. افحص آخر كرت مطبوع قبل الاستكمال.');
          }
        },
        progress: (count) {
          if (mounted) setState(() => _sent = count);
        },
      );
      await _savePrinter();
    } finally {
      if (connected) await _close();
    }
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
        out.addAll(gen.text('اسم المستخدم', styles: const PosStyles(align: PosAlign.center)));
        out.addAll(gen.text(code, styles: const PosStyles(align: PosAlign.center, bold: true, height: PosTextSize.size2, width: PosTextSize.size2)));
        out.addAll(gen.text('كلمة المرور', styles: const PosStyles(align: PosAlign.center)));
        out.addAll(gen.text(pass, styles: const PosStyles(align: PosAlign.center, bold: true, height: PosTextSize.size2, width: PosTextSize.size2)));
      } else {
        out.addAll(gen.text('رمز الكرت', styles: const PosStyles(align: PosAlign.center)));
        out.addAll(gen.text(code, styles: const PosStyles(align: PosAlign.center, bold: true, height: PosTextSize.size2, width: PosTextSize.size2)));
      }
      out.addAll(gen.hr());
      final validity = (v['validity'] ?? '').toString();
      final speed = (v['speed'] ?? '').toString();
      final price = numOf(v, 'sellingPrice');
      if (validity.isNotEmpty) out.addAll(gen.text('الصلاحية: $validity', styles: const PosStyles(align: PosAlign.center)));
      if (speed.isNotEmpty) out.addAll(gen.text('السرعة: $speed', styles: const PosStyles(align: PosAlign.center)));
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
              decoration: const InputDecoration(labelText: 'التصميم عند غياب قالب الباقة'),
              hint: const Text('قالب الباقة أو القالب الافتراضي'),
              items: [const DropdownMenuItem<String>(value: null, child: Text('تلقائي')), for (final t in _templates) DropdownMenuItem(value: t['id'].toString(), child: Text('${t['name']}${t['isDefault'] == true ? ' (افتراضي)' : ''}', overflow: TextOverflow.ellipsis))],
              onChanged: _busy ? null : (v) => setState(() => _templateId = v),
            )
          else
            Text('لا يوجد تصميم كرت نشط؛ سيتم استخدام العرض القياسي.', style: TextStyle(fontSize: 12.5, color: c.onSurfaceVariant)),
          const SizedBox(height: Gap.md),
          SegmentedButton<_Mode>(
            showSelectedIcon: false,
            segments: const [
              ButtonSegment(value: _Mode.a4, label: Text('A4'), icon: Icon(Icons.description_outlined, size: 18)),
              ButtonSegment(value: _Mode.thermalTheme, label: Text('حراري'), icon: Icon(Icons.receipt_long_outlined, size: 18)),
              ButtonSegment(value: _Mode.thermalText, label: Text('نصي'), icon: Icon(Icons.text_snippet_outlined, size: 18)),
            ],
            selected: {_mode},
            onSelectionChanged: _busy || _loadingDev ? null : (s) {
              setState(() => _mode = s.first);
            },
          ),
          const SizedBox(height: 6),
          Text(
            switch (_mode) {
              _Mode.a4 => 'الطباعة على طابعة عادية أو الحفظ كملف PDF حسب تصميم الكرت المعتمد.',
              _Mode.thermalTheme => 'طابعة حرارية بتصميم الكرت المعتمد (تُطبع كصورة).',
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
            SegmentedButton<String>(
              showSelectedIcon: false,
              segments: const [
                ButtonSegment(value:'bluetooth',label:Text('بلوتوث')),
                ButtonSegment(value:'wifi',label:Text('Wi-Fi')),
                ButtonSegment(value:'usb',label:Text('USB')),
              ],
              selected:{_port},
              onSelectionChanged:_busy || _loadingDev ? null : (s)=>setState((){
                _port=s.first; _local=null; _tested=false; _error=null;
              }),
            ),
            if (_mode == _Mode.thermalTheme) ...[
              const Text('تباعد الكروت بالأسطر'),
              SegmentedButton<int>(
                segments: const [ButtonSegment(value: 1, label: Text('1')), ButtonSegment(value: 2, label: Text('2')), ButtonSegment(value: 3, label: Text('3'))],
                selected: {_spacing},
                onSelectionChanged: _busy ? null : (s) => setState(() => _spacing = s.first),
              ),
              const Text('درجة السواد في الصورة'),
              SegmentedButton<int>(
                segments: const [ButtonSegment(value: -1, label: Text('فاتح')), ButtonSegment(value: 0, label: Text('تلقائي')), ButtonSegment(value: 1, label: Text('داكن'))],
                selected: {_contrast},
                onSelectionChanged: _busy ? null : (s) => setState(() => _contrast = s.first),
              ),
              if (_sent > 0) Text('أُرسل $_sent من ${widget.vouchers.length} · تحقّق من الورق قبل الإعادة'),
            ],
            if (_bluetooth) ...[
            TextButton(onPressed: _busy || _loadingDev ? null : () async {
              try { await LocalPrinter.pair(); } catch (_) {
                if (mounted) setState(()=>_error='افتح إعدادات البلوتوث من الهاتف للاقتران.');
              }
            },child: const Text('اقتران من إعدادات الهاتف')),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48), alignment: Alignment.centerLeft),
              onPressed: _loadingDev || _busy ? null : _loadDevices,
              icon: _loadingDev ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.bluetooth_searching_rounded, size: 20),
              label: Text(
                _mac == null ? 'اختر طابعة بلوتوث' : 'الطابعة ${_devices.where((d) => d.macAdress == _mac).map((d) => d.name).firstOrNull ?? _mac}',
                overflow: TextOverflow.ellipsis,
              ),
            ),
            ] else ...[
              OutlinedButton.icon(
                onPressed: _busy || _loadingDev ? null : _chooseLocal,
                icon: Icon(_port=='wifi' ? Icons.wifi : Icons.usb),
                label: Text(_local ?? (_port=='wifi' ? 'تحديد عنوان الطابعة' : 'بحث عبر USB OTG')),
              ),
              if (_port=='wifi') const Text('تنقل الشبكة المحلية بيانات الكروت دون تشفير. استخدم شبكة موثوقة فقط.'),
              if (!_tested) const Text('اطبع ورقة الاختبار وتحقق من الطابعة المختارة أولًا.'),
            ],
            TextButton.icon(
              icon: const Icon(Icons.print_outlined),
              label: const Text('اختبار الطابعة دون كروت'),
              onPressed: _target == null || _busy || _loadingDev ? null : _testPrinter,
            ),
          ],
          if (!thermal) OutlinedButton.icon(
            onPressed: _busy || _loadingTpl || widget.vouchers.length > maxSharedCards ? null : ()=>_print(share:true),
            icon: const Icon(Icons.ios_share_rounded),
            label: const Text('مشاركة PDF خاص · حتى $maxSharedCards كرتًا'),
          ),
          if (_error != null) ...[
            const SizedBox(height: Gap.md),
            Text(_error!, style: TextStyle(color: context.tone(Tone.danger), fontWeight: FontWeight.w600)),
          ],
          const SizedBox(height: Gap.lg),
          FilledButton.icon(
            onPressed: _busy || _loadingDev || _loadingTpl ? null : ()=>_print(),
            icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.print_rounded, size: 20),
            label: Text(_busy ? 'جاري التحضير…' : 'طباعة'),
          ),
        ],
      ),
    );
  }
}
