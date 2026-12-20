import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'dart:math' show Random, max;

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_client.dart';
import '../../core/crud/lookups.dart';
import '../../core/formatters.dart';
import '../../core/forms/field_spec.dart';
import '../../core/forms/form_screen.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../auth/auth_provider.dart';
import 'customer_notice.dart';

final _api = ApiClient.instance;

/// Upload used by the KTP and installation photo fields — same endpoint and
/// `type` values as the web customer form.
Future<String> Function(XFile) customerPhotoUploader(String type) => (file) async {
  final res = await _api.upload('/api/upload/pppoe-customer', file.path, filename: file.name, fields: {'type': type});
  final url = res is Map ? res['url']?.toString() : null;
  if (url == null) throw ApiException((res is Map ? res['error']?.toString() : null) ?? 'فشل الرفع');
  return url;
};

const _connectionTypes = [('PPPOE', 'PPPoE'), ('STATIC_IP', 'Static IP (ARP)'), ('HOTSPOT', 'Static IP (Hotspot binding)')];
const _subscriptionTypes = [('POSTPAID', 'مفوتر'), ('PREPAID', 'مسبق الدفع')];
const _isolirModes = [('DUE_DATE', 'مطابق لتاريخ الفاتورة'), ('PAYMENT_DATE', 'تلقائي حسب تاريخ الدفع')];

bool _needsIp(Map<String, dynamic> v) => v['connectionType'] == 'STATIC_IP' || v['connectionType'] == 'HOTSPOT';

List<FieldSpec> _fields({required bool editing, Map<String, dynamic>? source}) => [
  const FieldSpec.section('Data مشترك'),
  const FieldSpec('name', 'الاسم الكامل', required: true),
  const FieldSpec('phone', 'رقم الهاتف / واتساب', type: FieldType.phone, required: true, hint: '+967 7XX XXX XXX'),
  const FieldSpec('email', 'Email', type: FieldType.email),
  const FieldSpec('address', 'العنوان', type: FieldType.multiline),
  FieldSpec('areaId', 'Area', type: FieldType.select, loadOptions: Lookups.areas),
  FieldSpec('installerId', 'فني التركيب', type: FieldType.select, loadOptions: () => Lookups.installers(keep: mapOf(source, 'installer')), helper: 'اختياري. يُستخدم لتصنيف المشتركين والإيرادات حسب فني التركيب.'),
  // An omitted document is outside the response scope. Do not submit a blank replacement.
  if (!editing || source?.containsKey('idCardNumber') == true)
    const FieldSpec('idCardNumber', 'رقم الهوية', type: FieldType.phone),
  if (!editing || source?.containsKey('idCardPhoto') == true)
    FieldSpec('idCardPhoto', 'صورة الهوية', type: FieldType.image, required: !editing, uploader: customerPhotoUploader('idCard')),
  FieldSpec('latitude', 'موقع المنزل (GPS)', type: FieldType.location, pairKey: 'longitude', required: !editing),
  if (!editing || source?.containsKey('installationPhotos') == true)
    FieldSpec('installationPhotos', 'صور التركيب', type: FieldType.images, max: 5, uploader: customerPhotoUploader('installation')),
  const FieldSpec.section('الباقة والفوترة'),
  FieldSpec('profileId', 'الباقة', type: FieldType.select, required: true, loadOptions: Lookups.pppoeProfiles),
  const FieldSpec('subscriptionType', 'نوع الاشتراك', type: FieldType.select, options: _subscriptionTypes, initial: 'POSTPAID', required: true),
  FieldSpec(
    'billingDay',
    'يوم الفاتورة (1–28)',
    type: FieldType.integer,
    initial: 1,
    min: 1,
    max: 28,
    helper: 'الدفع الآجل: تاريخ الاستحقاق الشهري. الدفع المسبق بالتناسب: تاريخ التجديد الثابت.',
    visibleIf: (v) => v['subscriptionType'] == 'POSTPAID' || (!editing && v['firstInvoice'] == 'prorate'),
  ),
  if (editing)
    FieldSpec(
      'postpaidIsolirMode',
      'تاريخ العزل يتبع',
      type: FieldType.select,
      options: _isolirModes,
      initial: 'DUE_DATE',
      visibleIf: (v) => v['subscriptionType'] == 'POSTPAID',
    ),
  if (!editing)
    const FieldSpec(
      'firstInvoice',
      'الفاتورة الأولى',
      type: FieldType.select,
      initial: 'none',
      required: true,
      helper: 'الفوترة التناسبية تحسب حتى تاريخ الفاتورة فقط، وتنطبق للدفع المسبق على باقات الشهر الواحد. أما الدفع الآجل فيُحصّل فيه رسم التركيب أولًا وتصدر أول فاتورة خدمة الشهر القادم.',
      options: [('prorate', 'تناسبي حتى تاريخ الفاتورة'), ('full', 'فترة كاملة'), ('none', 'غير منشأة')],
    ),
  if (!editing)
    FieldSpec(
      'installationFee',
      'رسوم التركيب (ر.ي)',
      type: FieldType.integer,
      initial: 0,
      min: 0,
      helper: 'اختياري (يمكن أن يكون 0). الفاتورة المبدئية تظهر للإدارة فقط، وتُرسل بيانات الحساب للمشترك بعد سدادها أو فورًا إذا لم توجد.',
      visibleIf: (v) => v['hasPppoeAccount'] != false && (v['subscriptionType'] == 'POSTPAID' || v['firstInvoice'] != 'none'),
    ),
  const FieldSpec('expiredAt', 'ساري حتى', type: FieldType.date, helper: 'اتركه فارغًا ليُحسب تلقائيًا من الباقة.'),
  const FieldSpec('discount', 'الخصم (ر.ي)', type: FieldType.integer, min: 0),
  const FieldSpec('discountNote', 'سبب الخصم'),
  const FieldSpec('autoIsolationEnabled', 'عزل تلقائي عند الاستحقاق', type: FieldType.toggle, initial: true),
  if (editing) const FieldSpec('autoRenewal', 'تجديد تلقائي من الرصيد', type: FieldType.toggle),
  const FieldSpec.section('الاتصال'),
  const FieldSpec('connectionType', 'نوع الاتصال', type: FieldType.select, options: _connectionTypes, initial: 'PPPOE', required: true),
  if (!editing)
    const FieldSpec(
      'hasPppoeAccount',
      'إنشاء حساب PPPoE',
      type: FieldType.toggle,
      initial: true,
      helper: 'عطّله للمشتركين بدون حساب دخول (مثل IP الثابت).',
    ),
  FieldSpec('username', 'Username PPPoE', required: true, visibleIf: (v) => editing || v['hasPppoeAccount'] != false),
  FieldSpec(
    'password',
    editing ? 'كلمة مرور جديدة' : 'كلمة مرور PPPoE',
    type: FieldType.password,
    required: !editing,
    omitWhenEmpty: editing,
    helper: editing ? 'اتركه فارغًا إذا لم ترغب بالتغيير.' : null,
    visibleIf: (v) => editing || v['hasPppoeAccount'] != false,
  ),
  FieldSpec('routerId', 'Router / NAS', type: FieldType.select, loadOptions: Lookups.routers),
  if (editing && source?['syncedToRadius'] == false && source?['router'] is Map && source?['router']['authMode'] == 'local')
    FieldSpec(
      'forceSyncMikrotik',
      'إجبار إعادة المزامنة مع MikroTik',
      type: FieldType.toggle,
      visibleIf: (v) => v['connectionType'] == 'PPPOE' && v['routerId'] != null && v['routerId'] == source?['router']['id'],
    ),
  FieldSpec(
    'ipAddress',
    'IP address',
    hint: '192.168.1.10',
    required: false,
    visibleIf: _needsIp,
    validator: (val, v) => _needsIp(v) && (val ?? '').toString().trim().isEmpty ? 'عنوان IP مطلوب للاتصال الثابت / Hotspot' : null,
  ),
  const FieldSpec('macAddress', 'MAC address', hint: 'AA:BB:CC:DD:EE:FF'),
  const FieldSpec('odp', 'ODP'),
  const FieldSpec('comment', 'ملاحظة', type: FieldType.multiline),
  const FieldSpec('registeredAt', 'تاريخ التسجيل', type: FieldType.date),
];

/// Opens the add-customer form. Mirrors the web PSB wizard's payload.
Future<bool> openCreateCustomer(BuildContext context) {
  return openForm(
    context,
    title: 'إضافة مشترك',
    fields: _fields(editing: false),
    initial: {'registeredAt': DateTime.now()},
    success: 'تمت إضافة المشترك.',
    onSubmit: (v) async {
      final hasAccount = v.remove('hasPppoeAccount') != false;
      await _api.post(
        '/api/pppoe/users',
        data: {
          ...v,
          'username': hasAccount ? v['username'] : '',
          'password': hasAccount ? v['password'] : '',
          'noPppoeAccount': !hasAccount,
          'discount': v['discount'] ?? 0,
          'installationPhotos': v['installationPhotos'] ?? const [],
          if (v['expiredAt'] != null) 'expiredAt': '${v['expiredAt']}T20:59:59.999Z', // نهاية اليوم بتوقيت عدن
        },
      );
    },
  );
}

/// Opens the edit form for a customer record as returned by
/// GET /api/pppoe/users/:id (`user`).
Future<bool> openEditCustomer(BuildContext context, String userId) async {
  final auth = context.read<AuthProvider>();
  final account = auth.user;
  if (auth.status != AuthStatus.authenticated || auth.loading || account == null || !account.can('customers.edit')) return false;
  // Fetch scoped documents only for this edit. Never merge them into the detail.
  final Map<String, dynamic> user;
  try {
    final res = await _api.get('/api/pppoe/users/${Uri.encodeComponent(userId)}', query: {'includeDocuments': 1});
    if (res is! Map || res['success'] == false || res['user'] is! Map || res['user']['id'] != userId) {
      throw ApiException('تعذّر التحقق من بيانات المشترك.');
    }
    user = Map<String, dynamic>.from(res['user'] as Map)
      ..remove('password')
      ..remove('fcmTokens');
  } catch (_) {
    if (context.mounted) showToast(context, 'تعذّر تحميل بيانات التعديل. أعد المحاولة.');
    return false;
  }
  if (!context.mounted || !identical(context.read<AuthProvider>().user, account) ||
      auth.status != AuthStatus.authenticated || auth.loading || !account.can('customers.edit') ||
      ModalRoute.isCurrentOf(context) != true || !TickerMode.valuesOf(context).enabled) {
    return false;
  }
  final initial = <String, dynamic>{
    ...user,
    'areaId': mapOf(user, 'area')?['id'] ?? user['areaId'],
    'installerId': mapOf(user, 'installer')?['id'] ?? user['installerId'],
    'profileId': mapOf(user, 'profile')?['id'] ?? user['profileId'],
    'routerId': mapOf(user, 'router')?['id'] ?? user['routerId'],
    'password': null,
    'subscriptionType': user['subscriptionType'] ?? 'POSTPAID',
    'postpaidIsolirMode': user['postpaidIsolirMode'] ?? 'DUE_DATE',
    'connectionType': user['connectionType'] ?? 'PPPOE',
    'autoIsolationEnabled': user['autoIsolationEnabled'] != false,
    'registeredAt': user['createdAt'],
  };
  return openForm(
    context,
    title: 'تعديل مشترك',
    fields: _fields(editing: true, source: user),
    initial: initial,
    success: 'تم حفظ بيانات المشترك.',
    onSubmit: (v) async {
      if (auth.status != AuthStatus.authenticated || auth.loading || !identical(auth.user, account) || !account.can('customers.edit')) {
        throw ApiException('تغيّرت صلاحيات الحساب. أعد فتح المشترك.');
      }
      final data = {...v, 'id': userId};
      if (data['connectionType'] == 'PPPOE') data['ipAddress'] = '';
      if (data['forceSyncMikrotik'] != true || user['syncedToRadius'] != false || user['router'] is! Map ||
          user['router']['authMode'] != 'local' || data['connectionType'] != 'PPPOE' || data['routerId'] != user['router']['id']) {
        data.remove('forceSyncMikrotik');
      }
      if (data['expiredAt'] != null) data['expiredAt'] = '${data['expiredAt']}T16:59:59.000Z';
      data['discount'] = data['discount'] ?? 0;
      await _api.put('/api/pppoe/users', data: data);
    },
  );
}

/// Never send an admin password if the session changed during confirmation.
Future<String?> confirmCustomerDeletion(BuildContext context, String message) async {
  final auth = context.read<AuthProvider>();
  final account = auth.user;
  if (auth.status != AuthStatus.authenticated || auth.loading || account?.isSuperAdmin != true) return null;
  final password = await showDialog<String>(
    context: context,
    builder: (_) => _PasswordConfirmDialog(message: message),
  );
  if (!context.mounted || auth.status != AuthStatus.authenticated || auth.loading || !identical(context.read<AuthProvider>().user, account)) {
    return null;
  }
  return password;
}

Future<bool> deleteCustomer(BuildContext context, Map<String, dynamic> user) async {
  final name = str(user, 'name') ?? str(user, 'username') ?? '';
  final password = await confirmCustomerDeletion(context, 'سيتم حذف $name مع حساب RADIUS والجلسات والسجل نهائيًا.');
  if (password == null || !context.mounted) return false;
  return runAction(
    context,
    () => _api.delete('/api/pppoe/users', query: {'id': user['id']}, data: {'confirmPassword': password}),
    success: 'تم حذف المشترك.',
  );
}

class _PasswordConfirmDialog extends StatefulWidget {
  const _PasswordConfirmDialog({required this.message});
  final String message;

  @override
  State<_PasswordConfirmDialog> createState() => _PasswordConfirmDialogState();
}

class _PasswordConfirmDialogState extends State<_PasswordConfirmDialog> {
  final _c = TextEditingController();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final danger = context.tone(Tone.danger);
    return AlertDialog(
      title: const Text('تأكيد الحذف'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(widget.message),
          const SizedBox(height: Gap.md),
          TextField(
            controller: _c,
            obscureText: true,
            enableSuggestions: false,
            autocorrect: false,
            autofocus: true,
            onChanged: (_) => setState(() {}),
            decoration: const InputDecoration(labelText: 'كلمة مرور حسابك'),
          ),
        ],
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('إلغاء')),
        FilledButton(
          onPressed: _c.text.isEmpty ? null : () => Navigator.pop(context, _c.text),
          style: FilledButton.styleFrom(backgroundColor: danger, foregroundColor: onColor(danger)),
          child: const Text('حذف'),
        ),
      ],
    );
  }
}

/// Extend the subscription one period, optionally switching package.
Future<bool> extendCustomer(BuildContext context, Map<String, dynamic> user) {
  // One ID per form, preserved if submission is retried after a timeout.
  final random = Random.secure();
  final key = List.generate(16, (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
  final quotes = <String, Map<String, dynamic>>{};
  Future<FieldOptions> extensionPlans() async {
    final result = await _api.get('/api/pppoe/profiles');
    final plans = extractList(result, listKey: 'profiles');
    final options = <(String, String)>[];
    quotes.clear();
    for (final plan in plans) {
      final id = str(plan, 'id');
      if (id == null || plan['isActive'] == false) continue;
      final base = max(0, numOf(plan, 'price') - numOf(user, 'discount'));
      final tax = plan['ppnActive'] == true ? max(0, numOf(plan, 'ppnRate')) : 0;
      final amount = (base + base * tax / 100).round();
      if (amount <= 0) continue;
      quotes[id] = {
        'expectedAmount': amount,
        if (plan['updatedAt'] != null) 'expectedProfileUpdatedAt': plan['updatedAt'],
      };
      options.add((id, '${plan['name']} · ${formatCurrency(amount)}'));
    }
    return options;
  }

  return openForm(
    context,
    title: 'تجديد الاشتراك',
    submitLabel: 'تجديد',
    fields: [
      FieldSpec.note('سيُسجّل تجديد نقدي للمشترك ${str(user, 'username') ?? ''} لفترة واحدة. تأكد من استلام المبلغ بعد الخصم والضريبة.'),
      FieldSpec('profileId', 'الباقة', type: FieldType.select, required: true, loadOptions: extensionPlans),
    ],
    initial: {'profileId': mapOf(user, 'profile')?['id'] ?? user['profileId']},
    success: 'سُجّل التجديد. راجع حالة التفعيل في الفاتورة.',
    onSubmit: (v) async {
      final quote = quotes[v['profileId']];
      if (quote == null) throw ApiException('حدّث الباقات وراجع السعر قبل التجديد.');
      await _api.post('/api/pppoe/users/${user['id']}/extend', data: {
        ...v,
        ...quote,
        'idempotencyKey': key,
        if (user.containsKey('expiredAt')) 'expectedExpiredAt': user['expiredAt'],
      });
    },
  );
}

Future<bool> topUpCustomer(BuildContext context, Map<String, dynamic> user) {
  final auth = context.read<AuthProvider>();
  final actor = auth.user?.id;
  final server = _api.baseUrl;
  const storage = FlutterSecureStorage(aOptions: AndroidOptions(encryptedSharedPreferences: true));
  return openForm(
    context,
    title: 'شحن الرصيد',
    submitLabel: 'Top Up',
    fields: const [
      FieldSpec('amount', 'المبلغ (ر.ي)', type: FieldType.integer, required: true, min: 1000),
      FieldSpec(
        'paymentMethod',
        'الطريقة',
        type: FieldType.select,
        required: true,
        initial: 'CASH',
        options: [('CASH', 'نقداً'), ('TRANSFER', 'تحويل بنكي'), ('EWALLET', 'محفظة إلكترونية')],
      ),
      FieldSpec('note', 'ملاحظة'),
    ],
    success: 'تمت إضافة الرصيد.',
    onSubmit: (v) async {
      final slot = 'deposit_${base64Url.encode(utf8.encode(jsonEncode([server, actor, user['id'], v['amount'], v['paymentMethod']])))}';
      final random = Random.secure();
      final id = await storage.read(key: slot) ??
          base64Url.encode(List.generate(24, (_) => random.nextInt(256)));
      await storage.write(key: slot, value: id);
      if (actor == null || auth.user?.id != actor || server != _api.baseUrl) {
        throw ApiException('تغيّر الحساب. راجع سجل الإيداعات.');
      }
      final result = await _api.post('/api/admin/pppoe/users/${user['id']}/deposit', data: {
        ...v, 'requestId': id, 'note': (v['note'] as String?) ?? 'Top up via ${v['paymentMethod']}',
      });
      if (await storage.read(key: slot) == id) await storage.delete(key: slot);
      return result;
    },
  );
}

Future<bool> promiseToPay(BuildContext context, Map<String, dynamic> user) {
  return openForm(
    context,
    title: 'وعد بالسداد',
    fields: const [
      FieldSpec.note('لا يتم عزل المشترك تلقائيًا طوال فترة التعهد بالسداد.'),
      FieldSpec('promiseDate', 'تاريخ الوعد بالسداد', type: FieldType.date, required: true),
      FieldSpec('notes', 'ملاحظة', type: FieldType.multiline),
    ],
    success: 'تم تسجيل الوعد بالسداد.',
    onSubmit: (v) {
      final d = DateTime.tryParse('${v['promiseDate']}');
      if (d == null || !d.isAfter(DateTime.now())) throw ApiException('يجب أن يكون تاريخ الوعد في المستقبل.');
      return _api.post('/api/pppoe/users/${user['id']}/promise', data: v);
    },
  );
}

Future<bool> cancelPromise(BuildContext context, Map<String, dynamic> user) async {
  final ok = await confirmAction(
    context,
    title: 'إلغاء وعد السداد؟',
    message: 'عاد المشترك إلى جدول العزل الطبيعي.',
    confirmLabel: 'إلغاء الوعد',
    destructive: true,
  );
  if (!ok || !context.mounted) return false;
  return runAction(context, () => _api.delete('/api/pppoe/users/${user['id']}/promise'), success: 'تم إلغاء الوعد بالسداد.');
}

Future<bool> sendCustomerNotice(BuildContext context, Map<String, dynamic> user) => sendNotice(context, [user['id'].toString()]);

/// Outage / invoice / payment notice to one or many customers — the web
/// list's "Kirim Notifikasi" dialog.
Future<bool> sendNotice(
  BuildContext context,
  List<String> userIds, {
  String? reminderId,
  String? reminderNumber,
}) async {
  final notice = CustomerNotice((body) => _api.postLong('/api/pppoe/users/send-notification', data: body));
  final reminder = reminderId != null;
  NoticeOutcome? result;
  bool outage(Map<String, dynamic> v) => v['notificationType'] == 'outage';
  bool ongoing(Map<String, dynamic> v) => outage(v) && v['status'] != 'resolved';
  final saved = await openForm(
    context,
    title: reminder ? 'تذكير بالفاتورة' : userIds.length == 1 ? 'إرسال إشعار' : 'إشعار إلى ${userIds.length} مشترك',
    submitLabel: 'معاينة الإشعار',
    fields: [
      if (reminder) FieldSpec.note('تذكير عبر واتساب بالفاتورة $reminderNumber'),
      if (!reminder)
        const FieldSpec(
          'notificationType',
          'النوع',
          type: FieldType.select,
          required: true,
          initial: 'invoice',
          options: [('invoice', 'تذكير بأقدم فاتورة مستحقة'), ('payment', 'تأكيد دفعة'), ('outage', 'عطل في الشبكة')],
        ),
      if (!reminder)
        const FieldSpec(
          'notificationMethod',
          'إرسال عبر',
          type: FieldType.select,
          required: true,
          initial: 'whatsapp',
          options: [('whatsapp', 'WhatsApp'), ('email', 'Email'), ('both', 'WhatsApp & email')],
        ),
      FieldSpec(
        'status',
        'حالة العطل',
        type: FieldType.select,
        initial: 'in_progress',
        visibleIf: outage,
        options: const [('in_progress', 'قيد المعالجة'), ('resolved', 'تم الإصلاح')],
      ),
      FieldSpec('issueType', 'نوع العطل', initial: 'عطل في الشبكة', visibleIf: ongoing, required: true),
      FieldSpec(
        'description',
        'البيان',
        type: FieldType.multiline,
        visibleIf: outage,
        validator: (val, v) => outage(v) && (val ?? '').toString().trim().isEmpty ? 'مطلوب' : null,
      ),
      FieldSpec(
        'estimatedTime',
        'الوقت المتوقع للانتهاء',
        hint: 'مثال: ساعتان',
        visibleIf: ongoing,
        validator: (val, v) => ongoing(v) && (val ?? '').toString().trim().isEmpty ? 'مطلوب' : null,
      ),
      FieldSpec(
        'affectedArea',
        'المنطقة المتأثرة',
        visibleIf: ongoing,
        validator: (val, v) => ongoing(v) && (val ?? '').toString().trim().isEmpty ? 'مطلوب' : null,
      ),
      FieldSpec('additionalMessage', 'رسالة إضافية', type: FieldType.multiline, visibleIf: (v) => !outage(v)),
    ],
    onSubmit: (values) async {
      final preview = await notice.prepare(userIds, {
        ...values,
        if (reminder) 'notificationType': 'invoice',
        if (reminder) 'notificationMethod': 'whatsapp',
      }, expectedId: reminderId, expectedNumber: reminderNumber);
      if (!context.mounted) throw ApiException('أعد فتح بيانات المشترك.');
      const channel = {'whatsapp': 'واتساب', 'email': 'البريد الإلكتروني', 'both': 'واتساب والبريد الإلكتروني'};
      final retrying = notice.retrying;
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (dialog) => AlertDialog(
          scrollable: true,
          title: Text(retrying ? 'التحقق من الطلب السابق' : 'تأكيد الإشعار'),
          content: Text([
            if (retrying) 'ستُستخدم بيانات الطلب السابق دون أي تعديلات جديدة.',
            '${channel[preview.request['notificationMethod']]}، مؤهل ${preview.eligible}، مستبعد ${preview.excluded}.',
            ...preview.lines,
          ].join('\n')),
          actions: [
            TextButton(onPressed: () => Navigator.pop(dialog, false), child: const Text('إلغاء')),
            FilledButton(onPressed: () => Navigator.pop(dialog, true), child: Text(retrying ? 'إعادة المحاولة' : 'تأكيد الإرسال')),
          ],
        ),
      );
      if (confirmed != true) throw ApiException('أُلغيت العملية ولم يُرسل طلب جديد.');
      result = await notice.send(preview);
    },
  );
  final outcome = result;
  if (!saved || outcome == null || !context.mounted) return false;
  await showDialog<void>(
    context: context,
    builder: (dialog) => AlertDialog(
      scrollable: true,
      title: Text(outcome.complete ? 'اكتمل الإرسال' : 'لم يكتمل الإرسال'),
      content: Text(outcome.message),
      actions: [TextButton(onPressed: () => Navigator.pop(dialog), child: const Text('إغلاق'))],
    ),
  );
  return outcome.complete;
}

/// Add-ons attached to one customer: list, add, remove.
class CustomerAddonsSheet extends StatefulWidget {
  const CustomerAddonsSheet({super.key, required this.userId});
  final String userId;

  static Future<void> open(BuildContext context, String userId) => showModalBottomSheet(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (_) => CustomerAddonsSheet(userId: userId),
  );

  @override
  State<CustomerAddonsSheet> createState() => _CustomerAddonsSheetState();
}

class _CustomerAddonsSheetState extends State<CustomerAddonsSheet> {
  List<Map<String, dynamic>>? _addons;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final res = await _api.get('/api/pppoe/users/${widget.userId}/addons');
      if (mounted) setState(() => _addons = extractList(res, listKey: 'addons'));
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _add() async {
    final ok = await openForm(
      context,
      title: 'إضافة Add-on',
      fields: [
        FieldSpec('addonTypeId', 'Add-on', type: FieldType.select, required: true, loadOptions: Lookups.addonTypes),
        const FieldSpec('priceOverride', 'سعر خاص', type: FieldType.integer, helper: 'اتركه فارغًا لاستخدام السعر القياسي.'),
        const FieldSpec('startDate', 'البدء', type: FieldType.date),
        const FieldSpec('notes', 'ملاحظة'),
      ],
      success: 'تمت إضافة الخدمة الإضافية.',
      onSubmit: (v) => _api.post('/api/pppoe/users/${widget.userId}/addons', data: v),
    );
    if (ok) _load();
  }

  Future<void> _remove(Map<String, dynamic> a) async {
    final name = str(mapOf(a, 'addonType'), 'name') ?? 'add-on';
    final ok = await confirmAction(context, title: 'إزالة الإضافة؟', message: 'لن يتم احتساب $name في الفواتير القادمة.', confirmLabel: 'إزالة', destructive: true);
    if (!ok || !mounted) return;
    if (await runAction(context, () => _api.delete('/api/customer-addons/${a['id']}'), success: 'تمت إزالة الخدمة الإضافية.')) _load();
  }

  @override
  Widget build(BuildContext context) {
    final canEdit = context.watch<AuthProvider>().user?.can('customers.edit') == true;
    final list = _addons;
    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.6,
      maxChildSize: 0.95,
      builder: (context, controller) => ListView(
        controller: controller,
        padding: EdgeInsets.fromLTRB(Gap.page, Gap.sm, Gap.page, listBottomPadding(context)),
        children: [
          Row(
            children: [
              const Expanded(
                child: Text('Add-on المشترك', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
              ),
              if (canEdit) FilledButton.icon(onPressed: _add, icon: const Icon(Icons.add_rounded, size: 18), label: const Text('إضافة')),
            ],
          ),
          const SizedBox(height: Gap.md),
          if (_error != null) Text(_error!, style: TextStyle(color: context.tone(Tone.danger))),
          if (list == null && _error == null)
            const Padding(
              padding: EdgeInsets.all(Gap.xl),
              child: Center(child: CircularProgressIndicator()),
            ),
          if (list != null && list.isEmpty)
            Padding(
              padding: const EdgeInsets.all(Gap.xl),
              child: Center(
                child: Text('لا يوجد add-on.', style: TextStyle(color: context.colors.onSurfaceVariant)),
              ),
            ),
          for (final a in list ?? const <Map<String, dynamic>>[])
            Padding(
              padding: const EdgeInsets.only(bottom: Gap.sm),
              child: EntityTile(
                icon: Icons.extension_rounded,
                tone: Tone.violet,
                title: str(mapOf(a, 'addonType'), 'name') ?? '-',
                subtitle: '${formatCurrency(numOf(a, 'effective_price'))}${mapOf(a, 'addonType')?['isRecurring'] == true ? ' شهريًا' : ' مرة واحدة'}',
                meta: [str(a, 'notes'), formatDateOrNull(dateOf(a, 'startDate'))].whereType<String>().join(' · '),
                trailing: !canEdit ? null : IconButton(
                  tooltip: 'حذف',
                  icon: Icon(Icons.delete_outline_rounded, color: context.tone(Tone.danger)),
                  onPressed: () => _remove(a),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
