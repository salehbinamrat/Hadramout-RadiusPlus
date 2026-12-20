import 'package:dio/dio.dart' as dio_pkg;
import 'package:flutter/material.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show HadramoutAuthSurface, hadramoutServerConfigured, hadramoutServerLabel;
import 'package:provider/provider.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_theme.dart';
import 'auth_provider.dart';
import 'server_settings_screen.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _phone = TextEditingController();
  final _password = TextEditingController();
  final _otp = TextEditingController();
  String? _challenge;
  bool _hidePassword = true;
  // After step 1 the server has sent a WhatsApp code; the form then asks for it.
  bool _otpStep = false;
  String? _otpPhone;
  String? _error;
  String? _companyName;
  String? _companyLogo;

  @override
  void initState() {
    super.initState();
    _loadBranding();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && !hadramoutServerConfigured(ApiClient.instance.baseUrl)) _openServerSettings();
    });
  }

  @override
  void dispose() {
    _phone.dispose();
    _password.dispose();
    _otp.dispose();
    super.dispose();
  }

  /// Same public endpoint the web login uses for the operator's name/logo.
  /// Plain Dio (no session needed) and silent on failure — the login form
  /// works without it.
  Future<void> _loadBranding() async {
    try {
      final base = ApiClient.instance.baseUrl;
      if (!hadramoutServerConfigured(base)) return;
      final res = await dio_pkg.Dio(
        dio_pkg.BaseOptions(connectTimeout: const Duration(seconds: 6), receiveTimeout: const Duration(seconds: 6)),
      ).get('$base/api/public/company');
      final company = (res.data is Map) ? (res.data['company'] as Map?) : null;
      if (!mounted || company == null || ApiClient.instance.baseUrl != base) return;
      setState(() {
        _companyName = company['name']?.toString();
        final logo = company['logo']?.toString();
        _companyLogo = logo == null || logo.isEmpty ? null : (logo.startsWith('http') ? logo : '$base${logo.startsWith('/') ? '' : '/'}$logo');
      });
    } catch (_) {}
  }

  Future<void> _submit() async {
    if (!hadramoutServerConfigured(ApiClient.instance.baseUrl)) {
      await _openServerSettings();
      return;
    }
    final auth = context.read<AuthProvider>();
    if (auth.loading) return;
    setState(() => _error = null);
    try {
      if (!_otpStep) {
        final phone = _phone.text.trim();
        if (phone.length < 8) {
          setState(() => _error = 'أدخل رقم الهاتف الدولي المسجل للوكيل (مع رمز الدولة).');
          return;
        }
        if (_password.text.trim().length < 12) {
          setState(() => _error = 'أدخل كلمة مرور الموزع المكوّنة من 12 حرفًا على الأقل.');
          return;
        }
        final challenge = await auth.requestLogin(phone, _password.text);
        if (!mounted) return;
        _password.clear();
        if (challenge != null) {
          _challenge = challenge;
          setState(() {
            _otpStep = true;
            _otpPhone = phone;
          });
        }
      } else {
        final code = _otp.text.trim();
        if (code.length != 6) {
          setState(() => _error = 'أدخل رمز التحقق المرسل عبر واتساب.');
          return;
        }
        await auth.verifyOtp(_otpPhone!, code, _challenge!);
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'تعذر تسجيل الدخول. تحقق من عنوان الخادم والشبكة.');
    }
  }

  Future<void> _openServerSettings() async {
    final changed = await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ServerSettingsScreen()));
    if (!mounted) return;
    setState(() {
      if (changed == true) {
        _companyName = null;
        _companyLogo = null;
        _error = null;
        _otpStep = false;
        _otpPhone = null;
        _challenge = null;
        _hidePassword = true;
        _password.clear();
        _otp.clear();
        _phone.clear();
      }
    });
    if (changed == true) _loadBranding();
  }

  @override
  Widget build(BuildContext context) => HadramoutAuthSurface(child: Builder(builder: _buildForm));

  Widget _buildForm(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    final muted = context.colors.onSurfaceVariant;
    final compact = MediaQuery.of(context).viewInsets.bottom > 0;
    const onBrand = Colors.white;

    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(
        bottom: false,
        child: Column(
          children: [
            Padding(
              padding: EdgeInsets.fromLTRB(Gap.xl, compact ? Gap.lg : 40, Gap.xl, compact ? Gap.lg : 40),
              child: Row(
                children: [
                  Container(
                    width: compact ? 48 : 60,
                    height: compact ? 48 : 60,
                    padding: const EdgeInsets.all(Gap.sm),
                    decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(AppTheme.radiusCard)),
                    child: _companyLogo != null
                        ? Image.network(_companyLogo!, fit: BoxFit.contain, errorBuilder: (_, __, ___) => const _BrandMark())
                        : const _BrandMark(),
                  ),
                  const SizedBox(width: Gap.md),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          _companyName ?? 'حضرموت راديوس — الموزعين',
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(color: onBrand, fontSize: 17, fontWeight: FontWeight.w800, height: 1.2),
                        ),
                        const SizedBox(height: 2),
                        Text('بوابة الموزعين', style: TextStyle(color: onBrand.withValues(alpha: 0.9), fontSize: 13)),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              child: Container(
                width: double.infinity,
                decoration: BoxDecoration(
                  color: Theme.of(context).colorScheme.surface,
                  borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
                ),
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(Gap.xl, 32, Gap.xl, Gap.xl),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(_otpStep ? 'رمز التحقق' : 'تسجيل الدخول', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
                      const SizedBox(height: 6),
                      Text(_otpStep ? 'أُرسل رمز من 6 أرقام إلى واتساب: $_otpPhone.' : 'أدخل رقم الهاتف المسجّل مع رمز الدولة ‎+967 وكلمة مرور الموزع.', style: TextStyle(color: muted, fontSize: 14)),
                      const SizedBox(height: Gap.xl),
                      if (!hadramoutServerConfigured(ApiClient.instance.baseUrl)) ...[
                        const Text('لم يتم إعداد الخادم. أدخل عنوان خادم حضرموت راديوس واختبر الاتصال أولاً.'),
                        const SizedBox(height: Gap.md),
                      ],
                      if (_error != null) ...[
                        Container(
                          padding: const EdgeInsets.all(Gap.md),
                          decoration: BoxDecoration(
                            color: context.tone(Tone.danger).withValues(alpha: 0.10),
                            borderRadius: BorderRadius.circular(AppTheme.radiusControl),
                          ),
                          child: Row(
                            children: [
                              Icon(Icons.error_outline_rounded, size: 18, color: context.tone(Tone.danger)),
                              const SizedBox(width: Gap.sm),
                              Expanded(
                                child: Text(
                                  _error!,
                                  style: TextStyle(color: context.tone(Tone.danger), fontSize: 13, fontWeight: FontWeight.w600),
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: Gap.lg),
                      ],
                      if (!_otpStep) ...[
                        TextField(
                          controller: _phone,
                          textDirection: TextDirection.ltr,
                          keyboardType: TextInputType.phone,
                          textInputAction: TextInputAction.next,
                          autofillHints: const [AutofillHints.username],
                          decoration: const InputDecoration(labelText: 'رقم الهاتف', hintText: '+967 7XX XXX XXX', prefixIcon: Icon(Icons.phone_outlined)),
                        ),
                        const SizedBox(height: Gap.md),
                        TextField(
                          controller: _password,
                          obscureText: _hidePassword,
                          enableSuggestions: false,
                          autocorrect: false,
                          autofillHints: const [AutofillHints.password],
                          textInputAction: TextInputAction.done,
                          onSubmitted: (_) => _submit(),
                          decoration: InputDecoration(
                            labelText: 'كلمة المرور',
                            prefixIcon: const Icon(Icons.lock_outline),
                            suffixIcon: IconButton(
                              tooltip: _hidePassword ? 'إظهار كلمة المرور' : 'إخفاء كلمة المرور',
                              icon: Icon(_hidePassword ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                              onPressed: () => setState(() => _hidePassword = !_hidePassword),
                            ),
                          ),
                        ),
                      ] else ...[
                        TextField(
                          controller: _otp,
                          textDirection: TextDirection.ltr,
                          keyboardType: TextInputType.number,
                          autofocus: true,
                          maxLength: 6,
                          textInputAction: TextInputAction.done,
                          onSubmitted: (_) => auth.loading ? null : _submit(),
                          decoration: const InputDecoration(labelText: 'رمز التحقق', counterText: '', prefixIcon: Icon(Icons.password_rounded)),
                        ),
                        Align(
                          alignment: AlignmentDirectional.centerStart,
                          child: TextButton(
                            onPressed: auth.loading
                                ? null
                                : () => setState(() {
                                      _otpStep = false;
                                      _challenge = null;
                                      _otpPhone = null;
                                      _hidePassword = true;
                                      _otp.clear();
                                      _error = null;
                                    }),
                            child: const Text('العودة لإعادة تسجيل الدخول'),
                          ),
                        ),
                      ],
                      const SizedBox(height: Gap.xl),
                      FilledButton(
                        onPressed: auth.loading ? null : _submit,
                        child: auth.loading ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Text(_otpStep ? 'تحقق' : 'تسجيل الدخول'),
                      ),
                      const SizedBox(height: Gap.lg),
                      Center(
                        child: TextButton.icon(
                          onPressed: auth.loading ? null : _openServerSettings,
                          style: TextButton.styleFrom(foregroundColor: muted),
                          icon: const Icon(Icons.dns_outlined, size: 18),
                          label: Text(hadramoutServerLabel(ApiClient.instance.baseUrl)),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Default Hadramout mark while the operator logo is unavailable.
class _BrandMark extends StatelessWidget {
  const _BrandMark();

  @override
  Widget build(BuildContext context) {
    return Image.asset('assets/icon/icon.png', fit: BoxFit.contain);
  }
}
