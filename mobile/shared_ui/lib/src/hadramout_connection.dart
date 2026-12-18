import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart' show kReleaseMode;
import 'package:flutter/services.dart';
import 'hadramout_auth.dart';
import 'hadramout_qr_scanner.dart';

/// HTTPS is mandatory in release. A loopback-only exception permits isolated CI/debug fixtures.
bool hadramoutTransportAllowed(Uri uri) => uri.scheme == 'https' || (!kReleaseMode && uri.scheme == 'http' && const {'127.0.0.1', '::1', 'localhost', '10.0.2.2'}.contains(uri.host));

const hadramoutMobileApiVersion = 1;
const hadramoutMobileProduct = 'hadramout-radius';
const _mobileRoles = {'admin', 'agent', 'collector', 'customer', 'technician'};

String? parseHadramoutPairing(String raw) {
  var text = raw.trim();
  if (text.length > 2048) return null;
  if (text.startsWith('{')) {
    try {
      final data = jsonDecode(text);
      if (data is! Map || data['product'] != hadramoutMobileProduct ||
          data['apiVersion'] is! int || data['apiVersion'] != hadramoutMobileApiVersion || data['origin'] is! String) {
        return null;
      }
      text = data['origin'] as String;
    } catch (_) { return null; }
  }
  final origin = normalizeHadramoutServer(text);
  if (origin == null || Uri.parse(origin).scheme != 'https') return null;
  return origin;
}

class HadramoutConnectionException implements Exception {
  const HadramoutConnectionException(this.message);
  final String message;
}

class HadramoutConnectionInfo {
  const HadramoutConnectionInfo(this.company, this.version, this.loginConfigured);
  final String company;
  final String version;
  final bool loginConfigured;
}

HadramoutConnectionInfo validateHadramoutConnection(Object? data, String role) {
  if (!_mobileRoles.contains(role) || data is! Map || data['success'] != true || data['product'] != hadramoutMobileProduct ||
      data['role'] != role || data['databaseReady'] != true || data['loginConfigured'] is! bool) {
    throw const HadramoutConnectionException('تعذر التحقق من هوية الخادم أو جاهزية قاعدة البيانات.');
  }
  if (data['apiVersion'] is! int || data['apiVersion'] != hadramoutMobileApiVersion) {
    throw const HadramoutConnectionException('إصدار واجهة الخادم غير متوافق مع التطبيق.');
  }
  return HadramoutConnectionInfo(data['companyName']?.toString() ?? 'حضرموت راديوس',
      data['serverVersion']?.toString() ?? 'غير معروف', data['loginConfigured'] == true);
}

Future<HadramoutConnectionInfo> probeHadramoutConnection(String origin, String role) async {
  if (!_mobileRoles.contains(role)) {
    throw const HadramoutConnectionException('نوع التطبيق غير متوافق مع خدمة الربط.');
  }
  final normalized = parseHadramoutPairing(origin);
  if (normalized == null) throw const HadramoutConnectionException('أدخل عنوان HTTPS موثوقًا.');
  final client = HttpClient()..connectionTimeout = const Duration(seconds: 10);
  Future<Map> getJson(Uri uri) async {
    final request = await client.getUrl(uri);
    request.followRedirects = false;
    request.headers.set(HttpHeaders.acceptHeader, 'application/json');
    final response = await request.close();
    if (response.statusCode == 429) {
      throw const HadramoutConnectionException('طلبات اتصال كثيرة. حاول مرة أخرى لاحقًا.');
    }
    if (response.statusCode == 503) {
      throw const HadramoutConnectionException('خدمة الخادم غير جاهزة حاليًا. تواصل مع المسؤول.');
    }
    if (response.statusCode != 200) throw const HadramoutConnectionException('خدمة الربط غير متاحة أو غير متوافقة.');
    if (response.headers.contentType?.mimeType != 'application/json') {
      throw const HadramoutConnectionException('أعاد الخادم محتوى غير متوافق مع خدمة الربط. تحقق من العنوان.');
    }
    final bytes = <int>[];
    await for (final chunk in response) {
      if (bytes.length + chunk.length > 65536) throw const HadramoutConnectionException('استجابة الخادم غير صالحة.');
      bytes.addAll(chunk);
    }
    final decoded = jsonDecode(utf8.decode(bytes));
    if (decoded is! Map) throw const HadramoutConnectionException('استجابة الخادم غير صالحة.');
    return decoded;
  }
  try {
    return await (() async {
      final uri = Uri.parse('$normalized/api/public/mobile-connection').replace(queryParameters: {'role': role});
      final info = validateHadramoutConnection(await getJson(uri), role);
      if (role == 'admin') {
        final csrf = await getJson(Uri.parse('$normalized/api/auth/csrf'));
        if (csrf['csrfToken'] is! String || (csrf['csrfToken'] as String).trim().isEmpty) {
          throw const HadramoutConnectionException('خدمة تسجيل دخول الإدارة غير متاحة.');
        }
      }
      return info;
    })().timeout(const Duration(seconds: 20));
  } on TimeoutException {
    throw const HadramoutConnectionException('انتهت مهلة الاتصال بالخادم. تحقق من الشبكة أو VPN ثم حاول مجددًا.');
  } on FormatException {
    throw const HadramoutConnectionException('استجابة الخادم غير صالحة. تحقق من عنوان الخدمة وتوافق إصدارها.');
  } on HandshakeException {
    throw const HadramoutConnectionException('شهادة HTTPS غير موثوقة. راجع مسؤول الخادم.');
  } on HadramoutConnectionException { rethrow; }
  catch (_) { throw const HadramoutConnectionException('تعذر الاتصال بالخادم. تحقق من الشبكة المحلية أو VPN والعنوان والشهادة.'); }
  finally { client.close(force: true); }
}

/// The five apps use the same tested connection wizard; no credentials are sent.
class HadramoutServerSetup extends StatefulWidget {
  const HadramoutServerSetup({super.key, required this.role, required this.currentOrigin, required this.onSave});
  final String role;
  final String currentOrigin;
  final Future<void> Function(String) onSave;
  @override
  State<HadramoutServerSetup> createState() => _HadramoutServerSetupState();
}
class _HadramoutServerSetupState extends State<HadramoutServerSetup> {
  late final TextEditingController _origin;
  bool _busy = false;
  String? _message;
  @override
  void initState() { super.initState(); _origin = TextEditingController(text: hadramoutServerConfigured(widget.currentOrigin) ? widget.currentOrigin : ''); }
  @override
  void dispose() { _origin.dispose(); super.dispose(); }
  Future<void> _paste() async {
    if (!mounted || _busy) return;
    setState(() { _busy = true; _message = null; });
    try {
      final clip = await Clipboard.getData('text/plain');
      if (!mounted) return;
      final origin = parseHadramoutPairing(clip?.text ?? '');
      if (origin == null) {
        setState(() => _message = 'بيانات الربط المنسوخة غير صالحة أو غير متوافقة.');
        return;
      }
      setState(() => _origin.text = origin);
    } catch (_) {
      if (mounted) setState(() => _message = 'تعذر قراءة الحافظة. أدخل عنوان الخادم يدويًا.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }
  Future<void> _scanQr() async {
    if (!mounted || _busy) return;
    setState(() => _message = null);
    try {
      final scanned = await scanHadramoutPairingQr(context);
      if (!mounted || scanned == null) return;
      setState(() => _origin.text = scanned);
    } catch (_) {
      if (mounted) setState(() => _message = 'تعذر مسح رمز QR. تحقق من إذن الكاميرا أو الصق العنوان يدويًا.');
    }
  }
  Future<void> _test() async {
    if (!mounted || _busy) return;
    final origin = parseHadramoutPairing(_origin.text);
    if (origin == null) { setState(() => _message = 'أدخل عنوان HTTPS صالحًا دون مسار API أو بيانات اعتماد.'); return; }
    setState(() { _busy = true; _message = null; });
    try {
      final info = await probeHadramoutConnection(origin, widget.role);
      if (!mounted) return;
      if (!info.loginConfigured) {
        setState(() => _message = 'تم التحقق من الخادم، لكن خدمة تسجيل الدخول غير مهيأة. تواصل مع المسؤول لتفعيل التحقق.');
        return;
      }
      final confirmed = await showDialog<bool>(context: context, builder: (context) => AlertDialog(
        title: const Text('تأكيد الخادم'), scrollable: true, content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(info.company), Text('إصدار النظام: ${info.version}'), SelectableText(origin, textDirection: TextDirection.ltr),
          const Text('تم التحقق من هوية الخدمة وتوافقها. تسجيل الدخول الفعلي لم يُختبر بعد. تحقق من العنوان مع مسؤول الشبكة.'),
        ]), actions: [TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('إلغاء')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('حفظ ومتابعة'))],
      ));
      if (!mounted || confirmed != true) return;
      await widget.onSave(origin);
      if (mounted) Navigator.pop(context, true);
    } on HadramoutConnectionException catch (e) { if (mounted) setState(() => _message = e.message); }
    catch (_) { if (mounted) setState(() => _message = 'تعذر حفظ إعدادات الخادم. حاول مرة أخرى.'); }
    finally { if (mounted) setState(() => _busy = false); }
  }
  @override
  Widget build(BuildContext context) => HadramoutAuthSurface(child: Scaffold(
    appBar: AppBar(title: const Text('ربط التطبيق بالخادم')),
    body: SafeArea(child: ListView(padding: const EdgeInsets.all(20), children: [
      const Text('من لوحة إدارة حضرموت راديوس اختر الإعدادات ← تطبيقات الهاتف والربط بالخادم. احصل على عنوان HTTPS أو انسخ بيانات رمز الربط. اتصل بالشبكة المحلية أو VPN عند الحاجة.'),
      const SizedBox(height: 20), TextField(controller: _origin, textDirection: TextDirection.ltr, enabled: !_busy,
        keyboardType: TextInputType.url, autocorrect: false, decoration: const InputDecoration(labelText: 'عنوان الخادم', prefixIcon: Icon(Icons.dns_outlined))),
      const SizedBox(height: 12), OutlinedButton.icon(onPressed: _busy ? null : _scanQr, icon: const Icon(Icons.qr_code_scanner_rounded), label: const Text('مسح رمز QR بالكاميرا')),
      const SizedBox(height: 8), OutlinedButton.icon(onPressed: _busy ? null : _paste, icon: const Icon(Icons.content_paste), label: const Text('لصق عنوان أو بيانات رمز الربط')),
      if (_message != null) Padding(padding: const EdgeInsets.symmetric(vertical: 12), child: Text(_message!, style: TextStyle(color: Theme.of(context).colorScheme.error))),
      const SizedBox(height: 12), FilledButton(onPressed: _busy ? null : _test, child: _busy ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)) : const Text('اختبار الاتصال')),
      const SizedBox(height: 12), const Text('لا ترسل كلمة المرور قبل التحقق من عنوان الخادم. لا يقبل الربط الجديد HTTP غير المشفر.'),
    ])),
  ));
}
