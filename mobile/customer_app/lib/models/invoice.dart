class Invoice {
  const Invoice({
    required this.id,
    required this.invoiceNumber,
    required this.amount,
    required this.status,
    required this.dueDate,
    this.paidAt,
    this.paymentLink,
    required this.createdAt,
    required this.invoiceType,
    this.profileName,
    this.paymentSource,
    this.manualPaymentStatus,
    this.manualPaymentBank,
    this.onlineAllowed = true,
    this.proofAllowed = true,
  });

  final String id;
  final String invoiceNumber;
  final double amount;
  final String status;
  final DateTime dueDate;
  final DateTime? paidAt;
  final String? paymentLink;
  final DateTime createdAt;
  final String invoiceType;
  final String? profileName;
  final String? paymentSource;
  final String? manualPaymentStatus;
  final String? manualPaymentBank;
  final bool onlineAllowed;
  final bool proofAllowed;

  bool get isPaid => status.toUpperCase() == 'PAID';
  bool get isOverdue => status.toUpperCase() == 'OVERDUE';
  bool get isCancelled => status.toUpperCase() == 'CANCELLED';
  bool get isOpen => amount > 0 && (status.toUpperCase() == 'PENDING' || isOverdue);
  bool get canSubmitProof => isOpen && !isPendingReview && proofAllowed;
  bool get canPayOnline => isOpen && !isPendingReview && onlineAllowed;
  bool get isPayable => canSubmitProof || canPayOnline;

  /// True while a manual (transfer/collector) payment proof is awaiting admin review.
  bool get isPendingReview => manualPaymentStatus?.toUpperCase() == 'PENDING';

  factory Invoice.fromJson(Map<String, dynamic> json) => Invoice(
        id: json['id']?.toString() ?? '',
        invoiceNumber: json['invoiceNumber']?.toString() ?? '-',
        amount: (json['amount'] as num?)?.toDouble() ?? 0,
        status: json['status']?.toString() ?? '',
        dueDate: DateTime.tryParse(json['dueDate']?.toString() ?? '') ?? DateTime.now(),
        paidAt: json['paidAt'] != null ? DateTime.tryParse(json['paidAt'].toString()) : null,
        paymentLink: json['paymentLink']?.toString(),
        createdAt: DateTime.tryParse(json['createdAt']?.toString() ?? '') ?? DateTime.now(),
        invoiceType: json['invoiceType']?.toString() ?? 'MONTHLY',
        profileName: json['profileName']?.toString(),
        paymentSource: json['paymentSource']?.toString(),
        manualPaymentStatus: json['manualPaymentStatus']?.toString(),
        manualPaymentBank: json['manualPaymentBank']?.toString(),
        onlineAllowed: json['canPayOnline'] != false,
        proofAllowed: json['canSubmitProof'] != false,
      );
}

class InvoicePage {
  const InvoicePage({required this.invoices, required this.page, required this.totalPages, this.oldestOpenInvoice, this.hasOldestField = false});
  final List<Invoice> invoices;
  final int page;
  final int totalPages;
  final Invoice? oldestOpenInvoice;
  final bool hasOldestField;

  factory InvoicePage.fromJson(Map<String, dynamic> json) {
    final list = (json['invoices'] as List? ?? [])
        .map((e) => Invoice.fromJson(e as Map<String, dynamic>))
        .toList();
    final pagination = json['pagination'] as Map<String, dynamic>? ?? const {};
    final oldest = json['oldestOpenInvoice'];
    return InvoicePage(
      invoices: list,
      hasOldestField: json.containsKey('oldestOpenInvoice'),
      oldestOpenInvoice: oldest is Map<String, dynamic> ? Invoice.fromJson(oldest) : null,
      page: (pagination['page'] as num?)?.toInt() ?? 1,
      totalPages: (pagination['totalPages'] as num?)?.toInt() ?? 1,
    );
  }
}
