import '../../core/formatters.dart';

/// The API preserves known snapshot fields independently. A documented zero
/// has a different meaning from a period with no recorded prices or fees.
class AgentPeriodSummary {
  const AgentPeriodSummary(this.data);

  final Map<String, dynamic>? data;

  int get count => numOf(data, 'count').toInt();
  int get incompleteCount => numOf(data, 'unestablishedCount').toInt();
  String get sales => _amount('income', 'missingSalePrices');
  String get commission => _amount('total', 'missingFees');

  String _amount(String field, String missing) {
    final value = num.tryParse('${data?[field]}');
    if (value == null || !value.isFinite) return 'غير متاح';
    if (count > 0 && numOf(data, missing) == count) return 'غير موثّق';
    return formatCurrency(value);
  }

  String get notice {
    final prices = numOf(data, 'missingSalePrices').toInt();
    final fees = numOf(data, 'missingFees').toInt();
    final costs = numOf(data, 'missingCosts').toInt();
    final gaps = [
      if (prices > 0) 'أسعار بيع ($prices)',
      if (fees > 0) 'عمولات ($fees)',
      if (costs > 0) 'تكاليف المبيعات ($costs)',
    ];
    if (gaps.isNotEmpty) return 'المبالغ تشمل القيم الموثّقة فقط. البيانات الناقصة تشمل ${gaps.join('، ')}';
    return incompleteCount > 0 ? 'بيانات التسعير غير مكتملة في $incompleteCount من الكروت.' : '';
  }

  List<String> get details {
    final rows = data?['incompleteVouchers'];
    if (rows is! List) return const [];
    return rows.whereType<Map>().map((row) {
      final missing = [
        if (row['sellingPrice'] == null) 'سعر البيع',
        if (row['resellerFee'] == null) 'العمولة',
        if (row['missingCost'] == true) 'التكلفة',
      ];
      return '${row['code']} · ينقص الكرت ${missing.join('، ')}';
    }).toList();
  }
}
