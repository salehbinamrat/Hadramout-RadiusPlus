import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_client.dart';
import '../../core/widgets/detail.dart';
import '../../models/admin_user.dart';
import '../auth/auth_provider.dart';

/// Only this short-lived row receives a password. Every reveal goes to the
/// server, including after a refresh, a session change or a covered route.
class SubscriberPassword extends StatefulWidget {
  const SubscriberPassword._({super.key, required this.userId, required this.account});

  final String userId;
  final AdminUser account;

  static AdminUser? _authorized(AuthProvider auth) {
    final user = auth.user;
    if (auth.status != AuthStatus.authenticated || auth.loading || user == null || user.id.isEmpty) return null;
    return user.isSuperAdmin && user.can('customers.view') ? user : null;
  }

  static SubscriberPassword? forAccount(BuildContext context, String userId, int revision) {
    final account = _authorized(context.watch<AuthProvider>());
    if (account == null || userId.isEmpty || ModalRoute.isCurrentOf(context) != true || !TickerMode.valuesOf(context).enabled) {
      return null;
    }
    return SubscriberPassword._(key: ValueKey((account, userId, revision)), userId: userId, account: account);
  }

  @override
  State<SubscriberPassword> createState() => _SubscriberPasswordState();
}

class _SubscriberPasswordState extends State<SubscriberPassword> with WidgetsBindingObserver {
  Timer? _expiry;
  int _request = 0;
  bool _busy = false;
  String? _password;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  void _clear() {
    _request++;
    _expiry?.cancel();
    _password = null;
    _busy = false;
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _clear();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed && (_busy || _password != null)) setState(_clear);
  }

  bool get _canReveal =>
      WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed &&
      ModalRoute.isCurrentOf(context) == true &&
      TickerMode.valuesOf(context).enabled &&
      identical(SubscriberPassword._authorized(context.read<AuthProvider>()), widget.account);

  Future<void> _reveal() async {
    if (_busy || !_canReveal) return;
    final request = ++_request;
    setState(() => _busy = true);
    String? password;
    try {
      final response = await ApiClient.instance.get('/api/pppoe/users/${Uri.encodeComponent(widget.userId)}/password');
      if (response is Map && response['success'] != false) {
        final value = response['password'];
        if (value is String && value.isNotEmpty) password = value;
      }
    } catch (_) {
      // Never surface a server error body in the subscriber detail.
    }
    if (!mounted || request != _request) return;
    if (!_canReveal) {
      setState(_clear);
      return;
    }
    setState(() {
      _busy = false;
      _password = password;
    });
    if (password == null) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('تعذّر عرض كلمة المرور.')));
      return;
    }
    _expiry = Timer(const Duration(seconds: 20), () => setState(_clear));
  }

  @override
  Widget build(BuildContext context) {
    final visible = _password != null;
    return InfoRow(
      'كلمة المرور',
      _busy ? 'جارٍ التحقق…' : _password ?? '••••••••',
      trailing: IconButton(
        tooltip: visible ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور',
        icon: Icon(visible ? Icons.visibility_off_outlined : Icons.visibility_outlined, size: 20),
        onPressed: _busy ? null : visible ? () => setState(_clear) : _reveal,
      ),
    );
  }
}
