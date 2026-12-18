import 'package:flutter/material.dart';

import '../../core/permissions/permission_guide.dart';
import '../../core/update/app_updater.dart';
import '../customers/customers_screen.dart';
import '../home/home_screen.dart';
import '../menu/menu_screen.dart';

/// شريط التنقل السفلي: الرئيسية، المشتركون، القائمة.
class MainShell extends StatefulWidget {
  const MainShell({super.key});

  @override
  State<MainShell> createState() => _MainShellState();
}

class _MainShellState extends State<MainShell> {
  // Screens stay alive in the IndexedStack; they listen to this to reload when reopened.
  final ValueNotifier<int> _tab = ValueNotifier(0);
  int get _index => _tab.value;

  void _select(int i) {
    setState(() => _tab.value = i);
  }

  @override
  void dispose() {
    _tab.dispose();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      await AppUpdater.checkOnLaunch(context);
      // Setelah cek تحديثات: jelaskan izin yang belum diberikan.
      if (mounted) await maybeShowPermissionGuide(context);
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: IndexedStack(
          index: _index,
          children: [
            HomeScreen(onOpenTab: _select, selectedTab: _tab),
            const CustomersScreen(),
            const MenuScreen(),
          ],
        ),
      ),
      bottomNavigationBar: MediaQuery(
        // Label bar bawah tetap muat 5 tab pada font sistem besar.
        data: MediaQuery.of(context).copyWith(textScaler: MediaQuery.textScalerOf(context).clamp(maxScaleFactor: 1.15)),
        child: NavigationBar(
        selectedIndex: _index,
        onDestinationSelected: _select,
        destinations: const [
          NavigationDestination(icon: Icon(Icons.dashboard_outlined), selectedIcon: Icon(Icons.dashboard_rounded), label: 'الرئيسية'),
          NavigationDestination(icon: Icon(Icons.people_outline), selectedIcon: Icon(Icons.people_alt), label: 'المشتركون'),
          NavigationDestination(icon: Icon(Icons.menu), selectedIcon: Icon(Icons.menu_open), label: 'القائمة'),
        ],
      ),
      ),
    );
  }
}
