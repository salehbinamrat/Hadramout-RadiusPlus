import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show yemenMobile;
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/detail.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/widgets/state_views.dart';
import '../auth/auth_provider.dart';
import 'subscriber_billing.dart';
import 'subscriber_password.dart';
import '../../models/pppoe_user.dart';
import '../invoices/invoice_detail_screen.dart';
import 'online_status.dart';
import 'pppoe_user_form.dart';
import '../../core/guides/guides.dart';

/// Mirrors the web panel's customer detail (admin/pppoe/users/[id]): full
/// field set, active session, invoice history and session history, plus the
/// status / billing actions staff take from there.
class PppoeDetailScreen extends StatelessWidget {
  const PppoeDetailScreen({super.key, required this.userId, this.onClose});
  final String userId;

  /// Diisi saat tampil sebagai panel detail di tablet; menggantikan pop route.
  final VoidCallback? onClose;

  @override
  Widget build(BuildContext context) {
    final account = context.watch<AuthProvider>().user;
    // A different session or tablet selection must discard the entire old detail.
    return _Detail(key: ValueKey((account, userId)), userId: userId, onClose: onClose);
  }
}

class _Detail extends StatefulWidget {
  const _Detail({super.key, required this.userId, this.onClose});
  final String userId;
  final VoidCallback? onClose;

  @override
  State<_Detail> createState() => _PppoeDetailScreenState();
}

class _PppoeDetailScreenState extends State<_Detail> {
  PppoeUser? _user;
  Map<String, dynamic>? _raw;
  Map<String, dynamic>? _activeSession;
  SubscriberBilling? _billing;
  String? _billingError;
  String? _sessionsError;
  bool _sessionsLoading = false;
  int _version = 0;
  List<Map<String, dynamic>> _sessions = [];
  bool _loading = true;
  bool _acting = false;
  String? _error;

  bool get _hasUnpaid => (_billing?.unpaidAmount ?? 0) > 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (!mounted) return;
    final version = ++_version;
    setState(() {
      _loading = _user == null;
      _billing = null;
      _billingError = null;
      _sessionsError = null;
      _sessionsLoading = true;
      _sessions = [];
      _error = null;
    });
    try {
      final res = await ApiClient.instance.get('/api/pppoe/users/${widget.userId}');
      if (!mounted || version != _version) return;
      if (res is! Map || res['user'] is! Map || res['user']['id'] != widget.userId) {
        throw ApiException('تعذر التحقق من بيانات المشترك.');
      }
      final raw = Map<String, dynamic>.from(res['user'] as Map)
        ..remove('password')
        ..remove('fcmTokens')
        ..remove('idCardNumber')
        ..remove('idCardPhoto')
        ..remove('installationPhotos');
      final user = PppoeUser.fromJson(raw);
      final active = (res['activeSession'] as Map?)?.cast<String, dynamic>();
      setState(() {
        _raw = raw;
        _user = user;
        _activeSession = active;
        _loading = false;
      });
      await Future.wait([_loadInvoices(version), _loadSessions(version), _loadOnline(version, user)]);
    } catch (e) {
      if (!mounted || version != _version) return;
      setState(() {
        _user = null;
        _raw = null;
        _error = e is ApiException ? e.message : 'تعذر تحميل المشترك.';
        _loading = false;
      });
    }
  }

  Future<void> _loadOnline(int version, PppoeUser user) async {
    try {
      final online = _activeSession == null ? await fetchOnlineUsernames([user.username]) : {user.username};
      if (mounted && version == _version && online != null) {
        setState(() => user.isOnline = user.status != 'stop' && online.contains(user.username));
      }
    } catch (_) {
      // Keep the account response if the live session lookup is unavailable.
    }
  }

  Future<void> _loadInvoices(int version) async {
    if (context.read<AuthProvider>().user?.can('invoices.view') != true) return;
    try {
      final res = await ApiClient.instance.get('/api/pppoe/users/${widget.userId}/billing');
      if (!mounted || version != _version) return;
      final billing = SubscriberBilling.fromJson(res, widget.userId);
      setState(() => _billing = billing);
    } catch (_) {
      if (mounted && version == _version) {
        setState(() => _billingError = 'تعذّر تحميل الفواتير. المديونية غير متاحة حاليًا.');
      }
    }
  }

  Future<void> _loadSessions(int version) async {
    try {
      final res = await ApiClient.instance.get('/api/pppoe/users/${widget.userId}/activity', query: {'type': 'sessions', 'limit': 10});
      if (!mounted || version != _version) return;
      if (res is! Map || res['success'] == false || res['data'] is! List) throw ApiException('تعذّر تحميل الجلسات.');
      final rows = (res['data'] as List).map((e) => (e as Map).cast<String, dynamic>()).toList();
      setState(() => _sessions = rows);
    } catch (_) {
      if (mounted && version == _version) setState(() => _sessionsError = 'تعذّر تحميل سجل الجلسات.');
    } finally {
      if (mounted && version == _version) setState(() => _sessionsLoading = false);
    }
  }

  Future<void> _changeStatus(String status) async {
    final account = context.read<AuthProvider>().user;
    if (account == null || !account.can('customers.edit')) return;
    final u = _user!;
    final copy = {
      'active': ('تفعيل المشترك', 'ستتم استعادة اتصال ${u.name} إلى الباقة الاعتيادية.', false),
      'isolated': ('عزل المشترك', 'سيتم تقييد اتصال ${u.name} إلى باقة العزل حتى سداد الفاتورة.', true),
      'blocked': ('حظر المشترك', 'سيُحظر حساب ${u.name} ويُطلب فصل جلسته النشطة.', true),
      'stop': ('إيقاف الخدمة', 'سيتم إيقاف خدمة ${u.name} بالكامل وتعطيل حساب PPPoE.', true),
    }[status]!;
    final ok = await confirmAction(context, title: copy.$1, message: copy.$2, confirmLabel: 'نعم، متابعة', destructive: copy.$3);
    if (!ok || !mounted || !identical(account, context.read<AuthProvider>().user) ||
        !account.can('customers.edit') || !identical(u, _user)) {
      return;
    }
    setState(() => _acting = true);
    try {
      final res = await ApiClient.instance.put('/api/pppoe/users/status', data: {'userId': widget.userId, 'status': status});
      if (!mounted) return;
      final saved = res is Map ? res['user'] : null;
      if (res is! Map || res['success'] != true || saved is! Map || saved['id'] != widget.userId || saved['status'] != status) {
        throw ApiException('لم يؤكّد الخادم التغيير.');
      }
      final coa = res['coa'];
      final detail = coa is Map && coa['success'] == true ? 'وصل تأكيد فصل جلسة.' : 'لم يصل تأكيد فصل. راجع الجلسات.';
      showToast(context, 'حُفظت الحالة ${statusLabel(status)}. $detail');
    } on ApiException catch (e) {
      if (mounted) showToast(context, e.message);
    } finally {
      if (mounted) {
        setState(() => _acting = false);
        await _load();
      }
    }
  }

  Future<void> _markPaid() async {
    final billing = _billing;
    if (billing == null || !_hasUnpaid || _acting) return;
    final ok = await confirmAction(
      context,
      title: 'تأكيد التحصيل النقدي',
      message: 'هل استلمت ${formatCurrency(billing.unpaidAmount)} لتسوية جميع الفواتير المستحقة وعددها ${billing.unpaidCount}؟ أقدمها ${billing.oldest!.invoiceNumber}.',
      confirmLabel: 'تأكيد التحصيل',
    );
    if (!ok || !mounted || _billing != billing) return;
    setState(() => _acting = true);
    try {
      final result = await ApiClient.instance.post('/api/pppoe/users/${widget.userId}/mark-paid', data: billing.confirmation());
      if (!mounted) return;
      if (!billing.acknowledged(result)) throw ApiException('لم يؤكد الخادم التسوية.');
      showToast(context, 'سُدّدت ${billing.unpaidCount} فاتورة بمبلغ ${formatCurrency(billing.unpaidAmount)}.');
    } catch (_) {
      if (mounted) showToast(context, 'تعذر تأكيد التحصيل. راجع حالة الفواتير قبل أي إعادة.');
    } finally {
      if (mounted) {
        setState(() => _acting = false);
        await _load();
      }
    }
  }

  Future<void> _sendInvoiceReminder() async {
    final oldest = _billing?.oldest;
    if (oldest == null) return;
    await sendNotice(context, [widget.userId], reminderId: oldest.id, reminderNumber: oldest.invoiceNumber);
  }

  PopupMenuItem<String> _item(String value, IconData icon, String label, {bool danger = false}) {
    final c = danger ? context.tone(Tone.danger) : null;
    return PopupMenuItem(
      value: value,
      child: ListTile(
        leading: Icon(icon, color: c),
        title: Text(label, style: TextStyle(color: c)),
      ),
    );
  }

  /// Reloads after an action that reported success.
  Future<void> _after(Future<bool> action) async {
    if (await action && mounted) _load();
  }

  Future<void> _edit() async {
    if (_acting) return;
    setState(() => _acting = true);
    try {
      await _after(openEditCustomer(context, widget.userId));
    } finally {
      if (mounted) setState(() => _acting = false);
    }
  }

  Future<void> _onMenu(String v) async {
    final raw = _raw!;
    switch (v) {
      case 'remind':
        return _sendInvoiceReminder();
      case 'extend':
        return _after(extendCustomer(context, raw));
      case 'topup':
        return _after(topUpCustomer(context, raw));
      case 'promise':
        return _after(promiseToPay(context, raw));
      case 'cancelPromise':
        return _after(cancelPromise(context, raw));
      case 'addons':
        await CustomerAddonsSheet.open(context, widget.userId);
        return _load();
      case 'sync':
        return _after(runAction(context, () => ApiClient.instance.post('/api/pppoe/users/${widget.userId}/sync-radius'), success: 'تمت المزامنة مع RADIUS.'));
      case 'notify':
        await sendCustomerNotice(context, raw);
        return;
      case 'delete':
        if (await deleteCustomer(context, raw) && mounted) {
          final close = widget.onClose;
          if (close != null) {
            close();
          } else {
            Navigator.of(context).pop(true);
          }
        }
        return;
      default:
        return _changeStatus(v);
    }
  }

  Future<void> _launch(Uri uri) async {
    if (!await launchUrl(uri, mode: LaunchMode.externalApplication) && mounted) {
      showToast(context, 'لا يوجد تطبيق لفتح هذا الرابط.');
    }
  }

  String _waNumber(String phone) => yemenMobile(phone);

  @override
  Widget build(BuildContext context) {
    final u = _user;
    final account = context.watch<AuthProvider>().user;
    final canNotify = account?.can('notifications.manage') == true;
    final canEdit = account?.can('customers.edit') == true;
    return Scaffold(
      appBar: AppBar(
        automaticallyImplyLeading: widget.onClose == null,
        title: const Text('تفاصيل المشترك'),
        actions: [
          const GuideAction(),
          if (u != null && canEdit)
            IconButton(tooltip: 'تعديل المشترك', icon: const Icon(Icons.edit_rounded), onPressed: _acting ? null : _edit),
          if (u != null)
            PopupMenuButton<String>(
              tooltip: 'إجراءات أخرى',
              enabled: !_acting,
              onSelected: _onMenu,
              itemBuilder: (_) => [
                if (canEdit) ...[
                  if (u.status != 'active') _item('active', Icons.play_circle_outline_rounded, 'تفعيل'),
                  if (u.status != 'isolated') _item('isolated', Icons.pause_circle_outline_rounded, 'معزول'),
                  if (u.status != 'blocked') _item('blocked', Icons.block_rounded, 'حظر'),
                  if (u.status != 'stop') _item('stop', Icons.stop_circle_outlined, 'إيقاف الخدمة'),
                  const PopupMenuDivider(),
                  if (account?.can('invoices.edit') == true) _item('extend', Icons.update_rounded, 'تجديد'),
                  _item('topup', Icons.account_balance_wallet_rounded, 'شحن الرصيد'),
                  _item('promise', Icons.event_available_rounded, 'وعد بالسداد'),
                  _item('cancelPromise', Icons.event_busy_rounded, 'إلغاء وعد السداد'),
                  _item('sync', Icons.sync_rounded, 'مزامنة مع RADIUS'),
                  const PopupMenuDivider(),
                ],
                _item('addons', Icons.extension_rounded, 'Add-on'),
                if (_hasUnpaid && canNotify && account?.can('invoices.view') == true) _item('remind', Icons.send_outlined, 'إرسال تفاصيل الفاتورة'),
                if (canNotify) _item('notify', Icons.campaign_outlined, 'إرسال إشعار'),
                if (account?.isSuperAdmin == true) ...[
                  const PopupMenuDivider(),
                  _item('delete', Icons.delete_outline_rounded, 'حذف المشترك', danger: true),
                ],
              ],
            ),
        ],
      ),
      bottomNavigationBar: u == null
          ? null
          : ActionBar(
              actions: [
                if (_hasUnpaid && account?.can('invoices.view') == true && account?.can('invoices.edit') == true) ...[
                  ActionSpec('تعيين كمدفوعة', Icons.payments_rounded, _markPaid, kind: ActionKind.success, busy: _acting),
                  ActionSpec('WhatsApp', Icons.chat_rounded, _waNumber(u.phone).isEmpty ? null : () => _launch(Uri.parse('https://wa.me/${_waNumber(u.phone)}')), kind: ActionKind.neutral),
                ] else ...[
                  ActionSpec('WhatsApp', Icons.chat_rounded, _waNumber(u.phone).isEmpty ? null : () => _launch(Uri.parse('https://wa.me/${_waNumber(u.phone)}'))),
                  ActionSpec(
                    'الهاتف',
                    Icons.call_rounded,
                    u.phone.trim().isEmpty ? null : () => _launch(Uri(scheme: 'tel', path: u.phone)),
                    kind: ActionKind.neutral,
                  ),
                ],
              ],
            ),
      body: DataStateView(
        loading: _loading,
        error: u == null ? _error : null,
        onRetry: _load,
        isEmpty: false,
        emptyIcon: Icons.person_outline,
        emptyMessage: '',
        child: u == null ? const SizedBox.shrink() : _content(u),
      ),
    );
  }

  Widget _content(PppoeUser u) {
    final billing = _billing;
    final canView = context.watch<AuthProvider>().user?.can('invoices.view') == true;
    final unpaidTotal = canView ? billing?.unpaidAmount ?? 0 : 0;
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: EdgeInsets.fromLTRB(Gap.page, Gap.sm, Gap.page, listBottomPadding(context)),
        children: [
          DetailHeader(
            icon: Icons.person_rounded,
            tone: statusTone(u.status),
            title: u.name,
            subtitle: [u.customerId, u.username].whereType<String>().join(' · '),
            status: Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                StatusPill.status(u.status),
                const SizedBox(height: 6),
                StatusPill(label: u.isOnline ? 'Online' : 'Offline', tone: u.isOnline ? Tone.success : Tone.neutral),
              ],
            ),
            figureLabel: unpaidTotal > 0 ? 'المستحق (${billing?.unpaidCount})' : null,
            figure: unpaidTotal > 0 ? formatCurrency(unpaidTotal) : null,
          ),
          DetailSection(
            title: 'حساب PPPoE',
            trailing: _acting ? null : SubscriberPassword.forAccount(context, u.id, _version),
            rows: [
              InfoRow('Username', u.username, copyable: true),
              InfoRow('الباقة', u.profilePrice != null ? '${u.profileName ?? '-'} · ${formatCurrency(u.profilePrice!)}' : u.profileName),
              InfoRow('النوع', u.subscriptionType == 'PREPAID' ? 'مسبق الدفع' : (u.subscriptionType == 'POSTPAID' ? 'آجل الدفع' : u.subscriptionType)),
              InfoRow('يوم الفاتورة', u.subscriptionType == 'POSTPAID' && u.billingDay != null ? 'يوم ${u.billingDay} من كل شهر' : null),
              InfoRow('قاعدة تاريخ العزل', u.subscriptionType != 'POSTPAID' ? null : (u.postpaidIsolirMode == 'PAYMENT_DATE' ? 'تاريخ الدفع' : 'تاريخ الفاتورة')),
              InfoRow('تاريخ الاستحقاق', formatDateOrNull(u.expiredAt)),
              InfoRow('الرصيد', u.balance != null && u.balance! > 0 ? formatCurrency(u.balance!) : null),
            ],
          ),
          DetailSection(
            title: 'جهة الاتصال',
            rows: [
              InfoRow(
                'الهاتف',
                u.phone,
                copyable: true,
                onTap: u.phone.trim().isEmpty ? null : () => _launch(Uri(scheme: 'tel', path: u.phone)),
              ),
              InfoRow('Email', u.email, copyable: true),
              InfoRow('العنوان', u.address),
              InfoRow(
                'الموقع',
                u.hasLocation ? 'فتح في خرائط جوجل' : null,
                onTap: u.hasLocation ? () => _launch(Uri.parse('https://www.google.com/maps/search/?api=1&query=${u.latitude},${u.longitude}')) : null,
              ),
            ],
          ),
          DetailSection(
            title: 'الشبكة',
            rows: [
              InfoRow('Area', u.areaName),
              InfoRow('فني التركيب', u.installerName == null ? null : (u.installerActive ? u.installerName : '${u.installerName} (غير نشط)')),
              InfoRow('Router', u.routerName),
              InfoRow('ODP', u.odp),
              InfoRow('عنوان IP ثابت', u.ipAddress, copyable: true),
              InfoRow('MAC Address', u.macAddress, copyable: true),
              InfoRow('تاريخ التسجيل', formatDateOrNull(u.createdAt)),
              InfoRow('تاريخ التركيب', formatDateOrNull(u.installDate)),
              InfoRow('ملاحظة', u.comment),
            ],
          ),
          if (_activeSession != null)
            DetailSection(
              title: 'جلسة نشطة',
              rows: [
                InfoRow('IP نشط', str(_activeSession, 'framedipaddress'), copyable: true),
                InfoRow('MAC Client', str(_activeSession, 'callingstationid')),
                InfoRow('NAS', str(_activeSession, 'nasipaddress')),
                InfoRow('البدء', formatDateTimeOrNull(dateOf(_activeSession, 'acctstarttime'))),
              ],
            ),
          const SizedBox(height: Gap.lg),
          if (canView) ...[
            SectionHeader('سجل الفواتير'),
            if (_billingError != null)
              _retry(_billingError!)
            else if (billing == null)
              const LinearProgressIndicator()
            else if (billing.total == 0)
              _emptyNote('لا توجد فواتير لهذا المشترك.')
            else ...[
              if (billing.oldest != null)
                _emptyNote('أقدم استحقاق ${billing.oldest!.invoiceNumber}، إجمالي الفواتير ${billing.total}، المعروض ${billing.invoices.length}.'),
              ...billing.invoices.map(
                (inv) => Padding(
                  padding: const EdgeInsets.only(bottom: Gap.sm),
                  child: EntityTile(
                    icon: Icons.receipt_long_rounded,
                    tone: statusTone(inv.status),
                    title: inv.invoiceNumber,
                    subtitle: inv.isPaid && inv.paidAt != null ? 'تم السداد ${formatDate(inv.paidAt!)}' : 'الاستحقاق ${formatDate(inv.dueDate)}',
                    trailing: AmountTrailing(amount: formatCurrency(inv.amount), pill: StatusPill.status(inv.status)),
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => InvoiceDetailScreen(invoice: inv)));
                      _load();
                    },
                  ),
                ),
              ),
            ],
          ],
          const SizedBox(height: Gap.lg),
          SectionHeader('سجل الجلسات'),
          if (_sessionsLoading)
            const LinearProgressIndicator()
          else if (_sessionsError != null)
            _retry(_sessionsError!)
          else if (_sessions.isEmpty)
            _emptyNote('لا يوجد سجل جلسات.')
          else
            Card(
              child: Column(
                children: [
                  for (var i = 0; i < _sessions.length; i++) ...[
                    if (i > 0) const Divider(indent: Gap.lg, endIndent: Gap.lg),
                    _SessionRow(session: _sessions[i]),
                  ],
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _retry(String text) => Column(
    children: [
      Text(text, style: TextStyle(color: context.colors.error)),
      TextButton.icon(icon: const Icon(Icons.refresh), label: const Text('إعادة المحاولة'), onPressed: _load),
    ],
  );

  Widget _emptyNote(String text) => Card(
    child: Padding(
      padding: const EdgeInsets.all(Gap.lg),
      child: Text(text, style: TextStyle(color: context.colors.onSurfaceVariant, fontSize: 13)),
    ),
  );
}

class _SessionRow extends StatelessWidget {
  const _SessionRow({required this.session});
  final Map<String, dynamic> session;

  @override
  Widget build(BuildContext context) {
    final online = session['isOnline'] == true;
    final start = dateOf(session, 'startTime');
    final stop = dateOf(session, 'stopTime');
    final muted = context.colors.onSurfaceVariant;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: Gap.lg, vertical: Gap.md),
      child: Row(
        children: [
          Icon(online ? Icons.circle : Icons.circle_outlined, size: 10, color: online ? context.tone(Tone.success) : muted),
          const SizedBox(width: Gap.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(start != null ? formatDateTime(start) : '-', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                const SizedBox(height: 2),
                Text(
                  online ? 'متصل حاليًا' : '${str(session, 'durationFormatted') ?? '-'}${stop != null ? ' · انتهت ${formatDateTime(stop)}' : ''}',
                  style: TextStyle(fontSize: 11.5, color: muted),
                ),
              ],
            ),
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(str(session, 'total') ?? '-', style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
              Text('↓${str(session, 'download') ?? '-'}', style: TextStyle(fontSize: 11, color: muted)),
            ],
          ),
        ],
      ),
    );
  }
}
