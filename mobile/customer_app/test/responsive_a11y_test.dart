import 'package:customer_app/core/theme/app_theme.dart';
import 'package:customer_app/core/theme/feature_colors.dart';
import 'package:customer_app/core/widgets/state_views.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// Fase 12/14: komponen status customer harus utuh pada lebar 320–1280dp dan
/// skala teks sampai 2.0, di tema terang dan gelap.
void main() {
  const widths = [320.0, 360.0, 412.0, 600.0, 840.0, 1280.0];
  const scales = [1.0, 1.3, 2.0];

  Future<void> pumpAt(WidgetTester t, Widget child, {required double width, required double scale, required ThemeData theme}) async {
    t.view.physicalSize = Size(width, 1000);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(
      MaterialApp(
        theme: theme,
        builder: (context, ch) => MediaQuery(data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(scale)), child: ch!),
        home: Scaffold(body: SingleChildScrollView(child: child)),
      ),
    );
    await t.pump();
  }

  Widget content() => Column(
        children: [
          const Padding(
            padding: EdgeInsets.all(16),
            child: AppEmptyState(
              icon: Icons.receipt_long_rounded,
              accent: FeatureColors.invoice,
              title: 'لا توجد فواتير حالياً',
              message: 'ستظهر الفواتير الشهرية هنا فور إصدارها من الإدارة.',
            ),
          ),
          Padding(padding: const EdgeInsets.all(16), child: AppErrorState(message: 'تعذر تحميل البيانات. تحقق من اتصال الإنترنت.', onRetry: () {})),
          const Padding(padding: EdgeInsets.all(16), child: AppLoadingState(label: 'Memuat data akun...')),
          const Padding(
            padding: EdgeInsets.all(16),
            child: StatBlock(label: 'المدة المتبقية', value: '23 hari'),
          ),
        ],
      );

  for (final w in widths) {
    for (final s in scales) {
      testWidgets('status widgets fit at ${w.toInt()}dp at text scale $s (light)', (tester) async {
        await pumpAt(tester, content(), width: w, scale: s, theme: AppTheme.light());
        expect(tester.takeException(), isNull);
        expect(find.text('لا توجد فواتير حالياً'), findsOneWidget);
      });
    }
  }

  testWidgets('status widgets fit at 320dp skala 2.0 (dark)', (tester) async {
    await pumpAt(tester, content(), width: 320, scale: 2.0, theme: AppTheme.dark());
    expect(tester.takeException(), isNull);
  });

  testWidgets('retry button meets Android touch target and has label', (tester) async {
    final handle = tester.ensureSemantics();
    await pumpAt(tester, content(), width: 360, scale: 1.0, theme: AppTheme.light());
    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    handle.dispose();
  });
}
