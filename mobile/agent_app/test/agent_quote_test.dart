import 'dart:convert';

import 'package:agent_app/features/vouchers/agent_quote.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const offer = <String, dynamic>{
    'id': '9a1c767d-b970-4eb0-82bf-14be3b275db9',
    'agentId': 'agent', 'routerId': 'router', 'profileId': 'plan', 'profileName': 'يومي',
    'version': '2026-12-19T00:00:00.000Z', 'quantity': 10,
    'sellingPrice': 200, 'costPrice': 150, 'margin': 50, 'resellerFee': 50,
    'totalCost': 1500, 'balance': 1700, 'minBalance': 0, 'remaining': 200, 'deficit': 0, 'eligible': true,
  };
  AgentVoucherQuote? read(Map<String, dynamic> q) => AgentVoucherQuote.read(
    {'quote': q}, agentId: 'agent', profileId: 'plan', quantity: 10,
  );
  test('uses the reviewed cost and preserves the exact quote for submission', () {
    final quote = read(offer)!;
    expect(quote.amount('totalCost'), 1500);
    expect(quote.amount('remaining'), 200);
    expect(quote.eligible, isTrue);
    expect(quote.data, equals(offer));
  });
  test('separates reserved credit from debt when validating available credit', () {
    final quote = {...offer,'accrualPoint':'SALE','remaining':1700,
      'credit':{'limit':1900,'used':300,'reserved':100,'after':1900}};
    expect(read(quote)?.held,isTrue);
    expect(read({...quote,'accrualPoint':'INVALID'}),isNull);
    expect(read({...quote,'credit':{'limit':1900,'used':300,'reserved':200,'after':1900}}),isNull);
  });
  test('honors the floor and rejects stale or partial responses', () {
    final blocked = read({...offer, 'minBalance': 300, 'deficit': 100, 'eligible': false})!;
    expect(blocked.eligible, isFalse);
    expect(blocked.amount('deficit'), 100);
    expect(read({...offer, 'quantity': 9}), isNull);
    expect(read({...offer, 'agentId': 'other'}), isNull);
    expect(read({...offer, 'profileId': 'changed'}), isNull);
    expect(read({...offer}..remove('costPrice')), isNull);
  });
  test('restores only a matching complete pending request after serialization', () {
    final request = <String, dynamic>{
      'agentId': 'agent', 'profileId': 'plan', 'quantity': 10, 'quote': offer,
      'prefix': '', 'voucherType': 'different', 'codeType': 'numeric', 'codeLength': 6,
    };
    final restored = jsonDecode(jsonEncode(request));
    expect(pendingQuote(restored, 'agent')!.data, equals(offer));
    expect(pendingQuote(restored, 'other'), isNull);
    expect(pendingQuote({...request, 'quantity': 1}, 'agent'), isNull);
    expect(pendingQuote({...request, 'password': 'unexpected'}, 'agent'), isNull);
    expect(pendingQuote({...request}..remove('prefix'), 'agent'), isNull);
  });
  test('deferred quotes leave prepaid funds untouched and split only the agreed fee', () {
    final deferred = {...offer, 'remaining':1700, 'credit':{'limit':2000,'used':500,'after':2000},
      'allocation':{'own':30,'parent':15,'principal':5}};
    expect(read(deferred)!.deferred, isTrue);
    expect(read(deferred)!.own, 30);
    expect(read({...deferred, 'remaining':200}), isNull);
    expect(read({...deferred, 'resellerFee':40}), isNull);
    expect(read({...deferred, 'credit':{'limit':1900,'used':500,'after':2000}}), isNull);
  });
}
