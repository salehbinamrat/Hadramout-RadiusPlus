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
    return AgentVoucherQuote._(Map<String, dynamic>.unmodifiable(q));
  }

  bool get eligible => data['eligible'] == true;
  int amount(String field) => data[field] as int;
}
