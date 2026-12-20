import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show SessionNotifications;
import 'package:flutter/foundation.dart';
import '../../core/api/api_client.dart';

class RenewalQuote {
  RenewalQuote.fromJson(Map<String, dynamic> json)
      : profileId = json['profileId'] as String,
        name = json['name'] as String,
        version = json['quoteVersion'] as String,
        validityLabel = json['validityLabel'] as String,
        expiry = DateTime.parse(json['expiredAt'] as String),
        newExpiry = DateTime.parse(json['newExpiredDate'] as String),
        price = json['price'] as num,
        discount = json['discount'] as num,
        taxAmount = json['taxAmount'] as num,
        amount = json['amount'] as num {
    if (profileId.isEmpty || version.isEmpty || validityLabel.isEmpty ||
        amount <= 0 || price - discount + taxAmount != amount) {
      throw const FormatException('Invalid renewal quote');
    }
  }

  final String profileId, name, version, validityLabel;
  final DateTime expiry, newExpiry;
  final num price, discount, taxAmount, amount;
}

class RenewalProvider extends ChangeNotifier with SessionNotifications {
  bool loading = false;
  bool submitting = false;
  RenewalQuote? quote;
  bool get canRenew => quote != null && !loading && !submitting;
  String? blockedReason;
  Map<String, dynamic>? blockingInvoice;
  String? error;

  Future<void> checkStatus() async {
    if (loading) return;
    loading = true;
    quote = null;
    error = null;
    blockedReason = null;
    blockingInvoice = null;
    notifyListeners();
    try {
      final res = await ApiClient.instance.get('/api/customer/renewal');
      if (res['success'] != true) throw ApiException('تعذر التحقق من أهلية التجديد.');
      if (res['canRenew'] == true) {
        quote = RenewalQuote.fromJson(res['quote'] as Map<String, dynamic>);
      } else {
        blockedReason = res['reason']?.toString();
        blockingInvoice = res['invoice'] as Map<String, dynamic>?;
      }
    } on ApiException catch (e) {
      error = e.message;
    } catch (_) {
      error = 'تعذر قراءة عرض التجديد. أعد المحاولة.';
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  Future<Map<String, dynamic>> renew() async {
    final accepted = quote;
    if (!canRenew || accepted == null) throw ApiException('يرجى تحديث عرض التجديد.');
    submitting = true;
    notifyListeners();
    try {
      final res = await ApiClient.instance.post('/api/customer/renewal', data: {
        'profileId': accepted.profileId,
        'quoteVersion': accepted.version,
      });
      final invoice = res['invoice'];
      if (res['success'] != true || invoice is! Map<String, dynamic> ||
          (invoice['id'] as String?)?.isNotEmpty != true || invoice['amount'] != accepted.amount) {
        throw ApiException('راجع بيانات الفاتورة قبل الدفع.');
      }
      quote = null;
      return invoice;
    } catch (_) {
      // Also covers a lost response after the invoice was committed.
      await checkStatus();
      rethrow;
    } finally {
      submitting = false;
      notifyListeners();
    }
  }
}
