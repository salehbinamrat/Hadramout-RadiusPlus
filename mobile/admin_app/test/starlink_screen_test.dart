import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:admin_app/core/api/api_client.dart';
import 'package:admin_app/core/theme/app_theme.dart';
import 'package:admin_app/features/auth/auth_provider.dart';
import 'package:admin_app/features/network_hub/network_hub_screen.dart';
import 'package:admin_app/features/network_hub/starlink_readings.dart';
import 'package:admin_app/features/network_hub/starlink_screen.dart';
import 'package:admin_app/models/admin_user.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

const _version = '2026-12-20T07:00:00.000Z';
const _checked = '2026-12-20T08:15:00.000Z';
const _reading = {
  'checkedAt': _checked,
  'diagnostics': {
    'hardwareVersion': 'hw1', 'softwareVersion': 'sw1', 'disablementCode': 'NO_ACTIVE_ACCOUNT',
    'activeAlerts': ['obstructed'],
  },
  'recoveredAlerts': ['dishThermalShutdown'],
};

DishRow _row(int page) => {
  'id': 'dish-$page', 'name': page == 1 ? 'صحن الميناء' : 'صحن الساحل',
  'site': 'المكلا', 'kitNumber': 'kit-$page', 'updatedAt': _version, 'endpointKey': 'key-$page',
  'routeConfigured': true, 'identityConfigured': true, 'linked': true,
  'routerId': 'r$page', 'routerName': 'راوتر $page', 'areaId': 'a', 'areaName': 'الشمال', 'wanPort': 'WAN-$page',
  'history': [_reading],
};

DishRow _page(int page, DishRow row, {bool edit = true, String sourceState = 'ok'}) => {
  'success': true, 'terminals': [row], 'page': page, 'pageSize': 1, 'hasMore': page == 1, 'total': 2,
  'canEdit': edit, 'tools': {'grpcurl': true, 'definition': true},
  'configuration': {'source': 'inventory', 'state': sourceState, 'messageAr': null},
};

class _Fixture implements HttpClientAdapter {
  final calls = <RequestOptions>[];
  Completer<void>? hold;
  String result = 'port-reachable';
  String state = 'ok';
  bool moved = false, edit = true;
  int status = 200;

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    calls.add(options);
    final patch = options.method == 'PATCH';
    final page = int.parse(options.uri.queryParameters['page'] ?? '1');
    if (patch && hold != null) await hold!.future;
    final response = patch
        ? {'success': true, 'id': (options.data as Map)['id'], 'updatedAt': _version, 'checkedAt': _checked, 'state': result, 'elapsedMs': 41}
        : _page(page, {
            ..._row(page),
            if (moved) ...{'routerId': 'r3', 'routerName': 'راوتر جديد', 'wanPort': 'WAN-3', 'updatedAt': _checked, 'history': []},
          }, edit: edit, sourceState: state);
    return ResponseBody.fromString(jsonEncode(response), patch ? status : 200,
        headers: {Headers.contentTypeHeader: [Headers.jsonContentType]});
  }

  @override
  void close({bool force = false}) {}
}

Future<void> _mount(WidgetTester tester, {bool hub = false, Set<String> permissions = const {'network.view', 'network.edit'}}) async {
  tester.view.physicalSize = const Size(390, 1700);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(ChangeNotifierProvider(
    key: UniqueKey(),
    create: (_) => AuthProvider()..user = AdminUser(id: '1', name: 'مشغّل', username: 'viewer', role: 'VIEWER', permissions: permissions),
    child: MaterialApp(
      theme: AppTheme.light,
      home: Directionality(textDirection: TextDirection.rtl, child: hub ? const NetworkHubScreen() : const StarlinkScreen()),
    ),
  ));
  await tester.pumpAndSettle();
}

Future<void> _tap(WidgetTester tester, String label) async {
  await tester.tap(find.text(label));
  await tester.pumpAndSettle();
}

void main() {
  late _Fixture api;
  setUp(() {
    api = _Fixture();
    ApiClient.instance.initForTest(api);
  });

  test('only a matching version, path and current verified reading are accepted', () {
    final dish = _row(1);
    DishOutcome check(DishRow update, {String checkedAt = _checked, String id = 'dish-1'}) => verifyDishResult(
      dish, DishPage.parse(_page(1, {...dish, ...update}),1), 'diagnostics',
      {'success': true, 'id': id, 'state': 'diagnostics-verified', 'updatedAt': _version, 'checkedAt': checkedAt},
    );
    expect(check({}).hideHistory, isFalse);
    for (final key in ['id','routerId','areaId','endpointKey','wanPort','updatedAt']) {
      expect(check({key: key == 'updatedAt' ? _checked : 'new'}), rejectedReading);
    }
    expect(check({'identityConfigured': false}), rejectedReading);
    expect(check({'linked': false}), rejectedReading);
    expect(check({'history': []}), rejectedReading);
    expect(check({}, checkedAt: _version), rejectedReading);
    expect(check({}, id: 'dish-2'), rejectedReading);
    expect(dishAlerts(null), 'غير متاحة');
    expect(dishAlerts([]), 'لا توجد تنبيهات مسجّلة');
  });

  testWidgets('network permission gates the list and the two edit checks gate manual actions', (tester) async {
    await _mount(tester, permissions: {'routers.view'});
    expect(api.calls, isEmpty);
    await _mount(tester, hub: true, permissions: {'network.view'});
    await _tap(tester, 'ستارلينك');
    expect(api.calls.single.path, '/api/network/starlink');
    await tester.tap(find.byTooltip('الصفحة التالية'));
    await tester.pumpAndSettle();
    expect(api.calls.last.uri.queryParameters['page'], '2');
    await _tap(tester, 'صحن الساحل');
    expect(find.text('WAN-2'), findsOneWidget);
    expect(find.text('فحص الوصول'), findsNothing);
    expect(find.text('قراءة التشخيص'), findsNothing);
    api.edit = false;
    await _mount(tester);
    await _tap(tester, 'صحن الميناء');
    expect(find.text('فحص الوصول'), findsNothing);
    expect(api.calls.every((call) => call.method == 'GET'), isTrue);
  });

  testWidgets('management availability is separate from service quality and verified alerts', (tester) async {
    await _mount(tester);
    await _tap(tester, 'صحن الميناء');
    expect(find.textContaining('جودة خدمة الإنترنت غير مقاسة'), findsOneWidget);
    expect(find.text('2026-12-20 11:15'), findsOneWidget);
    expect(find.text('عوائق أمام الصحن'), findsOneWidget);
    expect(find.text('إيقاف حراري'), findsOneWidget);
    expect(find.text('لا يوجد اشتراك نشط'), findsOneWidget);
    await _tap(tester, 'فحص الوصول');
    expect(api.calls[api.calls.length - 2].data, {'id':'dish-1', 'updatedAt':_version, 'action':'reachability'});
    expect(api.calls.last.method, 'GET');
    expect(find.textContaining('41 مللي ثانية'), findsOneWidget);
    api.result = 'port-unreachable';
    await _tap(tester, 'فحص الوصول');
    expect(find.textContaining('حالة اتصال الإنترنت غير محسومة'), findsOneWidget);
    expect(find.textContaining('41 مللي ثانية'), findsNothing);
    api.result = 'diagnostics-verified';
    await _tap(tester, 'قراءة التشخيص');
    expect(find.textContaining('اعتمد الخادم القراءة'), findsOneWidget);
    api.result = 'identity-mismatch';
    await _tap(tester, 'قراءة التشخيص');
    expect(find.textContaining('لم تتطابق هوية الصحن'), findsOneWidget);
    expect(find.text('عوائق أمام الصحن'), findsNothing);
  });

  testWidgets('a delayed reply for a moved dish and a 409 both force a fresh inventory read', (tester) async {
    await _mount(tester);
    await _tap(tester, 'صحن الميناء');
    api.hold = Completer<void>();
    await tester.tap(find.text('فحص الوصول'));
    // Dio schedules the request through asynchronous interceptors. Advance
    // fake time until the adapter is holding the PATCH, without settling the spinner.
    for (var frame = 0; frame < 30 && api.calls.last.method != 'PATCH'; frame++) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(api.calls.last.method, 'PATCH');
    expect(api.calls.last.data, {'id':'dish-1', 'updatedAt':_version, 'action':'reachability'});
    api.moved = true;
    api.hold!.complete();
    await tester.pumpAndSettle();
    expect(find.text('WAN-3'), findsOneWidget);
    expect(find.text(rejectedReading.message), findsOneWidget);
    expect(find.textContaining('41 مللي ثانية'), findsNothing);
    api.status = 409;
    final prior = api.calls.length;
    await _tap(tester, 'فحص الوصول');
    expect(api.calls.skip(prior).map((call) => call.method), ['PATCH', 'GET']);
    expect(find.text(rejectedReading.message), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('oversized legacy settings and conflicting identities never expose old readings', (tester) async {
    api.state = 'too-large';
    await _mount(tester);
    expect(find.textContaining('تجاوزت إعدادات الاتصال السعة'), findsOneWidget);
    api.state = 'conflict';
    await _tap(tester, 'صحن الميناء');
    expect(find.textContaining('تعارض في إعدادات الاتصال'), findsOneWidget);
    expect(find.text('قراءة التشخيص'), findsNothing);
    expect(find.text('عوائق أمام الصحن'), findsNothing);
    expect(find.textContaining('لا توجد قراءة موثّقة'), findsOneWidget);
  });
}
