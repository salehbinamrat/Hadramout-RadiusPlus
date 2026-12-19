import 'package:flutter/material.dart';

import '../../core/api/api_client.dart';
import '../../core/crud/lookups.dart';
import '../../core/files.dart';
import '../../core/formatters.dart';
import '../../core/forms/field_spec.dart';
import '../../core/forms/form_screen.dart';
import '../../core/widgets/dialogs.dart';

final _api = ApiClient.instance;

String _ym(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}';

/// Invoice actions from the web Tagihan page beyond mark-paid/remind.
class InvoiceTools {
  static Future<bool> generate(BuildContext context) {
    final now = DateTime.now();
    final months = [for (var i = -1; i <= 2; i++) DateTime(now.year, now.month + i)];
    return openForm(
      context,
      title: 'Generate الفاتورة',
      submitLabel: 'Generate',
      fields: [
        FieldSpec(
          'targetMonth',
          'شهر الفاتورة',
          type: FieldType.select,
          required: true,
          initial: _ym(now),
          options: [for (final m in months) (_ym(m), formatDate(m).split(' ').skip(1).join(' '))],
        ),
        const FieldSpec(
          'scope',
          'لمن',
          type: FieldType.select,
          required: true,
          initial: 'all',
          options: [('all', 'جميع المشتركين النشطين'), ('single', 'مشترك واحد')],
        ),
        FieldSpec(
          'userId',
          'المشترك',
          type: FieldType.select,
          loadOptions: Lookups.pppoeUsers,
          visibleIf: (v) => v['scope'] == 'single',
          validator: (val, v) => v['scope'] == 'single' && val == null ? 'اختر المشترك' : null,
        ),
        const FieldSpec('skipExisting', 'تجاوز من لديه فاتورة لهذا الشهر', type: FieldType.toggle, initial: true),
        const FieldSpec('sendWa', 'إرسال عبر واتساب إلى المشترك', type: FieldType.toggle),
      ],
      onSubmit: (v) async {
        final res = await _api.postLong('/api/invoices/generate', data: v);
        final m = res is Map ? res.cast<String, dynamic>() : <String, dynamic>{};
        if (context.mounted) showToast(context, str(m, 'message') ?? 'تم إنشاء ${m['generated'] ?? 0}، وتم تجاوز ${m['skipped'] ?? 0}.');
      },
    );
  }

  static Future<bool> createManual(BuildContext context) => openForm(
    context,
    title: 'فاتورة يدوية',
    submitLabel: 'إنشاء فاتورة',
    fields: [
      FieldSpec('userId', 'المشترك', type: FieldType.select, required: true, loadOptions: Lookups.pppoeUsers),
      const FieldSpec('amount', 'المبلغ (ر.ي)', type: FieldType.integer, required: true, min: 1),
      const FieldSpec('dueDate', 'تاريخ الاستحقاق', type: FieldType.date, helper: 'اتركه فارغًا للاعتماد بعد 7 أيام.'),
      const FieldSpec('notes', 'البيان'),
    ],
    success: 'تم إنشاء الفاتورة.',
    onSubmit: (v) => _api.post('/api/invoices', data: v),
  );

  static Future<bool> importCsv(BuildContext context) async {
    final ok = await confirmAction(
      context,
      title: 'استيراد الفواتير من CSV',
      message: 'يجب أن يحتوي ملف CSV على عمودي username و amount؛ أما dueDate و notes فاختيارية.',
      confirmLabel: 'اختر file',
    );
    if (!ok || !context.mounted) return false;
    final res = await pickAndUpload(context, '/api/admin/invoices/import', extensions: ['csv']);
    if (res == null || !context.mounted) return false;
    final m = res is Map ? res.cast<String, dynamic>() : <String, dynamic>{};
    showToast(context, 'تم استيراد ${m['imported'] ?? 0} من ${m['total'] ?? 0}، وفشل ${m['failed'] ?? 0}.');
    return true;
  }

  static Future<void> export(BuildContext context) async {
    Map<String, dynamic>? values;
    final ok = await openForm(
      context,
      title: 'تصدير الفواتير',
      submitLabel: 'تصدير',
      fields: const [
        FieldSpec(
          'status',
          'الحالة',
          type: FieldType.select,
          required: true,
          initial: 'all',
          options: [('all', 'الكل'), ('PENDING', 'غير مسدد'), ('PAID', 'مدفوع'), ('OVERDUE', 'متأخر')],
        ),
        FieldSpec('startDate', 'من تاريخ', type: FieldType.date),
        FieldSpec('endDate', 'إلى تاريخ', type: FieldType.date),
      ],
      onSubmit: (v) async => values = v,
    );
    if (!ok || values == null || !context.mounted) return;
    final stamp = DateTime.now().toIso8601String().substring(0, 10);
    await downloadAndShare(
      context,
      '/api/invoices/export',
      'الفواتير-$stamp.xlsx',
      query: {
        'format': 'excel',
        'status': values!['status'],
        if (values!['startDate'] != null && values!['endDate'] != null) ...{'startDate': values!['startDate'], 'endDate': values!['endDate']},
      },
    );
  }

  static Future<bool> broadcast(BuildContext context, List<String> invoiceIds) => openForm(
    context,
    title: 'إرسال الفواتير (${invoiceIds.length})',
    submitLabel: 'إرسال',
    fields: const [
      FieldSpec(
        'channel',
        'إرسال عبر',
        type: FieldType.select,
        required: true,
        initial: 'both',
        options: [('whatsapp', 'WhatsApp'), ('email', 'Email'), ('both', 'WhatsApp & email')],
      ),
    ],
    onSubmit: (v) async {
      final res = await _api.postLong('/api/whatsapp/broadcast-invoice', data: {'invoiceIds': invoiceIds, ...v});
      final m = res is Map ? res.cast<String, dynamic>() : <String, dynamic>{};
      if (context.mounted) showToast(context, 'تم إرسال ${m['successCount'] ?? 0}، وفشل ${m['failCount'] ?? 0}.');
    },
  );

  static Future<bool> delete(BuildContext context, List<String> ids, {String? label}) async {
    final ok = await confirmAction(
      context,
      title: ids.length == 1 ? 'حذف الفاتورة?' : 'حذف ${ids.length} الفاتورة?',
      message: '${label ?? 'الفاتورة المحددة'} ستُحذف نهائيًا. تتوقف العملية إذا كانت أي فاتورة مسددة أو مرتبطة بحركة مالية.',
      confirmLabel: 'حذف',
      destructive: true,
    );
    if (!ok || !context.mounted) return false;
    return runAction(
      context,
      () => ids.length == 1 ? _api.delete('/api/invoices', query: {'id': ids.first}) : _api.delete('/api/invoices', query: {'ids': ids.join(',')}),
      success: 'تم حذف الفاتورة.',
    );
  }
}
