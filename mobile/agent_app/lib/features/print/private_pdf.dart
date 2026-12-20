import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show VoucherPrintJob;

const _channel = MethodChannel('radiusplus/agent/printer');
const maxSharedCards = 12;
const _limit = 8 * 1024 * 1024;

/// Only server-rendered card pixels enter the document, including the shaped
/// Arabic text and QR. Images are never handed to a network image loader.
Future<Uint8List> buildCardPdf(List<Uint8List> images) async {
  if (images.isEmpty || images.length > maxSharedCards) throw const FormatException();
  final document = pw.Document();
  var bytes = 0;
  for (final image in images) {
    bytes += image.length;
    if (bytes > _limit) throw const FormatException();
    final source = pw.MemoryImage(image);
    final width = source.width, height = source.height;
    if (width != 576 || height == null || height <= 0 || height > 2600) throw const FormatException();
    const mm = PdfPageFormat.mm;
    document.addPage(pw.Page(
      pageFormat: PdfPageFormat(84 * mm, (4 + 80 * height / 576) * mm, marginAll: 2 * mm),
      build: (_) => pw.Image(source, fit: pw.BoxFit.contain),
    ));
  }
  final result = await document.save();
  if (result.length > _limit) throw const FormatException();
  return result;
}

Future<void> shareCardPdf(VoucherPrintJob job) async {
  if (job.count > maxSharedCards) throw const FormatException();
  final images = <Uint8List>[];
  var bytes = 0;
  await for (final image in job.thermalCards()) {
    bytes += image.length;
    if (bytes > _limit) throw const FormatException();
    images.add(image);
  }
  final pdf = await compute(buildCardPdf, images);
  await job.confirm();
  job.checkSession();
  await _channel.invokeMethod<void>('sharePdf', pdf);
}

Future<void> forgetCardPdf() async {
  try {
    await _channel.invokeMethod<void>('forgetPdf');
  } on MissingPluginException {
    // No Android grant exists on other platforms.
  } on PlatformException {
    // Never delay local sign-out. The provider enforces expiry independently.
  }
}
