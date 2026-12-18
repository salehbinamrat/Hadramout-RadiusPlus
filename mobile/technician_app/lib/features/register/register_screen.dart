import 'package:flutter/material.dart';

import '../../core/api/api_client.dart';
import '../../core/location/gps.dart';
import '../../core/media/photos.dart';
import '../../core/theme/app_theme.dart';
import '../../core/ui/helpers.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/state_views.dart';

/// Registers a new customer. The admin approves it before it goes live, as on the web portal.
class RegisterScreen extends StatefulWidget {
  const RegisterScreen({super.key});

  @override
  State<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends State<RegisterScreen> {
  final _key = GlobalKey<FormState>();
  final _c = {
    for (final k in ['username', 'password', 'name', 'phone', 'email', 'address', 'latitude', 'longitude', 'referralCode', 'idCardNumber', 'ipAddress', 'macAddress', 'comment', 'billingDay'])
      k: TextEditingController(),
  };
  List<Map<String, dynamic>> _profiles = const [], _routers = const [], _areas = const [];
  String? _error;
  bool _loading = true;
  bool _busy = false;
  String? _profileId, _routerId, _areaId;
  String _type = 'POSTPAID';
  String? _ktpPath;
  final List<String> _installPaths = [];

  @override
  void initState() {
    super.initState();
    _c['billingDay']!.text = '1';
    _loadForm();
  }

  @override
  void dispose() {
    for (final c in _c.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _loadForm() async {
    try {
      final res = await ApiClient.instance.get('/api/technician/form-data');
      if (!mounted) return;
      setState(() {
        _profiles = maps(res is Map ? res['profiles'] : null);
        _routers = maps(res is Map ? res['routers'] : null);
        _areas = maps(res is Map ? res['areas'] : null);
        _loading = false;
        _error = null;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  Future<void> _fillGps() async {
    await runAction(context, () async {
      final p = await readPosition();
      _c['latitude']!.text = p.latitude.toStringAsFixed(7);
      _c['longitude']!.text = p.longitude.toStringAsFixed(7);
      if (mounted) setState(() {});
    }, success: 'تم تعبئة الموقع من GPS');
  }

  Future<void> _shoot(bool ktp) async {
    final String? path;
    try {
      path = await pickPhoto();
    } on ApiException catch (e) {
      if (mounted) showToast(context, e.message);
      return;
    }
    final shot = path;
    if (shot == null || !mounted) return;
    setState(() {
      if (ktp) {
        _ktpPath = shot;
      } else {
        _installPaths.add(shot);
      }
    });
  }

  String? _required(String? v) => (v == null || v.trim().isEmpty) ? 'مطلوب' : null;

  Future<void> _submit() async {
    if (!_key.currentState!.validate()) return;
    if (_profileId == null) return showToast(context, 'اختر الباقة internet.');
    if (_ktpPath == null) return showToast(context, 'يجب التقاط صورة الهوية.');
    setState(() => _busy = true);
    final ok = await runAction(context, () async {
      final ktp = await uploadPhoto(_ktpPath!, 'idCard');
      final install = <String>[for (final p in _installPaths) await uploadPhoto(p, 'installation')];
      String v(String k) => _c[k]!.text.trim();
      final body = <String, dynamic>{
        'username': v('username'),
        'password': _c['password']!.text,
        'profileId': _profileId,
        'name': v('name'),
        'phone': v('phone'),
        'subscriptionType': _type,
        'billingDay': int.tryParse(v('billingDay')) ?? 1,
        'idCardPhoto': ktp,
        'latitude': v('latitude'),
        'longitude': v('longitude'),
        'firstInvoice': _type == 'POSTPAID' ? 'prorate' : 'full',
        if (v('email').isNotEmpty) 'email': v('email'),
        if (v('address').isNotEmpty) 'address': v('address'),
        if (v('referralCode').isNotEmpty) 'referralCode': v('referralCode'),
        if (_routerId != null) 'routerId': _routerId,
        if (_areaId != null) 'areaId': _areaId,
        if (v('ipAddress').isNotEmpty) 'ipAddress': v('ipAddress'),
        if (v('macAddress').isNotEmpty) 'macAddress': v('macAddress'),
        if (v('comment').isNotEmpty) 'comment': v('comment'),
        if (v('idCardNumber').isNotEmpty) 'idCardNumber': v('idCardNumber'),
        if (install.isNotEmpty) 'installationPhotos': install,
      };
      await ApiClient.instance.post('/api/technician/customers/create', data: body);
    }, success: 'تم تسجيل المشترك وهو بانتظار موافقة الإدارة.');
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) Navigator.of(context).pop();
  }

  Widget _field(String k, String label, {bool req = false, TextInputType? type, int lines = 1, bool obscure = false}) => Padding(
        padding: const EdgeInsets.only(bottom: Gap.md),
        child: TextFormField(
          controller: _c[k],
          keyboardType: type,
          maxLines: lines,
          obscureText: obscure,
          validator: req ? _required : null,
          decoration: InputDecoration(labelText: req ? '$label *' : label, hintText: type == TextInputType.phone ? '+967 7XX XXX XXX' : null),
        ),
      );

  Widget _drop(String label, String? value, List<Map<String, dynamic>> items, void Function(String?) onChanged, {bool req = false}) => Padding(
        padding: const EdgeInsets.only(bottom: Gap.md),
        child: DropdownButtonFormField<String>(
          initialValue: value,
          isExpanded: true,
          decoration: InputDecoration(labelText: req ? '$label *' : label),
          items: [
            if (!req) const DropdownMenuItem<String>(value: null, child: Text('-')),
            for (final i in items) DropdownMenuItem<String>(value: '${i['id']}', child: Text(str(i['name']), overflow: TextOverflow.ellipsis)),
          ],
          onChanged: onChanged,
        ),
      );

  Widget _section(String title, List<Widget> children) => Padding(
        padding: const EdgeInsets.only(bottom: Gap.lg),
        child: Card(
          child: Padding(
            padding: const EdgeInsets.all(Gap.lg),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Padding(padding: const EdgeInsets.only(bottom: Gap.md), child: Text(title, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800))),
              ...children,
            ]),
          ),
        ),
      );

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('تسجيل مشترك جديد')),
      body: SafeArea(
        child: DataStateView(
          loading: _loading,
          error: _error,
          isEmpty: false,
          emptyIcon: Icons.person_add_alt,
          emptyMessage: '',
          onRetry: _loadForm,
          child: Form(
            key: _key,
            child: ListView(
              padding: const EdgeInsets.all(Gap.page),
              children: [
                _section('الحساب', [
                _field('username', 'اسم مستخدم PPPoE', req: true),
                _field('password', 'كلمة المرور (6 أحرف على الأقل)', req: true),
                ]),
                _section('بيانات المشترك', [
                _field('name', 'الاسم الكامل', req: true),
                _field('phone', 'رقم الهاتف / واتساب (+967)', req: true, type: TextInputType.phone),
                _field('email', 'البريد الإلكتروني', type: TextInputType.emailAddress),
                _field('address', 'العنوان', lines: 2),
                Row(children: [
                  Expanded(child: _field('latitude', 'خط العرض *', req: true, type: const TextInputType.numberWithOptions(decimal: true, signed: true))),
                  const SizedBox(width: Gap.sm),
                  Expanded(child: _field('longitude', 'خط الطول *', req: true, type: const TextInputType.numberWithOptions(decimal: true, signed: true))),
                ]),
                Align(alignment: Alignment.centerLeft, child: OutlinedButton.icon(onPressed: _fillGps, icon: const Icon(Icons.my_location), label: const Text('التقاط موقع GPS'))),
                ]),
                _section('الخدمة', [
                _drop('باقة الإنترنت', _profileId, _profiles, (v) => setState(() => _profileId = v), req: true),
                _drop('الراوتر', _routerId, _routers, (v) => setState(() => _routerId = v)),
                _drop('المنطقة', _areaId, _areas, (v) => setState(() => _areaId = v)),
                SegmentedButton<String>(
                  showSelectedIcon: false,
                  segments: const [ButtonSegment(value: 'POSTPAID', label: Text('مفوتر')), ButtonSegment(value: 'PREPAID', label: Text('مسبق الدفع'))],
                  selected: {_type},
                  onSelectionChanged: (s) => setState(() => _type = s.first),
                ),
                const SizedBox(height: Gap.md),
                _field('billingDay', 'يوم الفاتورة', type: TextInputType.number),
                ]),
                _section('المستندات والصور', [
                _field('referralCode', 'رمز الإحالة'),
                _field('idCardNumber', 'رقم الهوية'),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: Icon(_ktpPath == null ? Icons.badge_outlined : Icons.check_circle, color: _ktpPath == null ? null : context.tone(Tone.success)),
                  title: const Text('صورة الهوية *'),
                  subtitle: Text(_ktpPath == null ? 'لم تُلتقط الصورة بعد' : 'تم الاستلام'),
                  trailing: TextButton(onPressed: () => _shoot(true), child: Text(_ktpPath == null ? 'التقاط صورة' : 'إعادة الالتقاط')),
                ),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.photo_camera_outlined),
                  title: const Text('صور التركيب'),
                  subtitle: Text('${_installPaths.length} صورة'),
                  trailing: TextButton(onPressed: () => _shoot(false), child: const Text('إضافة صورة')),
                ),
                ]),
                _section('المزيد', [
                _field('ipAddress', 'عنوان IP ثابت'),
                _field('macAddress', 'MAC address'),
                _field('comment', 'ملاحظة', lines: 2),
                ]),
                FilledButton(onPressed: _busy ? null : _submit, style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52)), child: Text(_busy ? 'جارٍ الإرسال...' : 'تسجيل المشترك')),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
