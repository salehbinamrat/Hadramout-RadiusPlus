import 'package:esc_pos_utils_plus/esc_pos_utils_plus.dart';
import 'package:flutter/material.dart';
import 'package:print_bluetooth_thermal/print_bluetooth_thermal.dart';
import 'package:permission_handler/permission_handler.dart';

import '../../core/api/api_client.dart';
import '../../core/branding/company_brand.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/dialogs.dart';

/// Data kuitansi satu pembayaran yang ditagih kolektor.
class ReceiptData {
  const ReceiptData({
    required this.invoiceNumber,
    required this.customerName,
    required this.amount,
    this.username,
    this.customerId,
    this.method,
    this.paidAt,
    this.address,
    this.profileName,
  });
  final String invoiceNumber;
  final String customerName;
  final num amount;
  final String? username;
  final String? customerId;
  final String? method;
  final DateTime? paidAt;
  final String? address;
  final String? profileName;
}

/// Sheet cetak kuitansi ke printer thermal Bluetooth 58/80 mm (teks polos ESC/POS).
Future<void> showReceiptPrintSheet(BuildContext context, ReceiptData data) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (_) => _ReceiptSheet(data: data),
  );
}

class _ReceiptSheet extends StatefulWidget {
  const _ReceiptSheet({required this.data});
  final ReceiptData data;

  @override
  State<_ReceiptSheet> createState() => _ReceiptSheetState();
}

class _ReceiptSheetState extends State<_ReceiptSheet> {
  static String? _lastMac;
  static String _lastPaper = '58';

  String _paper = _lastPaper;
  List<BluetoothInfo> _devices = [];
  String? _mac;
  bool _loadingDev = false;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _mac = _lastMac;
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
        problem = 'البلوتوث متوقف. شغّل البلوتوث ثم اضغط البحث عن طابعة مجددًا.';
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
        title: const Text('اختر printer'),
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

  String _methodLabel(String? m) => switch (m) {
    'cash' => 'نقداً',
    'transfer' => 'تحويل بنكي',
    null || '' => '-',
    final other => other,
  };

  Future<List<int>> _receiptBytes() async {
    final d = widget.data;
    final profile = await CapabilityProfile.load();
    final gen = Generator(_paper == '58' ? PaperSize.mm58 : PaperSize.mm80, profile);
    const center = PosStyles(align: PosAlign.center);
    final out = <int>[...gen.reset()];
    final company = CompanyBrand.instance.name;
    if (company != null && company.isNotEmpty) {
      out.addAll(gen.text(company, styles: const PosStyles(align: PosAlign.center, bold: true, height: PosTextSize.size2)));
    }
    out.addAll(gen.text('إيصال دفع', styles: const PosStyles(align: PosAlign.center, bold: true)));
    out.addAll(gen.hr());
    void row(String label, String? value) {
      if (value == null || value.trim().isEmpty) return;
      out.addAll(gen.row([
        PosColumn(text: label, width: 4),
        PosColumn(text: value, width: 8, styles: const PosStyles(align: PosAlign.right)),
      ]));
    }

    row('No', d.invoiceNumber);
    row('التاريخ', formatDateTime(d.paidAt ?? DateTime.now()));
    row('المشترك', d.customerName);
    row('Username', d.username);
    row('ID', d.customerId);
    row('الباقة', d.profileName);
    row('الطريقة', _methodLabel(d.method));
    if (d.address != null && d.address!.trim().isNotEmpty) {
      out.addAll(gen.text(d.address!.trim()));
    }
    out.addAll(gen.hr());
    out.addAll(gen.text('الإجمالي', styles: center));
    out.addAll(gen.text(formatCurrency(d.amount), styles: const PosStyles(align: PosAlign.center, bold: true, height: PosTextSize.size2, width: PosTextSize.size2)));
    out.addAll(gen.hr());
    out.addAll(gen.text('مدفوعة', styles: const PosStyles(align: PosAlign.center, bold: true)));
    out.addAll(gen.text('شكرًا لك', styles: center));
    out.addAll(gen.feed(2));
    out.addAll(gen.cut());
    return out;
  }

  Future<void> _print() async {
    if (_mac == null) {
      setState(() => _error = 'اختر طابعة بلوتوث أولًا.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      _lastMac = _mac;
      _lastPaper = _paper;
      final bytes = await _receiptBytes();
      final ok = await PrintBluetoothThermal.connect(macPrinterAddress: _mac!);
      if (!ok) throw ApiException('تعذر الاتصال بالطابعة. تأكد من تشغيلها وقربها من الجهاز.');
      try {
        final sent = await PrintBluetoothThermal.writeBytes(bytes);
        if (!sent) throw ApiException('تعذر إرسال البيانات إلى الطابعة.');
      } finally {
        await PrintBluetoothThermal.disconnect;
      }
      if (mounted) showToast(context, 'تم إرسال الإيصال إلى الطابعة');
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (e) {
      if (mounted) setState(() => _error = 'فشل الطباعة: $e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final d = widget.data;
    final inset = MediaQuery.viewPaddingOf(context).bottom;
    return SingleChildScrollView(
      padding: EdgeInsets.fromLTRB(Gap.page, Gap.md, Gap.page, inset + Gap.page),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text('طباعة الإيصال', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
          const SizedBox(height: 2),
          Text('${d.customerName} · ${formatCurrency(d.amount)}', style: TextStyle(fontSize: 12.5, color: c.onSurfaceVariant)),
          const SizedBox(height: Gap.lg),
          SegmentedButton<String>(
            showSelectedIcon: false,
            segments: const [ButtonSegment(value: '58', label: Text('ورق 58 مم')), ButtonSegment(value: '80', label: Text('ورق 80 مم'))],
            selected: {_paper},
            onSelectionChanged: (s) => setState(() => _paper = s.first),
          ),
          const SizedBox(height: Gap.md),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48), alignment: Alignment.centerLeft),
            onPressed: _loadingDev ? null : _loadDevices,
            icon: _loadingDev ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.bluetooth_searching_rounded, size: 20),
            label: Text(
              _mac == null ? 'اختر printer Bluetooth' : 'Printer: ${_devices.where((x) => x.macAdress == _mac).map((x) => x.name).firstOrNull ?? _mac}',
              overflow: TextOverflow.ellipsis,
            ),
          ),
          if (_error != null) ...[
            const SizedBox(height: Gap.md),
            Text(_error!, style: TextStyle(color: context.tone(Tone.danger), fontWeight: FontWeight.w600)),
          ],
          const SizedBox(height: Gap.lg),
          FilledButton.icon(
            onPressed: _busy ? null : _print,
            icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.print_rounded, size: 20),
            label: Text(_busy ? 'جارٍ الطباعة…' : 'طباعة'),
          ),
        ],
      ),
    );
  }
}
