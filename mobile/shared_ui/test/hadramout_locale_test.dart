import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart';

void main() {
  testWidgets('Arabic localizations and right-side navigation rail', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(1000, 700);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(MaterialApp(
      locale: hadramoutLocale,
      supportedLocales: hadramoutSupportedLocales,
      localizationsDelegates: hadramoutLocalizationDelegates,
      home: Builder(builder: (context) {
        expect(Localizations.localeOf(context).languageCode, 'ar');
        expect(Directionality.of(context), TextDirection.rtl);
        expect(MaterialLocalizations.of(context).cancelButtonLabel, isNot('Cancel'));
        return adaptiveNavScaffold(
          context: context,
          body: const Center(child: Text('المحتوى')),
          index: 0,
          onSelected: (_) {},
          destinations: const [
            NavigationDestination(icon: Icon(Icons.home), label: 'الرئيسية'),
            NavigationDestination(icon: Icon(Icons.settings), label: 'الإعدادات'),
          ],
        );
      }),
    ));
    await tester.pumpAndSettle();
    expect(find.byType(NavigationRail), findsOneWidget);
    expect(tester.getCenter(find.byType(NavigationRail)).dx,
        greaterThan(tester.getCenter(find.text('المحتوى')).dx));
    expect(tester.takeException(), isNull);
  });
}
