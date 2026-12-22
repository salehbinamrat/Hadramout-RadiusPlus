import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart' show sha256;
import 'package:dio/dio.dart' show Dio, DioException, InterceptorsWrapper;
import 'package:dio/io.dart' show IOHttpClientAdapter;
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart' show kReleaseMode;
import 'package:flutter/services.dart';
import 'hadramout_auth.dart';
import 'hadramout_qr_scanner.dart';

/// HTTPS is mandatory in release. A loopback-only exception permits isolated CI/debug fixtures.
bool hadramoutTransportAllowed(Uri uri) => uri.scheme == 'https' || (!kReleaseMode && uri.scheme == 'http' && const {'127.0.0.1', '::1', 'localhost', '10.0.2.2'}.contains(uri.host));

const hadramoutMobileApiVersion = 1;
const hadramoutMobileProduct = 'hadramout-radius';
const _portalPaths = {
  'admin': '/admin/login',
  'technician': '/technician/login',
  'collector': '/collector/login',
  'agent': '/agent',
  'customer': '/customer/login',
};

bool _privateV4(String host) {
  final address = InternetAddress.tryParse(host);
  if (address == null || address.type != InternetAddressType.IPv4 ||
      host != address.address) {
    return false;
  }
  final ip = address.rawAddress;
  return ip[0] == 10 || (ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31) ||
      (ip[0] == 192 && ip[1] == 168);
}

// Check the raw path before Uri can normalize dot segments. A LAN web link
// supplies the host only. All credential and discovery traffic uses TLS.
String? _pairingOrigin(String text, String? role) {
  final match = RegExp(
    r'^(?:(https?)://)?([^/?#@\\\s%\x00-\x1F\x7F]+)(/[^?#\\\s%]*)?$',
    caseSensitive: false,
  ).firstMatch(text);
  if (match == null || match[2]!.endsWith(':')) return null;
  final path = (match[3] ?? '').replaceFirst(RegExp(r'/$'), '');
  if (path.isNotEmpty && path != _portalPaths[role]) return null;
  var host = match[2]!;
  if (match[1]?.toLowerCase() == 'http') {
    host = host.replaceFirst(RegExp(r':80$'), '');
    if (path.isEmpty || !_privateV4(host)) return null;
  }
  return normalizeHadramoutServer('https://$host');
}

/// Local trust is scoped to one operator origin. The app never installs a device CA.
class HadramoutEndpoint {
  const HadramoutEndpoint._(this.origin, this._localCa);
  final String origin;
  final String? _localCa;
  bool get local => _localCa != null;

  static HadramoutEndpoint? parse(String raw, {String? role, HadramoutEndpoint? saved}) {
    if (role != null && !_portalPaths.containsKey(role)) return null;
    var text = raw.trim();
    if (text.length > 2048) return null;
    String? ca;
    final encoded = text.startsWith('{');
    if (encoded) {
      try {
        final data = jsonDecode(text);
        if (data is! Map || data['product'] != hadramoutMobileProduct ||
            data['apiVersion'] is! int || data['apiVersion'] != hadramoutMobileApiVersion ||
            (data.containsKey('role') && (role == null || data['role'] != role)) ||
            data['origin'] is! String) {
          return null;
        }
        text = data['origin'] as String;
        if (data.containsKey('localCa')) {
          final value = data['localCa'];
          if (value is! String || value.length < 256 || value.length > 1400 ||
              base64Encode(base64Decode(value)) != value) {
            return null;
          }
          ca = value;
        }
      } catch (_) { return null; }
    }
    final origin = _pairingOrigin(text, encoded ? null : role);
    if (origin == null || Uri.parse(origin).scheme != 'https') return null;
    if (ca != null) {
      final host = Uri.parse(origin).host;
      if (origin != 'https://$host' || !_privateV4(host)) return null;
    }
    // An address alone must not discard previously verified local trust.
    if (saved != null && saved.origin == origin && (ca == null || ca == saved._localCa)) {
      return saved;
    }
    return HadramoutEndpoint._(origin, ca);
  }

  String get stored => local ? jsonEncode({
    'product': hadramoutMobileProduct, 'apiVersion': hadramoutMobileApiVersion,
    'origin': origin, 'localCa': _localCa,
  }) : origin;

  bool verifies(String code) {
    if (!local) return true;
    final digest = sha256.convert(utf8.encode('$origin\n$_localCa')).toString();
    return code.trim().toLowerCase() == digest.substring(0, 16);
  }

  HttpClient newClient() {
    final cert = _localCa;
    if (cert == null) return HttpClient();
    final context = SecurityContext(withTrustedRoots: false);
    final wrapped = RegExp('.{1,64}').allMatches(cert).map((m) => m[0]).join('\n');
    context.setTrustedCertificatesBytes(Platform.isIOS ? base64Decode(cert) :
        utf8.encode('-----BEGIN CERTIFICATE-----\n$wrapped\n-----END CERTIFICATE-----\n'));
    return HttpClient(context: context);
  }

  // Also support existing plain URL storage and the loopback-only debug fixtures.
  static final _localConnections = Expando<HadramoutEndpoint>();
  static HadramoutEndpoint? savedFor(Dio dio) => _localConnections[dio];

  // A separate client avoids forwarding the API session to a release host.
  static Dio downloadClient(Dio api, String target) {
    final uri = Uri.parse(target);
    if (uri.host.isEmpty || uri.userInfo.isNotEmpty || !hadramoutTransportAllowed(uri)) {
      throw const FormatException('عنوان تنزيل غير آمن');
    }
    final paired = savedFor(api);
    final client = Dio();
    if (paired != null && uri.origin == paired.origin) {
      client.options.followRedirects = false;
      client.httpClientAdapter = IOHttpClientAdapter(createHttpClient: paired.newClient);
      client.interceptors.add(InterceptorsWrapper(onRequest: (options, handler) {
        if (options.uri.origin != paired.origin) {
          handler.reject(DioException(requestOptions: options));
          return;
        }
        handler.next(options);
      }));
    }
    return client;
  }

  static void restore(Dio dio, String saved) {
    final endpoint = saved.startsWith('{') ? parse(saved) : HadramoutEndpoint._(saved, null);
    if (endpoint == null) throw const FormatException('بيانات الخادم المحلي غير صالحة');
    if (endpoint.local || _localConnections[dio] != null) {
      dio.httpClientAdapter.close(force: true);
      dio.httpClientAdapter = IOHttpClientAdapter(createHttpClient: endpoint.newClient);
      _localConnections[dio] = endpoint.local ? endpoint : null;
    }
    dio.options.baseUrl = endpoint.origin;
  }
}

String? parseHadramoutPairing(String raw) => HadramoutEndpoint.parse(raw)?.origin;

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
  if (!_portalPaths.containsKey(role) || data is! Map || data['success'] != true || data['product'] != hadramoutMobileProduct ||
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
  if (!_portalPaths.containsKey(role)) {
    throw const HadramoutConnectionException('نوع التطبيق غير متوافق مع خدمة الربط.');
  }
  final endpoint = HadramoutEndpoint.parse(origin, role: role);
  if (endpoint == null) throw const HadramoutConnectionException('أدخل عنوان HTTPS موثوقًا.');
  final normalized = endpoint.origin;
  final client = endpoint.newClient()..connectionTimeout = const Duration(seconds: 10);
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
    throw const HadramoutConnectionException('تعذر التحقق من شهادة الخادم. استخدم نطاقًا موثوقًا أو امسح رمز الربط المحلي المجهز للشبكة.');
  } on HadramoutConnectionException { rethrow; }
  catch (_) { throw const HadramoutConnectionException('تعذر الاتصال بالخادم. تحقق من الشبكة المحلية أو VPN والعنوان والشهادة.'); }
  finally { client.close(force: true); }
}

/// The five apps use the same tested connection wizard; no credentials are sent.
class HadramoutServerSetup extends StatefulWidget {
  const HadramoutServerSetup({super.key, required this.role, required this.currentOrigin, this.pairedEndpoint, required this.onSave});
  final String role;
  final String currentOrigin;
  final HadramoutEndpoint? pairedEndpoint;
  final Future<void> Function(String) onSave;
  @override
  State<HadramoutServerSetup> createState() => _HadramoutServerSetupState();
}
class _HadramoutServerSetupState extends State<HadramoutServerSetup> {
  late final TextEditingController _origin;
  final _code = TextEditingController();
  HadramoutEndpoint? _pending;
  HadramoutEndpoint? _resolve(String raw) => HadramoutEndpoint.parse(
    raw, role: widget.role, saved: widget.pairedEndpoint,
  );
  void _select(HadramoutEndpoint endpoint) {
    setState(() {
      _pending = endpoint;
      _origin.text = endpoint.origin;
      _code.clear();
    });
  }
  bool _busy = false;
  String? _message;
  @override
  void initState() { super.initState(); _origin = TextEditingController(text: hadramoutServerConfigured(widget.currentOrigin) ? widget.currentOrigin : ''); }
  @override
  void dispose() { _origin.dispose(); _code.dispose(); super.dispose(); }
  Future<void> _paste() async {
    if (!mounted || _busy) return;
    setState(() { _busy = true; _message = null; });
    try {
      final clip = await Clipboard.getData('text/plain');
      if (!mounted) return;
      final origin = _resolve(clip?.text ?? '');
      if (origin == null) {
        setState(() => _message = 'الرابط أو الرمز غير صالح لهذا التطبيق. انسخ رابط بوابتك من لوحة الإدارة.');
        return;
      }
      _select(origin);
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
      final scanned = await scanHadramoutPairingQr(context, role: widget.role);
      if (!mounted || scanned == null) return;
      final endpoint = _resolve(scanned);
      if (endpoint != null) _select(endpoint);
    } catch (_) {
      if (mounted) setState(() => _message = 'تعذر مسح رمز QR. تحقق من إذن الكاميرا أو الصق العنوان يدويًا.');
    }
  }
  Future<void> _test() async {
    if (!mounted || _busy) return;
    final stored = widget.pairedEndpoint;
    final endpoint = _pending ?? _resolve(_origin.text);
    if (endpoint == null) { setState(() => _message = 'أدخل رابط بوابة هذا التطبيق أو عنوان HTTPS للنظام دون بيانات دخول.'); return; }
    if (!identical(endpoint, stored) && !endpoint.verifies(_code.text)) {
      if (_pending == null) _select(endpoint);
      setState(() => _message = 'أدخل بصمة الربط المكوّنة من 16 خانة من شاشة الخادم أو من مسؤول الشبكة عبر قناة موثوقة.');
      return;
    }
    setState(() { _busy = true; _message = null; });
    try {
      final info = await probeHadramoutConnection(endpoint.stored, widget.role);
      if (!mounted) return;
      if (!info.loginConfigured) {
        setState(() => _message = 'تم التحقق من الخادم، لكن خدمة تسجيل الدخول غير مهيأة. تواصل مع المسؤول لتفعيل التحقق.');
        return;
      }
      final confirmed = await showDialog<bool>(context: context, builder: (context) => AlertDialog(
        title: const Text('تأكيد الخادم'), scrollable: true, content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(info.company), Text('إصدار النظام: ${info.version}'), SelectableText(endpoint.origin, textDirection: TextDirection.ltr),
          const Text('تم التحقق من هوية الخدمة وتوافقها. تسجيل الدخول الفعلي لم يُختبر بعد. تحقق من العنوان مع مسؤول الشبكة.'),
        ]), actions: [TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('إلغاء')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('حفظ ومتابعة'))],
      ));
      if (!mounted || confirmed != true) return;
      await widget.onSave(endpoint.stored);
      if (mounted) Navigator.pop(context, true);
    } on HadramoutConnectionException catch (e) { if (mounted) setState(() => _message = e.message); }
    catch (_) { if (mounted) setState(() => _message = 'تعذر حفظ إعدادات الخادم. حاول مرة أخرى.'); }
    finally { if (mounted) setState(() => _busy = false); }
  }
  @override
  Widget build(BuildContext context) => HadramoutAuthSurface(child: Scaffold(
    appBar: AppBar(title: const Text('ربط التطبيق بالخادم')),
    body: SafeArea(child: ListView(padding: const EdgeInsets.all(20), children: [
      const Text('من إدارة المستخدمين اختر «ربط التطبيق» بجانب بوابتك. امسح الرمز أو الصق بياناته. يمكنك أيضًا إدخال رابط بوابتك أو عنوان النظام البعيد. اتصل بالشبكة المحلية أو VPN عند الحاجة.'),
      const SizedBox(height: 20), TextField(controller: _origin, textDirection: TextDirection.ltr, enabled: !_busy,
        onChanged: (_) => setState(() { _pending = null; _code.clear(); _message = null; }),
        keyboardType: TextInputType.url, autocorrect: false, decoration: const InputDecoration(labelText: 'عنوان الخادم', prefixIcon: Icon(Icons.dns_outlined))),
      const SizedBox(height: 12), OutlinedButton.icon(onPressed: _busy ? null : _scanQr, icon: const Icon(Icons.qr_code_scanner_rounded), label: const Text('مسح رمز QR بالكاميرا')),
      const SizedBox(height: 8), OutlinedButton.icon(onPressed: _busy ? null : _paste, icon: const Icon(Icons.content_paste), label: const Text('لصق عنوان أو بيانات رمز الربط')),
      if (_pending?.local == true && !identical(_pending, widget.pairedEndpoint)) ...[
        const SizedBox(height: 14),
        const Text('تحقق من عنوان الشبكة وأدخل البصمة من شاشة جهاز الخادم مباشرة أو من مسؤول الشبكة عبر قناة موثوقة.'),
        TextField(controller: _code, enabled: !_busy, textDirection: TextDirection.ltr,
          maxLength: 16, autocorrect: false, enableSuggestions: false,
          decoration: const InputDecoration(labelText: 'بصمة الربط المحلي')),
      ],
      if (_message != null) Padding(padding: const EdgeInsets.symmetric(vertical: 12), child: Text(_message!, style: TextStyle(color: Theme.of(context).colorScheme.error))),
      const SizedBox(height: 12), FilledButton(onPressed: _busy ? null : _test, child: _busy ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)) : const Text('اختبار الاتصال')),
      const SizedBox(height: 12), const Text('لا ترسل كلمة المرور قبل التحقق من عنوان الخادم. لا يقبل الربط الجديد HTTP غير المشفر.'),
    ])),
  ));
}
