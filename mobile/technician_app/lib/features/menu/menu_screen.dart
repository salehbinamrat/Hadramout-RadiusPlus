import 'package:flutter/material.dart';

import '../../core/theme/app_theme.dart';
import '../account/account_screen.dart';
import '../network/network_screen.dart';
import '../profile/profile_screen.dart';
import '../register/register_screen.dart';

/// A tab screen shown as its own page, with a back button.
class _Page extends StatelessWidget {
  const _Page(this.title, this.child);
  final String title;
  final Widget child;

  @override
  Widget build(BuildContext context) => Scaffold(appBar: AppBar(title: Text(title)), body: SafeArea(child: child));
}

/// Everything that is not a bottom tab.
class MenuScreen extends StatelessWidget {
  const MenuScreen({super.key});

  @override
  Widget build(BuildContext context) {
    void open(Widget page) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => page));
    Widget item(IconData icon, String title, String hint, Widget page, {Tone tone = Tone.primary}) => Padding(
          padding: const EdgeInsets.only(bottom: Gap.sm),
          child: Card(
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: () => open(page),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 64),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: Gap.md, vertical: Gap.sm + 2),
                  child: Row(children: [
                    RoleIconTile(icon: icon, color: context.tone(tone), size: 42),
                    const SizedBox(width: Gap.md),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(title, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
                        const SizedBox(height: 2),
                        Text(hint, style: TextStyle(fontSize: 12, color: context.colors.onSurfaceVariant)),
                      ]),
                    ),
                    Icon(Icons.chevron_right_rounded, color: context.colors.onSurfaceVariant),
                  ]),
                ),
              ),
            ),
          ),
        );
    Widget heading(String t) => Padding(
          padding: const EdgeInsets.only(top: Gap.lg, bottom: Gap.sm, left: 2),
          child: Text(t, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800)),
        );
    return ListView(
      padding: const EdgeInsets.all(Gap.page),
      children: [
        Text('القائمة', style: Theme.of(context).textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.w800)),
        heading('المهام'),
        item(Icons.person_add_alt_1_outlined, 'تسجيل مشترك جديد', 'إدخال البيانات وصورة الهوية والموقع', const RegisterScreen(), tone: Tone.success),
        item(Icons.wifi_tethering, 'الشبكة', 'متصل وغير متصل', const NetworkScreen(), tone: Tone.accent),
        heading('الحساب'),
        item(Icons.person_outline, 'الملف الشخصي', 'الاسم والبريد الإلكتروني', const ProfileScreen(), tone: Tone.violet),
        item(Icons.settings_outlined, 'الإعدادات', 'الخادم، المظهر، الصلاحيات، الخروج', const _Page('الإعدادات', AccountScreen()), tone: Tone.neutral),
      ],
    );
  }
}
