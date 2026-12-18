import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart';

Widget _app(Widget child, {double width = 400, bool reduced = false}) => MaterialApp(
      home: MediaQuery(
        data: MediaQueryData(size: Size(width, 800), disableAnimations: reduced),
        child: child,
      ),
    );

void main() {
  test('تتغير فئة عرض النافذة عند 600 و840', () {
    expect(WindowSize.fromWidth(599), WindowSize.compact);
    expect(WindowSize.fromWidth(600), WindowSize.medium);
    expect(WindowSize.fromWidth(839), WindowSize.medium);
    expect(WindowSize.fromWidth(840), WindowSize.expanded);
  });

  testWidgets('يتبدل شريط التنقل عند الانتقال من الهاتف إلى اللوحي', (tester) async {
    Widget build() => Builder(
          builder: (context) => adaptiveNavScaffold(
            context: context,
            body: const Text('المحتوى'),
            index: 0,
            onSelected: (_) {},
            destinations: const [
              NavigationDestination(icon: Icon(Icons.home), label: 'A'),
              NavigationDestination(icon: Icon(Icons.search), label: 'B'),
            ],
          ),
        );
    await tester.pumpWidget(_app(build(), width: 400));
    expect(find.byType(NavigationBar), findsOneWidget);
    expect(find.byType(NavigationRail), findsNothing);
    await tester.pumpWidget(_app(build(), width: 900));
    expect(find.byType(NavigationRail), findsOneWidget);
    expect(find.byType(NavigationBar), findsNothing);
  });

  testWidgets('تظهر القائمة وحدها على الهاتف وبجوارها التفاصيل على اللوحي', (tester) async {
    const layout = ListDetailLayout(master: Text('القائمة'), detail: Text('التفاصيل'));
    await tester.pumpWidget(_app(layout, width: 400));
    expect(find.text('القائمة'), findsOneWidget);
    expect(find.text('التفاصيل'), findsNothing);
    await tester.pumpWidget(_app(layout, width: 1000));
    expect(find.text('القائمة'), findsOneWidget);
    expect(find.text('التفاصيل'), findsOneWidget);
  });

  testWidgets('تتوقف حركة مؤشّر التحميل عند تفضيل تقليل الحركة', (tester) async {
    await tester.pumpWidget(_app(const SkeletonList(), reduced: true));
    await tester.pumpAndSettle();
    expect(find.byType(SkeletonList), findsOneWidget);
  });

  testWidgets('تلتزم الحاوية بالعرض الأقصى', (tester) async {
    await tester.pumpWidget(_app(const ResponsiveContainer(maxWidth: 300, child: SizedBox(key: Key('c'), width: 1000, height: 10)), width: 1000));
    expect(tester.getSize(find.byKey(const Key('c'))).width, 300);
  });

  testWidgets('تبنى علامة التبويب عند فتحها أول مرة وتحتفظ بحالتها', (tester) async {
    var built = 0;
    Widget stack(int i) => _app(
          LazyIndexedStack(index: i, children: [
            const Text('الأول'),
            Builder(builder: (_) {
              built++;
              return const Text('الثاني');
            }),
          ]),
        );
    await tester.pumpWidget(stack(0));
    expect(built, 0);
    expect(find.text('الأول'), findsOneWidget);
    await tester.pumpWidget(stack(1));
    expect(built, greaterThan(0));
    expect(find.text('الثاني'), findsOneWidget);
    await tester.pumpWidget(stack(0));
    // تبقى علامة التبويب الثانية في شجرة المكونات بعد مغادرتها.
    expect(find.text('الثاني', skipOffstage: false), findsOneWidget);
  });

  testWidgets('يعرض دليل الأذونات إذن الإشعارات ويطلبه مرة واحدة', (tester) async {
    var granted = false;
    var requested = 0;
    final items = [
      PermissionItem(
        icon: Icons.notifications_outlined,
        title: 'الإشعارات',
        reason: 'معلومات الفواتير والتذاكر',
        isGranted: () async => granted,
        request: () async {
          requested++;
          granted = true;
          return true;
        },
      ),
    ];
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: PermissionGuideSheet(items: items, openSettings: () async {}))));
    await tester.pumpAndSettle();
    expect(find.text('الإشعارات'), findsOneWidget);
    expect(find.text('السماح الآن'), findsOneWidget);
    await tester.tap(find.text('السماح الآن'));
    await tester.pumpAndSettle();
    expect(requested, 1);
  });
}
