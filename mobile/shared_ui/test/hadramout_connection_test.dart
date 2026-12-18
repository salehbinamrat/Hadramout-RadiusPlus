import 'package:flutter_test/flutter_test.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart';
void main() {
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
