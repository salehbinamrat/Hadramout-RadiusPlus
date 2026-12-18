import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart';

/// تستخدم المقارنة البصرية الخطوط المرفقة بالتطبيق واتجاه العربية.
Future<void> _loadFonts() async {
  final cairo = FontLoader('Cairo');
  for (final weight in ['Regular', 'Medium', 'Bold']) {
    final bytes = File('../admin_app/assets/fonts/Cairo-$weight.ttf').readAsBytesSync();
    cairo.addFont(Future.value(ByteData.sublistView(bytes)));
  }
  await cairo.load();
  final sdk = Platform.environment['FLUTTER_ROOT']!;
  final icons = File('$sdk/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf').readAsBytesSync();
  await (FontLoader('MaterialIcons')..addFont(Future.value(ByteData.sublistView(icons)))).load();
}

Widget _sample() => Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          SectionHeader('ملخص اليوم', action: 'الكل', onAction: () {}),
          const Row(
            children: [
              RoleIconTile(icon: Icons.people_alt_rounded, color: Color(0xFF465FFF)),
              SizedBox(width: 12),
              RoleIconTile(icon: Icons.storefront_rounded, color: Color(0xFF10B981), size: 56),
              SizedBox(width: 12),
              RoleIconTile(icon: Icons.assignment_rounded, color: Color(0xFFF59E0B), size: 32),
            ],
          ),
          const SizedBox(height: 16),
          const SizedBox(height: 120, child: SkeletonList()),
        ],
      ),
    );

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(_loadFonts);
  for (final (name, theme) in [
    ('light', ThemeData(fontFamily: 'Cairo', useMaterial3: true, brightness: Brightness.light)),
    ('dark', ThemeData(fontFamily: 'Cairo', useMaterial3: true, brightness: Brightness.dark)),
  ]) {
    testWidgets('عرض المكونات المشتركة بالعربية $name', (tester) async {
      tester.view.physicalSize = const Size(400, 360);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: theme,
          locale: const Locale('ar'),
          supportedLocales: const [Locale('ar')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          home: MediaQuery(
            data: const MediaQueryData(size: Size(400, 360), disableAnimations: true),
            child: Scaffold(body: _sample()),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(Directionality.of(tester.element(find.byType(SectionHeader))), TextDirection.rtl);
      expect(tester.getCenter(find.text('ملخص اليوم')).dx, greaterThan(tester.getCenter(find.text('الكل')).dx));
      await expectLater(find.byType(Scaffold), matchesGoldenFile('goldens/arabic_$name.png'));
    });
  }
}
