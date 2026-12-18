import 'package:flutter/material.dart';

import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/guides/guides.dart';

/// Push broadcast to customers (fans out to both web push and the customer
/// app's FCM tokens on the backend), with the same targeting the web push
/// page offers and the send history below.
class PushBroadcastScreen extends StatefulWidget {
  const PushBroadcastScreen({super.key});

  @override
  State<PushBroadcastScreen> createState() => _PushBroadcastScreenState();
}

class _PushBroadcastScreenState extends State<PushBroadcastScreen> {
  final _title = TextEditingController();
  final _message = TextEditingController();
  String _role = 'customer';
  String _target = 'all';
  final Set<String> _areaIds = {};
  bool _sending = false;

  Map<String, dynamic>? _stats;
  List<Map<String, dynamic>> _areas = [];
  List<Map<String, dynamic>> _history = [];

  static const _roles = [('customer', 'المشترك'), ('technician', 'الفني'), ('agent', 'الوكيل'), ('admin', 'المدير')];
  static const _roleLabels = {'customer': 'المشتركين', 'technician': 'جميع الفنيين', 'agent': 'جميع الوكلاء', 'admin': 'جميع المدراء'};
  static const _targets = [('all', 'الكل'), ('active', 'المشتركون النشطون'), ('expired', 'منتهي الصلاحية'), ('area', 'حسب المنطقة')];
  static const _targetLabels = {
    'all': 'جميع المشتركين',
    'active': 'المشتركين النشطين',
    'expired': 'المشتركين المنتهية اشتراكاتهم',
    'area': 'منطقة محددة',
    'selected': 'مشتركون محددون',
  };

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _title.dispose();
    _message.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final results = await Future.wait([
        ApiClient.instance.get('/api/admin/push-notifications', query: {'action': 'stats'}),
        ApiClient.instance.get('/api/admin/push-notifications', query: {'limit': 10}),
      ]);
      _stats = mapOf(results[0] as Map<String, dynamic>?, 'stats');
      _areas = ((_stats?['areas'] as List?) ?? []).map((e) => (e as Map).cast<String, dynamic>()).toList();
      _history = (((results[1] as Map?)?['broadcasts'] as List?) ?? []).map((e) => (e as Map).cast<String, dynamic>()).toList();
    } on ApiException catch (_) {
      // The compose form works without stats/history.
    }
    if (mounted) setState(() {});
  }

  Future<void> _send() async {
    final title = _title.text.trim();
    final message = _message.text.trim();
    if (title.isEmpty || message.isEmpty) {
      showToast(context, 'أدخل العنوان ونص الرسالة أولاً.');
      return;
    }
    final customers = _role == 'customer';
    if (customers && _target == 'area' && _areaIds.isEmpty) {
      showToast(context, 'اختر منطقة واحدة على الأقل.');
      return;
    }
    final audience = !customers
        ? _roleLabels[_role]!
        : _target == 'area'
        ? '${_areaIds.length} مناطق محددة'
        : _targetLabels[_target]!.toLowerCase();
    final ok = await confirmAction(
      context,
      title: 'إرسال إشعار؟',
      message: 'سيتم إرسال "$title" إلى $audience المثبتين للتطبيق أو المفعلين لإشعارات الويب. لا يمكن التراجع.',
      confirmLabel: 'إرسال',
    );
    if (!ok || !mounted) return;
    setState(() => _sending = true);
    String? resultMessage;
    final done = await runAction(context, () async {
      final res = await ApiClient.instance.post(
        '/api/admin/push-notifications',
        data: {
          'title': title,
          'message': message,
          'recipientRole': _role,
          // Staff and agents are always sent to as a whole group, like the web.
          'targetType': customers ? _target : 'all',
          if (customers && _target == 'area') 'targetIds': _areaIds.toList(),
        },
      );
      resultMessage = res is Map ? res['message']?.toString() : null;
    });
    if (!mounted) return;
    setState(() => _sending = false);
    if (done) {
      showToast(context, resultMessage ?? 'تم إرسال الإشعار.');
      _title.clear();
      _message.clear();
      _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final reach = _stats == null ? null : numOf(_stats, 'customersReachable');
    return Scaffold(
      appBar: AppBar(title: const Text('إرسال إشعار جماعي'), actions: const [GuideAction()]),
      bottomNavigationBar: ActionBar(actions: [ActionSpec('إرسال إشعار', Icons.send_rounded, _send, busy: _sending)]),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: EdgeInsets.fromLTRB(Gap.page, Gap.sm, Gap.page, listBottomPadding(context)),
          children: [
            if (reach != null)
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(Gap.lg),
                  child: Row(
                    children: [
                      RoleIconTile(icon: Icons.campaign_rounded, color: context.colors.primary),
                      const SizedBox(width: Gap.md),
                      Expanded(
                        child: LabeledFigure(
                          label: 'المشتركون المؤهلون لاستلام الإشعارات',
                          value: '$reach من ${numOf(_stats, 'totalUsers')} نشط',
                          valueSize: 16,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            const SizedBox(height: Gap.lg),
            const SectionHeader('المستلمون'),
            Wrap(
              spacing: Gap.sm,
              runSpacing: Gap.sm,
              children: [
                for (final (value, label) in _roles)
                  ChoiceChip(
                    label: Text(
                      label,
                      style: TextStyle(color: _role == value ? onColor(context.colors.primary) : context.colors.onSurface, fontWeight: FontWeight.w600),
                    ),
                    selected: _role == value,
                    onSelected: (_) => setState(() => _role = value),
                  ),
              ],
            ),
            if (_role == 'customer') ...[
            const SizedBox(height: Gap.lg),
            const SectionHeader('المشترك المستهدف'),
            Wrap(
              spacing: Gap.sm,
              runSpacing: Gap.sm,
              children: [
                for (final (value, label) in _targets)
                  ChoiceChip(
                    label: Text(
                      label,
                      style: TextStyle(color: _target == value ? onColor(context.colors.primary) : context.colors.onSurface, fontWeight: FontWeight.w600),
                    ),
                    selected: _target == value,
                    onSelected: (_) => setState(() => _target = value),
                  ),
              ],
            ),
            ],
            if (_role == 'customer' && _target == 'area') ...[
              const SizedBox(height: Gap.md),
              if (_areas.isEmpty)
                Text('لا يوجد area.', style: TextStyle(color: context.colors.onSurfaceVariant))
              else
                Wrap(
                  spacing: Gap.sm,
                  runSpacing: Gap.sm,
                  children: [
                    for (final a in _areas)
                      FilterChip(
                        label: Text(
                          str(a, 'name') ?? '-',
                          style: TextStyle(
                            fontWeight: FontWeight.w600,
                            color: _areaIds.contains(a['id']) ? onColor(context.colors.primary) : context.colors.onSurface,
                          ),
                        ),
                        selected: _areaIds.contains(a['id']),
                        showCheckmark: true,
                        checkmarkColor: onColor(context.colors.primary),
                        onSelected: (on) => setState(() => on ? _areaIds.add(a['id'].toString()) : _areaIds.remove(a['id'])),
                      ),
                  ],
                ),
            ],
            const SizedBox(height: Gap.xl),
            const SectionHeader('الرسائل'),
            TextField(
              controller: _title,
              maxLength: 60,
              decoration: const InputDecoration(labelText: 'العنوان', hintText: 'مثال: صيانة للشبكة الليلة'),
            ),
            const SizedBox(height: Gap.sm),
            TextField(
              controller: _message,
              maxLines: 4,
              maxLength: 200,
              decoration: const InputDecoration(labelText: 'نص الرسالة', alignLabelWithHint: true),
            ),
            if (_history.isNotEmpty) ...[
              const SizedBox(height: Gap.lg),
              const SectionHeader('سجل الإرسال'),
              for (final h in _history)
                Padding(
                  padding: const EdgeInsets.only(bottom: Gap.sm),
                  child: EntityTile(
                    icon: Icons.campaign_rounded,
                    tone: Tone.primary,
                    title: str(h, 'title') ?? '-',
                    subtitle: str(h, 'body'),
                    meta: [
                      _targetLabels[str(h, 'targetType')] ?? str(h, 'targetType'),
                      'تم إرسال ${numOf(h, 'sentCount')}',
                      if (numOf(h, 'failedCount') > 0) 'فشل ${numOf(h, 'failedCount')}',
                      formatDateTimeOrNull(dateOf(h, 'createdAt')),
                    ].whereType<String>().join(' · '),
                  ),
                ),
            ],
          ],
        ),
      ),
    );
  }
}
