import 'package:flutter/material.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show HadramoutAuthSurface, hadramoutServerConfigured, hadramoutServerLabel;
import 'package:provider/provider.dart';
import '../../core/api/api_client.dart';
import '../../core/company/company_logo.dart';
import '../../core/company/company_provider.dart';
import '../../core/theme/app_theme.dart';
import 'auth_provider.dart';
import 'server_settings_screen.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _identifierController = TextEditingController();
  final _passwordController = TextEditingController();
  bool _passwordMode = false;
  bool _showPassword = false;
  String? _errorText;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && !hadramoutServerConfigured(ApiClient.instance.baseUrl)) _openServerSettings();
    });
  }

  @override
  void dispose() {
    _identifierController.dispose();
    _passwordController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!hadramoutServerConfigured(ApiClient.instance.baseUrl)) {
      await _openServerSettings();
      return;
    }
    if (!_formKey.currentState!.validate()) return;
    setState(() {
      _submitting = true;
      _errorText = null;
    });
    try {
      await context.read<AuthProvider>().login(_identifierController.text.trim(), password: _passwordMode ? _passwordController.text : null);
    } on ApiException catch (e) {
      if (mounted) setState(() => _errorText = e.message);
    } catch (_) {
      if (mounted) setState(() => _errorText = 'حدث خطأ. حاول مرة أخرى.');
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _openServerSettings() async {
    final changed = await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ServerSettingsScreen()));
    if (!mounted) return;
    setState(() { if (changed == true) { _errorText = null; _identifierController.clear(); _passwordController.clear(); } });
    if (changed == true) context.read<CompanyProvider>().load();
  }

  @override
  Widget build(BuildContext context) => HadramoutAuthSurface(child: Builder(builder: _buildForm));

  Widget _buildForm(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    final company = context.watch<CompanyProvider>().info;
    // With the keyboard up the brand block shrinks so the form keeps its room.
    final compact = MediaQuery.of(context).viewInsets.bottom > 0;
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(
        bottom: false,
        child: Column(
          children: [
            Padding(
              padding: EdgeInsets.fromLTRB(28, compact ? 4 : 8, 8, compact ? 16 : 36),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Align(
                    alignment: AlignmentDirectional.centerEnd,
                    child: IconButton(
                      icon: Icon(Icons.settings_outlined, color: scheme.onPrimary),
                      tooltip: 'إعدادات الخادم',
                      onPressed: _submitting ? null : _openServerSettings,
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsetsDirectional.only(end: 20),
                    child: Row(
                      children: [
                        Container(
                          padding: const EdgeInsets.all(6),
                          decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(18)),
                          child: CompanyLogo(company: company, size: compact ? 44 : 56, radius: 14),
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Text(
                            company?.name ?? 'حضرموت راديوس — المشتركين',
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: text.titleLarge?.copyWith(color: scheme.onPrimary, fontWeight: FontWeight.w800),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              child: Material(
                color: scheme.surface,
                borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
                clipBehavior: Clip.antiAlias,
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(28, 32, 28, 24),
                  child: Form(
                    key: _formKey,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text('تسجيل الدخول', style: text.headlineSmall?.copyWith(fontWeight: FontWeight.w800)),
                        const SizedBox(height: 6),
                        Text(
                          'استخدم حساب المشترك وكلمة مروره عند تعطيل OTP، أو رقم الهاتف ومعرف المشترك للتحقق.',
                          style: text.bodyMedium?.copyWith(color: scheme.onSurfaceVariant),
                        ),
                        const SizedBox(height: 28),
                        if (!hadramoutServerConfigured(ApiClient.instance.baseUrl)) ...[
                          const Text('لم يتم إعداد الخادم. أدخل عنوان خادم حضرموت راديوس واختبر الاتصال أولاً.'),
                          const SizedBox(height: 12),
                        ],
                        TextFormField(
                          controller: _identifierController,
                          textDirection: TextDirection.ltr,
                          keyboardType: _passwordMode ? TextInputType.text : TextInputType.phone,
                          textInputAction: TextInputAction.done,
                          autofillHints: const [AutofillHints.telephoneNumber],
                          onFieldSubmitted: (_) => _submitting ? null : _submit(),
                          decoration: InputDecoration(
                            labelText: _passwordMode ? 'اسم مستخدم المشترك' : 'رقم الهاتف / معرف المشترك',
                            hintText: _passwordMode ? null : '+967 7XX XXX XXX',
                            prefixIcon: const Icon(Icons.person_outline),
                          ),
                          validator: (value) {
                            if (value == null || value.trim().isEmpty) {
                              return 'أدخل بيانات الحساب الصحيحة';
                            }
                            return null;
                          },
                        ),
                        const SizedBox(height: 12),
                        SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('الدخول باسم المستخدم وكلمة المرور'), subtitle: const Text('يعمل عند تعطيل OTP في الخادم'), value: _passwordMode, onChanged: _submitting ? null : (value) => setState(() { _passwordMode = value; _passwordController.clear(); _errorText = null; })),
                        if (_passwordMode) TextFormField(controller: _passwordController, obscureText: !_showPassword, enabled: !_submitting, textDirection: TextDirection.ltr, decoration: InputDecoration(labelText: 'كلمة المرور', suffixIcon: IconButton(onPressed: () => setState(() => _showPassword = !_showPassword), icon: Icon(_showPassword ? Icons.visibility_off : Icons.visibility))), validator: (value) => value == null || value.isEmpty ? 'أدخل كلمة المرور' : null),
                        // An icon beside the message, so the failure still reads for
                        // anyone who cannot pick red out from the surrounding text.
                        if (_errorText != null) ...[
                          const SizedBox(height: 14),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                            decoration: BoxDecoration(
                              color: scheme.errorContainer,
                              borderRadius: BorderRadius.circular(AppRadius.control),
                            ),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Icon(Icons.error_outline_rounded, size: 18, color: scheme.onErrorContainer),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Text(
                                    _errorText!,
                                    style: text.bodySmall?.copyWith(color: scheme.onErrorContainer),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                        const SizedBox(height: 24),
                        FilledButton(
                          onPressed: _submitting ? null : _submit,
                          child: _submitting
                              ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2))
                              : const Text('متابعة'),
                        ),
                        if (company?.phone != null && company!.phone!.isNotEmpty) ...[
                          const SizedBox(height: 20),
                          Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Icon(Icons.support_agent_rounded, size: 18, color: scheme.onSurfaceVariant),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Text(
                                  'ليس لديك حساب أو نسيت رقمك المسجل؟ تواصل مع ${company.phone}',
                                  style: text.bodySmall?.copyWith(color: scheme.onSurfaceVariant),
                                ),
                              ),
                            ],
                          ),
                        ],
                        const SizedBox(height: 12),
                        Center(
                          child: TextButton.icon(
                            onPressed: _openServerSettings,
                            icon: const Icon(Icons.dns_outlined, size: 15),
                            label: Text(
                              hadramoutServerLabel(ApiClient.instance.baseUrl),
                              style: text.labelSmall?.copyWith(color: scheme.onSurfaceVariant),
                            ),
                          ),
                        ),
                      ],
                    ),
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
