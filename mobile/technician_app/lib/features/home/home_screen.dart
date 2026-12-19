import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_theme.dart';
import '../../core/ui/helpers.dart';
import '../../core/widgets/azure.dart';
import '../auth/auth_provider.dart';
import '../network/network_screen.dart';
import '../notifications/notification_bell.dart';

/// الشاشة الرئيسية للفني: إحصائيات الشبكة والمشتركين والوصول السريع.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.onOpenTab, this.selectedTab});
  final void Function(int index) onOpenTab;

  /// التبويب الحالي لإعادة التحديث عند العودة إلى الشاشة الرئيسية.
  final ValueListenable<int>? selectedTab;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  Map<String, dynamic> _stats = const {};
  String? _error;
  bool _loading = true;

  DateTime? _loadedAt;

  @override
  void initState() {
    super.initState();
    widget.selectedTab?.addListener(_onTab);
    _load();
  }

  @override
  void dispose() {
    widget.selectedTab?.removeListener(_onTab);
    super.dispose();
  }

  void _onTab() {
    if (widget.selectedTab?.value != 0) return;
    if (_loadedAt != null && DateTime.now().difference(_loadedAt!) < const Duration(seconds: 30)) return;
    _load();
  }

  Future<void> _load() async {
    try {
      final mon = await ApiClient.instance.get('/api/technician/monitor', query: {'view':'summary'});
      if (!mounted) return;
      if (mon is! Map || mon['stats'] is! Map) throw ApiException('بيانات ملخص الشبكة غير مكتملة.');
      _loadedAt = DateTime.now();
      setState(() {
        _stats = Map<String, dynamic>.from(mon['stats'] as Map);
        _error = null;
        _loading = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _stats = const {};
        _error = e.statusCode == 403 ? 'تحقّق من منطقة العمل والراوترات المخصصة لحساب الفني.' : e.message;
        _loading = false;
      });
    }
  }

  void _openNetwork({bool offline = false}) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => NetworkScreen(offline: offline)));

  Widget _grid(List<Widget> items, {double aspect = 1.25}) {
    final scale = MediaQuery.textScalerOf(context).scale(1);
    return LayoutBuilder(builder: (context, c) {
      final w = (c.maxWidth - Gap.md) / 2;
      final h = (w / aspect) * (scale > 1 ? scale : 1);
      return Wrap(spacing: Gap.md, runSpacing: Gap.md, children: [for (final i in items) SizedBox(width: w, height: h, child: i)]);
    });
  }

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AuthProvider>().user;
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(Gap.page),
        children: [
          WelcomeHeader(name: user?.name ?? '', subtitle: 'بوابة الفني', trailing: const NotificationBell()),
          const SizedBox(height: Gap.lg),
          if (_error != null) Padding(padding: const EdgeInsets.only(bottom: Gap.md), child: Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error))),
          if (_loading) const Padding(padding: EdgeInsets.only(bottom: Gap.md), child: LinearProgressIndicator()),
          const _Title('ملخص الشبكة'),
          _grid([
            StatCard(label: 'متصل', value: str(_stats['online'], '—'), icon: Icons.wifi_rounded, tone: Tone.success, onTap: _openNetwork),
            StatCard(label: 'غير متصل', value: str(_stats['offline'], '—'), icon: Icons.wifi_off_rounded, tone: Tone.danger, onTap: () => _openNetwork(offline: true)),
            StatCard(label: 'إجمالي المشتركين', value: str(_stats['total'], '—'), icon: Icons.people_alt_outlined, tone: Tone.accent, onTap: () => widget.onOpenTab(1)),
          ]),
          const SizedBox(height: Gap.lg),
          const _Title('إجراءات سريعة'),
          _grid([
            QuickActionCard(icon: Icons.router_outlined, label: 'حالة الشبكة', onTap: _openNetwork),
            QuickActionCard(icon: Icons.people_outline, label: 'المشتركون', tone: Tone.accent, onTap: () => widget.onOpenTab(1)),
          ], aspect: 2.6),
        ],
      ),
    );
  }
}

class _Title extends StatelessWidget {
  const _Title(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: Gap.md, left: 2),
        child: Text(text, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800)),
      );
}
