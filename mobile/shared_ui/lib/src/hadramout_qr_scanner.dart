import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'hadramout_connection.dart';

/// شاشة مسح رمز QR بالكاميرا لربط تطبيقات حضرموت راديوس الخمسة بالخادم.
/// تتحقق من صيغة رمز الربط عبر `HadramoutEndpoint.parse` قبل إرجاع عنوان HTTPS صالح.
class HadramoutQrScannerScreen extends StatefulWidget {
  const HadramoutQrScannerScreen({super.key, this.role});
  final String? role;

  @override
  State<HadramoutQrScannerScreen> createState() => _HadramoutQrScannerScreenState();
}

class _HadramoutQrScannerScreenState extends State<HadramoutQrScannerScreen> {
  final MobileScannerController _controller = MobileScannerController(
    detectionSpeed: DetectionSpeed.noDuplicates,
    formats: const [BarcodeFormat.qrCode],
  );
  bool _handled = false;
  bool _torchOn = false;
  String? _statusMessage;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _onDetect(BarcodeCapture capture) {
    if (_handled || !mounted) return;
    for (final barcode in capture.barcodes) {
      final raw = barcode.rawValue;
      if (raw == null || raw.trim().isEmpty) continue;
      final origin = HadramoutEndpoint.parse(raw, role: widget.role);
      if (origin != null) {
        _handled = true;
        Navigator.of(context).pop<String>(widget.role == null ? origin.stored : raw);
        return;
      }
      setState(() {
        _statusMessage = 'الرمز غير صالح لهذا التطبيق. امسح رمز بوابتك.';
      });
    }
  }

  Future<void> _toggleTorch() async {
    try {
      await _controller.toggleTorch();
      if (mounted) setState(() => _torchOn = !_torchOn);
    } catch (_) {
      if (mounted) setState(() => _statusMessage = 'الفلاش غير متاح على هذا الجهاز.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('مسح رمز QR للخادم'),
          actions: [
            IconButton(
              tooltip: _torchOn ? 'إطفاء الفلاش' : 'تشغيل الفلاش',
              icon: Icon(_torchOn ? Icons.flash_on_rounded : Icons.flash_off_rounded),
              onPressed: _toggleTorch,
            ),
          ],
        ),
        body: Stack(
          fit: StackFit.expand,
          children: [
            MobileScanner(
              controller: _controller,
              onDetect: _onDetect,
              errorBuilder: (context, error, _) => Center(
                child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(Icons.videocam_off_rounded, size: 48, color: scheme.error),
                      const SizedBox(height: 12),
                      const Text(
                        'تعذر تشغيل الكاميرا. تأكد من منح إذن الكاميرا للتطبيق أو استخدم اللصق اليدوي.',
                        textAlign: TextAlign.center,
                      ),
                    ],
                  ),
                ),
              ),
            ),
            Align(
              alignment: Alignment.bottomCenter,
              child: Container(
                width: double.infinity,
                color: Colors.black.withValues(alpha: 0.72),
                padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
                child: SafeArea(
                  top: false,
                  child: Text(
                    _statusMessage ??
                        'وجّه الكاميرا نحو رمز QR الظاهر في لوحة إدارة حضرموت راديوس ← إعدادات تطبيقات الهاتف.',
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: Colors.white, fontSize: 13),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// يفتح شاشة مسح QR ويعيد عنوان HTTPS الموثّق أو `null` عند الإلغاء.
Future<String?> scanHadramoutPairingQr(BuildContext context, {String? role}) {
  return Navigator.of(context).push<String>(
    MaterialPageRoute(builder: (_) => HadramoutQrScannerScreen(role: role)),
  );
}
