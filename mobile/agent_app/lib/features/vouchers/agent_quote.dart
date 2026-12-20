/// The API returns the same reviewed quote for web and mobile. A malformed,
/// partial or late response cannot enable the debit button.
class AgentVoucherQuote {
  AgentVoucherQuote._(this.data);

  final Map<String, dynamic> data;

  static AgentVoucherQuote? read(
    dynamic response, {
    required String agentId,
    required String profileId,
    required int quantity,
  }) {
    if (response is! Map || response['quote'] is! Map) return null;
    final q = response['quote'] as Map;
    if (q['agentId'] != agentId || q['profileId'] != profileId || q['quantity'] != quantity) return null;
    for (final field in ['id', 'routerId', 'profileName', 'version']) {
      if (q[field] is! String || (q[field] as String).isEmpty) return null;
    }
    for (final field in [
      'sellingPrice', 'costPrice', 'margin', 'resellerFee', 'totalCost',
      'balance', 'minBalance', 'remaining', 'deficit',
    ]) {
      if (q[field] is! int) return null;
    }
    if (q['eligible'] is! bool) return null;
    if (![null, 'ASSIGNMENT', 'SALE', 'ACTIVATION'].contains(q['accrualPoint'])) return null;
    final credit = q['credit'];
    if (credit != null && (credit is! Map || credit['used'] is! int || credit['limit'] is! int ||
        credit['after'] is! int || (credit['reserved'] != null &&
        (credit['reserved'] is! int || credit['reserved'] < 0)) ||
        credit['used'] + (credit['reserved'] ?? 0) + q['totalCost'] != credit['after'] ||
        q['remaining'] != q['balance'] || (q['eligible'] == true && credit['after'] > credit['limit']))) return null;
    final allocation = q['allocation'];
    if (allocation != null && (allocation is! Map || allocation['own'] is! int ||
        allocation['parent'] is! int || allocation['principal'] is! int ||
        allocation['own'] + allocation['parent'] + allocation['principal'] != q['resellerFee'])) return null;
    return AgentVoucherQuote._(Map<String, dynamic>.unmodifiable(q));
  }

  bool get held => data['accrualPoint'] == 'SALE' || data['accrualPoint'] == 'ACTIVATION';
  bool get deferred => data['credit'] != null;
  int get own => data['allocation']?['own'] ?? amount('resellerFee');
  bool get eligible => data['eligible'] == true;
  int amount(String field) => data[field] as int;
}

AgentVoucherQuote? pendingQuote(dynamic request, String agentId) {
  if (request is! Map<String, dynamic> || request['agentId'] != agentId ||
      request['profileId'] is! String || request['quantity'] is! int ||
      request['prefix'] is! String || request['codeLength'] is! int ||
      request['codeType'] is! String || request['voucherType'] is! String ||
      request.length != 8) return null;
  final quote = AgentVoucherQuote.read(request, agentId: agentId,
      profileId: request['profileId'], quantity: request['quantity']);
  return quote != null && quote.eligible ? quote : null;
}
