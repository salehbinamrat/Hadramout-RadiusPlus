import 'package:flutter/material.dart';

import '../../core/api/api_client.dart';
import '../../core/crud/crud_list_screen.dart';
import '../../core/crud/lookups.dart';
import '../../core/crud/paging.dart';
import '../../core/formatters.dart';
import '../../core/forms/field_spec.dart';
import '../../core/forms/form_screen.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';

final _api = ApiClient.instance;

const ticketPriorities = [('LOW', 'منخفضة'), ('MEDIUM', 'متوسطة'), ('HIGH', 'عالية'), ('URGENT', 'Urgent')];

Future<String> _uploadAttachment(file) async {
  final res = await _api.upload('/api/tickets/upload', file.path, filename: file.name);
  final url = res is Map ? res['url']?.toString() : null;
  if (url == null) throw ApiException('فشل رفع المرفق');
  return url;
}

/// New ticket dispatched to technicians — the web Tiket page's "Buat Tiket"
/// dialog (POST /api/tickets/dispatch notifies the technicians).
Future<bool> dispatchTicket(BuildContext context) async {
  // Customer list doubles as the auto-fill source for name/phone/address.
  final customers = <String, Json>{};
  Future<FieldOptions> loadCustomers() async {
    final list = await fetchAllPages('/api/pppoe/users', listKey: 'users');
    for (final u in list) {
      customers['${u['id']}'] = u;
    }
    return [for (final u in list) ('${u['id']}', '${u['name'] ?? u['username']} · ${u['username']}')];
  }

  bool manual(Json v) => isBlank(v['customerId']);

  return openForm(
    context,
    title: 'إنشاء تذكرة',
    submitLabel: 'إسناد إلى الفني',
    fields: [
      FieldSpec('customerId', 'المشترك', type: FieldType.select, loadOptions: loadCustomers, helper: 'اتركه فارغًا لإدخال الاسم والهاتف يدويًا.'),
      FieldSpec('customerName', 'اسم المُبلّغ', visibleIf: manual, validator: (val, v) => manual(v) && isBlank(val) ? 'مطلوب' : null),
      FieldSpec('customerPhone', 'الهاتف', type: FieldType.phone, hint: '+967 7XX XXX XXX', visibleIf: manual, validator: (val, v) => manual(v) && isBlank(val) ? 'مطلوب' : null),
      FieldSpec('customerAddress', 'العنوان', visibleIf: manual),
      const FieldSpec.section('الشكوى'),
      const FieldSpec('subject', 'الموضوع', required: true, hint: 'مثال انقطاع الإنترنت منذ الصباح'),
      const FieldSpec('description', 'الوصف', type: FieldType.multiline, required: true),
      FieldSpec('categoryId', 'الفئة', type: FieldType.select, loadOptions: Lookups.ticketCategories),
      const FieldSpec('priority', 'الأولوية', type: FieldType.select, required: true, initial: 'MEDIUM', options: ticketPriorities),
      const FieldSpec.section('موقع الشبكة (اختياري)'),
      FieldSpec('routerId', 'Router', type: FieldType.select, loadOptions: Lookups.routers),
      const FieldSpec('latitude', 'نقطة الموقع', type: FieldType.location, pairKey: 'longitude'),
      FieldSpec('attachments', 'مرفقات الصور', type: FieldType.images, max: 5, uploader: _uploadAttachment),
    ],
    success: 'تم إنشاء التذكرة وإرسالها إلى الفني.',
    onSubmit: (v) {
      final c = customers['${v['customerId']}'];
      if (c != null) {
        v['customerName'] = c['name'] ?? c['username'];
        v['customerPhone'] = c['phone'] ?? '';
        v['customerAddress'] = c['address'] ?? '';
      }
      if ((v['attachments'] as List?)?.isEmpty ?? true) v.remove('attachments');
      return _api.post('/api/tickets/dispatch', data: v);
    },
  );
}

Future<bool> editTicket(BuildContext context, Json ticket) => openForm(
  context,
  title: 'تعديل التذكرة',
  fields: [
    const FieldSpec('subject', 'الموضوع', required: true),
    const FieldSpec('description', 'الوصف', type: FieldType.multiline, required: true),
    FieldSpec('categoryId', 'الفئة', type: FieldType.select, loadOptions: Lookups.ticketCategories),
    const FieldSpec('priority', 'الأولوية', type: FieldType.select, required: true, options: ticketPriorities),
    const FieldSpec('estimatedRepair', 'الوقت المتوقع للإصلاح', hint: 'مثال: اليوم 15:00'),
    FieldSpec('assignedToId', 'مسندة إلى الفني', type: FieldType.select, loadOptions: Lookups.technicians),
  ],
  initial: ticket,
  success: 'تم حفظ التذكرة.',
  onSubmit: (v) => _api.put('/api/tickets', data: {'id': ticket['id'], ...v, if (!isBlank(v['assignedToId'])) 'assignedToType': 'TECHNICIAN'}),
);

Future<bool> deleteTicket(BuildContext context, Json ticket) async {
  final ok = await confirmAction(
    context,
    title: 'حذف التذكرة؟',
    message: 'سيتم حذف التذكرة #${ticket['ticketNumber']} وجميع رسائلها نهائيًا.',
    confirmLabel: 'حذف',
    destructive: true,
  );
  if (!ok || !context.mounted) return false;
  return runAction(context, () => _api.delete('/api/tickets', query: {'id': ticket['id']}), success: 'تم حذف التذكرة.');
}

/// Kategori tiket — mirrors /admin/tickets/categories.
CrudConfig ticketCategoriesConfig() => CrudConfig(
  title: 'تصنيفات التذاكر',
  noun: 'الفئة',
  icon: Icons.label_rounded,
  tone: Tone.violet,
  fetch: (_) => _api.get('/api/tickets/categories'),
  titleOf: (c) => str(c, 'name') ?? '-',
  subtitleOf: (c) => str(c, 'description'),
  metaOf: (c) => c['_count'] is Map ? '${(c['_count'] as Map)['tickets'] ?? 0} تذكرة' : null,
  statusOf: (c) => c['isActive'] == false ? const StatusPill(label: 'غير نشط', tone: Tone.neutral) : const StatusPill(label: 'نشط', tone: Tone.success),
  fields: (_) => const [
    FieldSpec('name', 'اسم الفئة', required: true),
    FieldSpec('description', 'الوصف'),
    FieldSpec('color', 'اللون بالنظام الست عشري', initial: '#3B82F6', hint: '#3B82F6'),
    FieldSpec('isActive', 'نشط', type: FieldType.toggle, initial: true),
  ],
  create: CrudRoutes.postTo('/api/tickets/categories'),
  update: CrudRoutes.putWithBodyId('/api/tickets/categories'),
  delete: CrudRoutes.deleteWithQueryId('/api/tickets/categories'),
  deleteMessage: (c) => 'سيتم حذف التصنيف "${c['name']}". ستبقى التذاكر السابقة محفوظة.',
);
