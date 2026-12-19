import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show yemenMobile;
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api/api_client.dart';
import '../../core/crud/lookups.dart';
import '../../core/formatters.dart';
import '../../core/forms/field_spec.dart';
import '../../core/forms/form_screen.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../models/registration.dart';
import '../pppoe/pppoe_detail_screen.dart';
import 'registration_provider.dart';
import '../../core/guides/guides.dart';

class RegistrationDetailScreen extends StatefulWidget {
  const RegistrationDetailScreen({super.key, required this.registration});
  final Registration registration;

  @override
  State<RegistrationDetailScreen> createState() => _RegistrationDetailScreenState();
}

class _RegistrationDetailScreenState extends State<RegistrationDetailScreen> {
  bool _acting = false;

  Registration get reg => widget.registration;

  static bool _isPostpaid(Map<String, dynamic> v) => v['subscriptionType'] != 'PREPAID';
  static bool _isPrepaid(Map<String, dynamic> v) => v['subscriptionType'] == 'PREPAID';
  bool get _isPending => reg.status == 'PENDING';

  /// Same fields as the web approve dialog: billing, area/router,
  /// connection type and optional custom credentials.
  Future<void> _approve() async {
    final provider = context.read<RegistrationProvider>();
    bool staticIp(Map<String, dynamic> v) => v['connectionType'] != 'PPPOE';
    Map<String, dynamic> res = {};
    final ok = await openForm(
      context,
      title: 'قبول التسجيل',
      submitLabel: 'اعتماد',
      fields: [
        FieldSpec.note('سيُنشأ حساب المشترك لـ ${reg.name}. الآجل: الفاتورة الأولية تشمل رسوم التركيب فقط (فارغ أو 0 يعني بدون فاتورة أولية). لا تُرسل الفاتورة الأولية للمشترك؛ تُرسل بيانات الحساب بعد السداد.'),
        const FieldSpec(
          'subscriptionType',
          'نوع الاشتراك',
          type: FieldType.select,
          required: true,
          initial: 'POSTPAID',
          options: [('POSTPAID', 'مفوتر'), ('PREPAID', 'مسبق الدفع')],
        ),
        const FieldSpec(
          'prorate',
          'حساب الفاتورة الأولى بحسب أيام الاشتراك',
          type: FieldType.toggle,
          initial: true,
          helper: 'الفوترة حتى تاريخ الفاتورة فقط، ثم تستحق الفواتير التالية شهريًا في ذلك التاريخ.',
          visibleIf: _isPostpaid,
        ),
        const FieldSpec(
          'prorateAwalPrabayar',
          'حساب الفاتورة الأولى بحسب أيام الاشتراك',
          type: FieldType.toggle,
          initial: false,
          helper: 'الدفع حتى تاريخ التجديد فقط، ثم يحل التجديد التالي في ذلك التاريخ. لباقات مدتها شهر واحد فقط.',
          visibleIf: _isPrepaid,
        ),
        FieldSpec(
          'billingDay',
          'يوم الفاتورة (1–28)',
          type: FieldType.integer,
          initial: 1,
          min: 1,
          max: 28,
          helper: 'الدفع الآجل: تاريخ الاستحقاق الشهري. الدفع المسبق بالتناسب: تاريخ التجديد الثابت.',
          visibleIf: (v) => _isPostpaid(v) || v['prorateAwalPrabayar'] == true,
        ),
        const FieldSpec('installationFee', 'رسوم التركيب (ر.ي)', type: FieldType.integer, initial: 0, min: 0),
        FieldSpec('areaId', 'Area', type: FieldType.select, loadOptions: Lookups.areas),
        FieldSpec('routerId', 'Router', type: FieldType.select, loadOptions: Lookups.routers),
        const FieldSpec.section('الاتصال'),
        const FieldSpec(
          'connectionType',
          'نوع الاتصال',
          type: FieldType.select,
          required: true,
          initial: 'PPPOE',
          options: [('PPPOE', 'PPPoE'), ('STATIC_IP', 'Static IP (ARP)'), ('HOTSPOT', 'Static IP (Hotspot binding)')],
        ),
        FieldSpec('ipAddress', 'IP address', visibleIf: staticIp),
        FieldSpec('macAddress', 'MAC address', visibleIf: staticIp),
        const FieldSpec('username', 'اسم المستخدم (اختياري)', helper: 'اتركه فارغًا للإنشاء التلقائي.'),
        const FieldSpec('password', 'كلمة المرور (اختياري)', type: FieldType.password),
      ],
      initial: {'areaId': reg.areaId},
      onSubmit: (v) async {
        final prorate = _isPrepaid(v) ? v['prorateAwalPrabayar'] == true : v['prorate'] != false;
        v.remove('prorateAwalPrabayar');
        v['prorate'] = prorate;
        if (!_isPostpaid(v) && !prorate) v['billingDay'] = 1;
        res = await provider.approve(reg.id, {...v, 'installationFee': v['installationFee'] ?? 0});
      },
    );
    if (!ok || !mounted) return;
    final username = (res['pppoeUser'] as Map?)?['username']?.toString();
    final amount = (res['invoice'] as Map?)?['amount'];
    final notice = (res['prorata'] as Map?)?['notice']?.toString();
    final billed = amount is num
        ? ' الفاتورة ${formatCurrency(amount)} (تظهر للإدارة فقط). تُرسل بيانات الحساب بعد السداد.'
        : ' بدون فاتورة تأسيس؛ تم إرسال بيانات الحساب إلى المشترك.';
    showToast(
      context,
      '${username != null ? 'تمت الموافقة. تم إنشاء الحساب: $username.' : 'تمت الموافقة على التسجيل.'}$billed${notice != null ? ' $notice' : ''}',
    );
    Navigator.pop(context);
  }

  Future<void> _delete() async {
    final ok = await confirmAction(
      context,
      title: 'حذف طلب التسجيل؟',
      message: 'سيتم حذف بيانات تسجيل ${reg.name} نهائيًا.',
      confirmLabel: 'حذف',
      destructive: true,
    );
    if (!ok || !mounted) return;
    final done = await runAction(context, () => ApiClient.instance.delete('/api/admin/registrations/${reg.id}'), success: 'تم حذف طلب التسجيل.');
    if (done && mounted) Navigator.pop(context);
  }

  Future<void> _reject() async {
    final reason = await askReason(context, title: 'رفض التسجيل', label: 'سبب الرفض');
    if (reason == null || !mounted) return;
    setState(() => _acting = true);
    final provider = context.read<RegistrationProvider>();
    final done = await runAction(context, () => provider.reject(reg.id, reason), success: 'تم رفض طلب التسجيل.');
    if (!mounted) return;
    setState(() => _acting = false);
    if (done) Navigator.pop(context);
  }

  Future<void> _markInstalled() async {
    final ok = await confirmAction(
      context,
      title: 'تأكيد التركيب',
      message: 'هل اكتمل التركيب لـ ${reg.name} في الموقع؟',
      confirmLabel: 'تم التركيب',
    );
    if (!ok || !mounted) return;
    setState(() => _acting = true);
    final provider = context.read<RegistrationProvider>();
    final done = await runAction(context, () => provider.markInstalled(reg.id), success: 'تم تأكيد التركيب.');
    if (!mounted) return;
    setState(() => _acting = false);
    if (done) Navigator.pop(context);
  }

  Future<void> _launch(Uri uri) async {
    if (!await launchUrl(uri, mode: LaunchMode.externalApplication) && mounted) showToast(context, 'لا يوجد تطبيق لفتح هذا الرابط.');
  }

  String _wa(String phone) => yemenMobile(phone);

  List<ActionSpec> get _actions {
    if (_isPending) {
      return [
        ActionSpec('اعتماد', Icons.check_rounded, _acting ? null : _approve, kind: ActionKind.success),
        ActionSpec('رفض', Icons.close_rounded, _acting ? null : _reject, kind: ActionKind.danger),
      ];
    }
    if (reg.status == 'APPROVED') {
      return [
        ActionSpec('تأكيد التركيب', Icons.home_repair_service_rounded, _markInstalled, busy: _acting),
        ActionSpec('WhatsApp', Icons.chat_rounded, _wa(reg.phone).isEmpty ? null : () => _launch(Uri.parse('https://wa.me/${_wa(reg.phone)}')), kind: ActionKind.neutral),
      ];
    }
    return [ActionSpec('WhatsApp', Icons.chat_rounded, _wa(reg.phone).isEmpty ? null : () => _launch(Uri.parse('https://wa.me/${_wa(reg.phone)}')))];
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('تفاصيل التسجيل'),
        actions: [const GuideAction(), IconButton(tooltip: 'حذف', icon: const Icon(Icons.delete_outline_rounded), onPressed: _delete)],
      ),
      bottomNavigationBar: ActionBar(actions: _actions),
      body: ListView(
        padding: EdgeInsets.fromLTRB(Gap.page, Gap.sm, Gap.page, listBottomPadding(context)),
        children: [
          DetailHeader(
            icon: Icons.person_add_alt_1_rounded,
            tone: statusTone(reg.status),
            title: reg.name,
            subtitle: 'قُدّم الطلب ${formatDateTime(reg.createdAt)}',
            status: StatusPill.status(reg.status),
          ),
          DetailSection(
            title: 'بيانات مقدّم الطلب',
            rows: [
              InfoRow(
                'الهاتف',
                reg.phone,
                copyable: true,
                onTap: () => _launch(Uri(scheme: 'tel', path: reg.phone)),
              ),
              InfoRow('Email', reg.email, copyable: true),
              InfoRow('رقم الهوية', reg.idCardNumber, copyable: true),
              InfoRow('العنوان', reg.address),
              InfoRow(
                'الموقع',
                reg.hasLocation ? 'فتح في خرائط جوجل' : null,
                onTap: reg.hasLocation ? () => _launch(Uri.parse('https://www.google.com/maps/search/?api=1&query=${reg.latitude},${reg.longitude}')) : null,
              ),
              InfoRow('رمز الإحالة', reg.referralCode),
              InfoRow('ملاحظة', reg.notes),
            ],
          ),
          DetailSection(
            title: 'الباقة',
            rows: [
              InfoRow('الباقة', reg.profileName),
              InfoRow('السعر', reg.profilePrice != null ? '${formatCurrency(reg.profilePrice!)} / شهر' : null),
              InfoRow('السرعة', reg.profileSpeed),
              InfoRow('Area', reg.areaName ?? 'غير محدد'),
            ],
          ),
          if (!_isPending)
            DetailSection(
              title: 'النتيجة',
              rows: [
                InfoRow(
                  'حساب PPPoE',
                  reg.pppoeUsername,
                  onTap: reg.pppoeUserId == null
                      ? null
                      : () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => PppoeDetailScreen(userId: reg.pppoeUserId!))),
                ),
                InfoRow('الفاتورة', reg.invoiceNumber != null ? '${reg.invoiceNumber} · ${statusLabel(reg.invoiceStatus ?? '')}' : null),
                InfoRow('رسوم التركيب', reg.installationFee != null && reg.installationFee! > 0 ? formatCurrency(reg.installationFee!) : null),
                InfoRow('سبب الرفض', reg.rejectionReason, valueColor: context.tone(Tone.danger)),
              ],
            ),
          ProofImage(source: reg.idCardPhoto, baseUrl: ApiClient.instance.baseUrl, title: 'صورة الهوية'),
        ],
      ),
    );
  }
}
