import 'dart:convert';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart';
void main() {
  test('local QR requires a private address and the independent origin-bound pin', () {
    const authority = 'MIIBeDCCAR+gAwIBAgIUMVQuhTh9VLM/sZ9KTNBxXzRhGLMwCgYIKoZIzj0EAwIwEjEQMA4GA1UEAwwHRml4dHVyZTAeFw0yNjEyMjEyMDU0NDRaFw0yNzAyMTkyMDU0NDRaMBIxEDAOBgNVBAMMB0ZpeHR1cmUwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAARN0Pf2TMaYirieiKcutu4o2CUhidAq3m9CCLZ7W5F4YgTknIMlVDqyiKtXD35XuANSJars1x9hTcwL6nk5mPlio1MwUTAdBgNVHQ4EFgQUFoholue3XlmfSUvnl4QEZL5c4W4wHwYDVR0jBBgwFoAUFoholue3XlmfSUvnl4QEZL5c4W4wDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNHADBEAiBY+gVDw6gsiA9WMTQzkFUVaqhiucTjtzyP/LXhWak7nQIgLn8hb1opHc/vuPBCIwCYzVpvUdzhNzFmV1j1q+fz8zI=';
    String payload(String origin, [String cert = authority]) => jsonEncode({
      'product': 'hadramout-radius', 'apiVersion': 1, 'origin': origin, 'localCa': cert,
    });
    const address = 'https://10.0.3.39';
    final endpoint = HadramoutEndpoint.parse(payload(address))!;
    expect(endpoint.origin, address);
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
