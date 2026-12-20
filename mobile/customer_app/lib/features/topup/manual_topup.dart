/// Never turn a decimal amount or a signed value into a larger positive
/// integer by stripping all non-digits from a payment field.
int? manualTopupAmount(String input) {
  const digits = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹';
  final value = input.trim().replaceAllMapped(
        RegExp(r'[٠-٩۰-۹]'),
        (match) => (digits.indexOf(match[0]!) % 10).toString(),
      );
  if (!RegExp(r'^(?:[0-9]+|[0-9]{1,3}(?:[,٬][0-9]{3})+)$').hasMatch(value)) return null;
  final amount = int.tryParse(value.replaceAll(RegExp('[,٬]'), ''));
  return amount != null && amount >= 10000 && amount <= 2147483647 ? amount : null;
}

bool cashTopupMethod(String input) => const {'CASH', 'نقدي', 'نقدًا', 'نقدا'}.contains(input.trim().toUpperCase());
