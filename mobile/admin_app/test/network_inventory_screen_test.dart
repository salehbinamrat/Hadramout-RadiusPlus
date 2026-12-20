import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:admin_app/core/api/api_client.dart';
import 'package:admin_app/core/theme/app_theme.dart';
import 'package:admin_app/features/auth/auth_provider.dart';
import 'package:admin_app/features/network_hub/network_hub_screen.dart';
import 'package:admin_app/features/network_hub/network_inventory_screen.dart';
import 'package:admin_app/models/admin_user.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

class _InventoryApi implements HttpClientAdapter {
  final requests = <Uri>[];
  final delayed = Completer<void>();
  bool canLink = true;
  bool moved = false;
  int status = 200;

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    requests.add(options.uri);
    final params = options.uri.queryParameters;
    final page = int.parse(params['page']!);
    final q = params['q'];
    if (q == 'قديم') await delayed.future;
    final total = q == 'فارغ' ? 0 : q == null && params['kind'] == null ? 26 : 1;
    final client = page == 2 || params['kind'] == 'CLIENT';
    final passive = params['kind'] == 'ANTENNA';
    final router = params['routerId'] ?? 'r1';
    final response = {
      'success': true, 'total': total, 'page': page, 'totalPages': (total / 25).ceil(),
      'canManage': false, 'canLink': canLink, 'linkedAccounts': canLink ? (total == 0 ? 0 : 1) : null,
      'routers': [
        {'id': 'r1', 'name': 'الميناء'},
        {'id': 'r2', 'name': 'الساحل'},
      ],
      'areas': [{'id': 'a1', 'name': 'المكلا'}],
      'devices': [
        for (int i = (page - 1) * 25; i < page * 25 && i < total; i++)
          {
            'id': 'device-$i', 'assetTag': 'TAG-$i', 'version': moved ? 2 : 1,
            'routerId': router, 'routerName': router == 'r1' ? 'الميناء' : 'الساحل',
            'areaId': 'a1', 'areaName': 'المكلا', 'port': 'ether1', 'linkType': 'إيثرنت',
            'kind': passive ? 'ANTENNA' : client ? 'CLIENT' : 'AP',
            'name': q ?? (passive ? 'الهوائي' : client ? 'طرفي' : 'جهاز $i'),
            'apTag': client ? (moved ? 'AP-B' : 'AP-A') : null,
            'customerUsername': client ? 'linked-user' : null, 'capacityMbps': null,
            'lastSeenAt': passive || moved ? null : '2026-12-20T07:15:00Z',
            'reading': passive || moved ? null : {
              'source': 'MANUAL', 'observedAt': '2026-12-20T09:43:00Z', 'status': 'OFFLINE',
              'frequencyMHz': 5800, 'signalDbm': null, 'connectedClients': 0,
            },
          },
      ],
    };
    return ResponseBody.fromString(jsonEncode(response), status, headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    });
  }

  @override
  void close({bool force = false}) {}
}

Future<void> _open(WidgetTester tester, {bool hub = false, Set<String> permissions = const {'routers.view', 'customers.view'}}) async {
  await tester.pumpWidget(ChangeNotifierProvider(
    key: UniqueKey(),
    create: (_) => AuthProvider()..user = AdminUser(id: 'operator', username: 'viewer', name: 'مشغّل', role: 'VIEWER', permissions: permissions),
    child: MaterialApp(
      theme: AppTheme.light,
      home: Directionality(textDirection: TextDirection.rtl, child: hub ? const NetworkHubScreen() : const NetworkInventoryScreen()),
    ),
  ));
  await tester.pumpAndSettle();
}

Future<void> _choose(WidgetTester tester, String title, String value) async {
  await tester.tap(find.byTooltip(title));
  await tester.pumpAndSettle();
  await tester.tap(find.text(value).last);
  await tester.pumpAndSettle();
}

void main() {
  late _InventoryApi api;
  setUp(() {
    api = _InventoryApi();
    ApiClient.instance.initForTest(api);
  });

  testWidgets('permission gates both the network entry and direct navigation', (tester) async {
    await _open(tester, hub: true, permissions: {'network.view'});
    expect(find.text('جرد أجهزة الشبكة'), findsNothing);
    await _open(tester, permissions: {'network.view'});
    expect(find.text('لا تملك صلاحية عرض الأجهزة.'), findsOneWidget);
    expect(api.requests, isEmpty);
    await _open(tester, hub: true, permissions: {'routers.view'});
    await tester.tap(find.text('جرد أجهزة الشبكة'));
    await tester.pumpAndSettle();
    expect(api.requests.single.path, '/api/network/inventory');
    expect(api.requests.single.queryParameters, {'page': '1', 'limit': '25'});
    expect(find.textContaining('الحسابات الفريدة'), findsNothing);
    await tester.tap(find.byTooltip('الصفحة التالية'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('طرفي'));
    await tester.pumpAndSettle();
    expect(find.text('linked-user'), findsNothing);
  });

  testWidgets('two pages distinguish measured zero, missing signals, and a moved device', (tester) async {
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await _open(tester);
    expect(find.text('الأجهزة المسجلة · 26'), findsOneWidget);
    expect(find.text('الحسابات الفريدة · 1'), findsOneWidget);
    await tester.tap(find.byTooltip('الصفحة التالية'));
    await tester.pumpAndSettle();
    expect(api.requests.last.queryParameters['page'], '2');
    await tester.tap(find.text('طرفي'));
    await tester.pumpAndSettle();
    expect(find.text('AP-A'), findsOneWidget);
    expect(find.text('linked-user'), findsOneWidget);
    expect(find.text('غير متصل'), findsWidgets);
    expect(find.text('إدخال يدوي'), findsOneWidget);
    expect(find.text('2026-12-20 12:43'), findsOneWidget);
    expect(find.text('2026-12-20 10:15'), findsOneWidget);
    expect(find.text('0'), findsOneWidget);
    expect(find.text('5800 MHz'), findsOneWidget);
    expect(find.text('0 dBm'), findsNothing);
    expect(find.text('غير متاح'), findsWidgets);
    api.moved = true;
    await tester.tap(find.byTooltip('تحديث الجرد'));
    await tester.pumpAndSettle();
    expect(api.requests.last.queryParameters['page'], '2');
    expect(find.text('لا توجد قراءة'), findsOneWidget);
    await tester.tap(find.text('طرفي'));
    await tester.pumpAndSettle();
    expect(find.text('AP-A'), findsNothing);
    expect(find.text('AP-B'), findsOneWidget);
    expect(find.text('2026-12-20 10:15'), findsNothing);
    expect(find.text('5800 MHz'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('filters use IDs and passive antennas have no measurement section', (tester) async {
    await _open(tester);
    await tester.tap(find.byTooltip('الصفحة التالية'));
    await tester.pumpAndSettle();
    await _choose(tester, 'الراوتر', 'الساحل');
    await _choose(tester, 'المنطقة', 'المكلا');
    await _choose(tester, 'النوع', 'هوائي سلبي');
    expect(api.requests.last.queryParameters, {
      'page': '1', 'limit': '25', 'kind': 'ANTENNA', 'routerId': 'r2', 'areaId': 'a1',
    });
    await tester.tap(find.text('الهوائي'));
    await tester.pumpAndSettle();
    expect(find.text('هوائي سلبي بلا قياس اتصال.'), findsOneWidget);
    expect(find.text('قوّة الإشارة'), findsNothing);
    expect(find.text('متصل'), findsNothing);
    await tester.tap(find.byTooltip('مسح البحث والمرشحات'));
    await tester.pumpAndSettle();
    expect(api.requests.last.queryParameters, {'page': '1', 'limit': '25'});
  });

  testWidgets('an older result cannot replace the current search, and refresh failures can be retried', (tester) async {
    await _open(tester);
    await tester.enterText(find.byType(TextField), 'قديم');
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pump();
    expect(api.requests.last.queryParameters['q'], 'قديم');
    await tester.enterText(find.byType(TextField), 'حديث');
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();
    api.delayed.complete();
    await tester.pumpAndSettle();
    expect(find.text('قديم'), findsNothing);
    expect(find.textContaining('TAG-0'), findsOneWidget);
    api.status = 503;
    await tester.tap(find.byTooltip('تحديث الجرد'));
    await tester.pumpAndSettle();
    expect(find.textContaining('TAG-0'), findsNothing);
    api.status = 200;
    api.canLink = false;
    await tester.tap(find.text('إعادة المحاولة'));
    await tester.pumpAndSettle();
    expect(api.requests.last.queryParameters['q'], 'حديث');
    expect(find.textContaining('الحسابات الفريدة'), findsNothing);
    await tester.enterText(find.byType(TextField), 'فارغ');
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();
    expect(find.text('لا توجد أجهزة تطابق المرشحات.'), findsOneWidget);
  });
}
