import '../../core/api/api_client.dart';
import '../../models/invoice.dart';

/// The latest twenty invoices are a preview, never the source of the balance.
class SubscriberBilling {
  const SubscriberBilling._(this.invoices, this.total, this.unpaidCount, this.unpaidAmount, this.oldest);

  final List<Invoice> invoices;
  final int total;
  final int unpaidCount;
  final int unpaidAmount;
  final Invoice? oldest;

  factory SubscriberBilling.fromJson(dynamic data, String userId) {
    final invalid = ApiException('تعذّر التحقق من بيانات الفواتير. حدّث الصفحة قبل التحصيل.');
    if (data is! Map || data['success'] == false || data['invoices'] is! List) throw invalid;
    final total = data['total'], count = data['unpaidCount'], amount = data['unpaidAmount'];
    if (total is! int || total < 0 || count is! int || count < 0 || count > total ||
        amount is! int || amount < 0 || amount > 9007199254740991 || (count == 0 && amount != 0)) {
      throw invalid;
    }
    Invoice read(dynamic row) {
      if (row is! Map || row['userId'] != userId || row['amount'] is! int || row['status'] is! String ||
          DateTime.tryParse('${row['dueDate']}') == null) {
        throw invalid;
      }
      final bill = Invoice.fromJson(row.cast<String, dynamic>());
      if (bill.id.trim().isEmpty || bill.invoiceNumber.trim().isEmpty) throw invalid;
      return bill;
    }
    final oldest = data['oldestUnpaid'] == null ? null : read(data['oldestUnpaid']);
    if ((count > 0) != (oldest != null) ||
        (oldest != null && (!const ['PENDING', 'OVERDUE'].contains(oldest.status) || oldest.amount > amount))) {
      throw invalid;
    }
    final recent = (data['invoices'] as List).map(read).toList();
    final invoices = <Invoice>[if (oldest != null) oldest, ...recent.where((bill) => bill.id != oldest?.id)];
    if (invoices.length > total || invoices.map((bill) => bill.id).toSet().length != invoices.length) throw invalid;
    return SubscriberBilling._(invoices, total, count, amount, oldest);
  }

  Map<String, dynamic> confirmation() {
    if (oldest == null || unpaidAmount <= 0) throw ApiException('لا توجد مديونية قابلة للتسوية.');
    return {'expectedCount': unpaidCount, 'expectedAmount': unpaidAmount, 'expectedOldestId': oldest!.id};
  }

  bool acknowledged(dynamic result) =>
      unpaidCount > 0 && result is Map && result['success'] == true && result['markedCount'] == unpaidCount &&
      result['totalAmount'] == unpaidAmount && result['numbers'] is List &&
      (result['numbers'] as List).length == unpaidCount && (result['numbers'] as List).first == oldest?.invoiceNumber;
}
