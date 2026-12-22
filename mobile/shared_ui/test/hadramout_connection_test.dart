import 'dart:convert';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart';
void main() {
  test('each app accepts only its portal and normalizes to the HTTPS server', () {
    const portals = {
      'admin': '/admin/login', 'agent': '/agent', 'collector': '/collector/login',
      'technician': '/technician/login', 'customer': '/customer/login',
    };
    for (final entry in portals.entries) {
      final path = entry.value;
      final role = entry.key;
      String? resolve(String value) => HadramoutEndpoint.parse(value, role: role)?.origin;
      expect(resolve('http://10.0.3.39$path'), 'https://10.0.3.39');
      expect(resolve('http://192.168.1.1:80$path/'), 'https://192.168.1.1');
      expect(resolve('10.0.3.39'), 'https://10.0.3.39');
      expect(resolve('https://isp.example.org:8443$path'), 'https://isp.example.org:8443');
      for (final other in portals.entries) {
        final qr = jsonEncode({'product': 'hadramout-radius', 'apiVersion': 1,
          'origin': 'https://isp.example.org', 'role': other.key});
        final expected = other.key == role ? 'https://isp.example.org' : null;
        expect(resolve(qr), expected);
        expect(resolve('https://isp.example.org${other.value}'), expected);
      }
      for (final bad in ['http://isp.example.org$path', 'http://10.0.3.39:8080$path',
        'http://172.32.0.1$path', 'https://@isp.example.org$path', 'https://isp.example.org/..$path',
        'https://isp.example.org$path?token=x', 'https://isp.example.org$path#',
        'https://isp.example.org$path//', 'https://isp.example.org/api']) {
        expect(resolve(bad), isNull, reason: bad);
      }
    }
  });

  test('local QR requires a private address and the independent origin-bound pin', () {
    const authority = 'MIIBeDCCAR+gAwIBAgIUMVQuhTh9VLM/sZ9KTNBxXzRhGLMwCgYIKoZIzj0EAwIwEjEQMA4GA1UEAwwHRml4dHVyZTAeFw0yNjEyMjEyMDU0NDRaFw0yNzAyMTkyMDU0NDRaMBIxEDAOBgNVBAMMB0ZpeHR1cmUwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAARN0Pf2TMaYirieiKcutu4o2CUhidAq3m9CCLZ7W5F4YgTknIMlVDqyiKtXD35XuANSJars1x9hTcwL6nk5mPlio1MwUTAdBgNVHQ4EFgQUFoholue3XlmfSUvnl4QEZL5c4W4wHwYDVR0jBBgwFoAUFoholue3XlmfSUvnl4QEZL5c4W4wDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNHADBEAiBY+gVDw6gsiA9WMTQzkFUVaqhiucTjtzyP/LXhWak7nQIgLn8hb1opHc/vuPBCIwCYzVpvUdzhNzFmV1j1q+fz8zI=';
    String payload(String origin, [String cert = authority]) => jsonEncode({
      'product': 'hadramout-radius', 'apiVersion': 1, 'origin': origin, 'localCa': cert,
    });
    const address = 'https://10.0.3.39';
    final endpoint = HadramoutEndpoint.parse(payload(address))!;
    expect(endpoint.origin, address);
    expect(HadramoutEndpoint.parse('http://10.0.3.39/agent', role: 'agent', saved: endpoint), same(endpoint));
    expect(HadramoutEndpoint.parse('$address/agent', role: 'admin', saved: endpoint), isNull);
    expect(HadramoutEndpoint.parse('https://10.0.3.40/agent', role: 'agent', saved: endpoint)!.local, isFalse);
    final changed = HadramoutEndpoint.parse(payload(address, base64Encode(List.filled(320, 1))),
        role: 'agent', saved: endpoint)!;
    expect(changed, isNot(same(endpoint)));
    expect(changed.verifies('65d505aa92e0837b'), isFalse);
    expect(endpoint.verifies(''), isFalse);
    expect(endpoint.verifies('65d505aa92e0837b'), isTrue);
    expect(HadramoutEndpoint.parse(endpoint.stored)!.verifies('65d505aa92e0837b'), isTrue);
    expect(HadramoutEndpoint.parse(payload('https://10.0.3.40'))!.verifies('65d505aa92e0837b'), isFalse);
    endpoint.newClient().close(force: true);
    final api = Dio()..options.headers['Authorization'] = 'test-session';
    HadramoutEndpoint.restore(api, endpoint.stored);
    expect(HadramoutEndpoint.savedFor(api)?.stored, endpoint.stored);
    final download = HadramoutEndpoint.downloadClient(api, '$address/app.apk');
    expect(download.options.headers.containsKey('Authorization'), isFalse);
    expect(download.options.followRedirects, isFalse);
    download.close(force: true);
    expect(() => HadramoutEndpoint.downloadClient(api, 'http://10.0.3.39/app.apk'), throwsFormatException);
    final external = HadramoutEndpoint.downloadClient(api, 'https://example.org/app.apk');
    expect(external.options.headers.containsKey('Authorization'), isFalse);
    external.close(force: true);
    HadramoutEndpoint.restore(api, 'https://example.org');
    expect(HadramoutEndpoint.savedFor(api), isNull);
    api.close(force: true);
    for (final bad in ['https://public.example', 'http://10.0.3.39', 'https://10.0.3.39:8443',
        'https://172.32.0.1', 'https://127.0.0.1', 'https://169.254.1.1']) {
      expect(HadramoutEndpoint.parse(payload(bad)), isNull);
    }
    expect(HadramoutEndpoint.parse(payload(address, 'bad')), isNull);
  });
  test('connection accepts an HTTPS origin and compatible pairing only', () {
    expect(parseHadramoutPairing('radius.example.org'), 'https://radius.example.org');
    expect(parseHadramoutPairing('{"product":"hadramout-radius","apiVersion":1,"origin":"https://radius.example.org"}'), 'https://radius.example.org');
    expect(parseHadramoutPairing('{"product":"hadramout-radius","apiVersion":1.0,"origin":"https://radius.example.org"}'), isNull);
    expect(parseHadramoutPairing('https://radius.example.org:8443/'), 'https://radius.example.org:8443');
    for (final input in ['http://radius.example.org', 'https://u:p@radius.example.org', 'https://radius.example.org/api', '{"product":"other","apiVersion":1,"origin":"https://radius.example.org"}']) {
      expect(parseHadramoutPairing(input), isNull);
    }
  });
  test('readiness cannot imply that actual login is verified', () {
    final result = <String,dynamic>{'success':true,'product':'hadramout-radius','apiVersion':1,'role':'agent','databaseReady':true,'loginConfigured':false};
    expect(validateHadramoutConnection(result,'agent').loginConfigured, isFalse);
    expect(() => validateHadramoutConnection({...result,'databaseReady':false},'agent'), throwsA(isA<HadramoutConnectionException>()));
    expect(() => validateHadramoutConnection({...result,'apiVersion':2},'agent'), throwsA(isA<HadramoutConnectionException>()));
    expect(() => validateHadramoutConnection({...result,'apiVersion':1.0},'agent'), throwsA(isA<HadramoutConnectionException>()));
    expect(() => validateHadramoutConnection(result,'customer'), throwsA(isA<HadramoutConnectionException>()));
    for (final role in ['admin', 'agent', 'collector', 'customer', 'technician']) {
      expect(validateHadramoutConnection({...result, 'role': role}, role).loginConfigured, isFalse);
    }
    expect(() => validateHadramoutConnection({...result, 'role': 'unknown'}, 'unknown'), throwsA(isA<HadramoutConnectionException>()));
    expect(() => validateHadramoutConnection('<html>not JSON</html>', 'agent'), throwsA(isA<HadramoutConnectionException>()));
  });
}
