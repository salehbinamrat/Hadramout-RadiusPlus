import 'dart:async';

import 'package:admin_app/core/api/api_client.dart';
import 'package:admin_app/features/auth/auth_provider.dart';
import 'package:admin_app/features/network_map/network_map_data.dart';
import 'package:admin_app/features/network_map/network_map_screen.dart';
import 'package:admin_app/models/admin_user.dart';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

import 'test_support.dart';

const _nodes = '/api/network/nodes';
const _customers = '/api/customers/with-location';

// The same primary keys occur in both layers deliberately.
Map<String, dynamic> _page(String path, int page, {
  int count = 2001,
  int limit = 2000,
  String scope = 'operator-a',
}) {
  final customer = path == _customers;
  final start = (page - 1) * limit;
  return {
    'success': true,
    'scopeToken': scope,
    'pagination': {
      'page': page, 'total': count, 'limit': limit,
      'totalPages': (count / limit).ceil(),
      'hasMore': page * limit < count,
    },
    'data': [
      for (var i = start; i < count && i < start + limit; i++)
        <String, dynamic>{
          'id': 'site-$i',
          'type': customer ? 'CUSTOMER' : 'ROUTER',
          'name': '${customer ? 'مشترك' : 'راوتر'} $i',
          'latitude': 14.5 + (i % 100) / 100,
          'longitude': customer ? '49.35' : '49.25',
          'status': 'active',
          if (customer) ...{
            'routerId': 'site-$i',
            'package_name': 'باقة $i',
            'pppoe_profiles': 'قديم',
          },
        },
    ],
  };
}

void main() {
  test('two failures preserve 4,000 markers then resume independently to exactly 4,002', () async {
    final calls = <(String, int, int)>[];
    final broken = {_nodes, _customers};
    final data = NetworkMapData(includeCustomers: true, read: (path, page, limit) async {
      calls.add((path, page, limit));
      if (page == 2 && broken.contains(path)) throw TimeoutException('mock');
      return _page(path, page);
    });
    await data.resume();
    expect(data.points, hasLength(4000));
    expect(data.total, 4002);
    expect(data.complete, isFalse);
    expect(data.problem, contains('الصفحة 2'));
    broken.remove(_nodes);
    await data.resume();
    expect(data.points, hasLength(4001));
    expect(data.complete, isFalse);
    expect(data.problem, isNot(contains('أجهزة الشبكة')));
    broken.clear();
    await data.resume();
    await data.resume(); // no-op after completion
    expect(data.complete, isTrue);
    expect(data.problem, isEmpty);
    expect(calls, unorderedEquals([
      (_nodes, 1, 2000), (_customers, 1, 2000),
      (_nodes, 2, 2000), (_customers, 2, 2000),
      (_nodes, 2, 2000), (_customers, 2, 2000),
      (_customers, 2, 2000),
    ]));
    final points = data.points;
    final expected = {
      for (final type in ['ROUTER', 'CUSTOMER'])
        for (var i = 0; i < 2001; i++) '$type:site-$i',
    };
    expect(points, hasLength(4002));
    expect(points.keys.toSet().difference(expected), isEmpty);
    expect(expected.difference(points.keys.toSet()), isEmpty);
    for (var i = 0; i < 2001; i++) {
      final customer = points['CUSTOMER:site-$i']!;
      expect(customer.id, 'site-$i');
      expect(points['ROUTER:${customer.routerId}']!.name, 'راوتر $i');
      expect(customer.rows, contains(('الباقة', 'باقة $i')));
    }
  });

  test('all infrastructure types can share the same raw id, no customers permission', () async {
    final nodes = PointKind.values.where((kind) => kind != PointKind.customer).toList();
    final calls = <String>[];
    final data = NetworkMapData(includeCustomers: false, read: (path, page, limit) async {
      calls.add(path);
      final response = _page(path, page, count: nodes.length);
      for (var i = 0; i < nodes.length; i++) {
        response['data'][i]['type'] = nodes[i].type;
        response['data'][i]['id'] = 'shared';
      }
      return response;
    });
    await data.resume();
    expect(calls, [_nodes]);
    expect(data.complete, isTrue);
    expect(data.points.keys.toSet(), {for (final kind in nodes) '${kind.type}:shared'});
  });

  test('duplicate id rejects the entire page and retry commits only the corrected page', () async {
    var duplicate = true;
    final data = NetworkMapData(includeCustomers: false, read: (path, page, limit) async {
      final response = _page(path, page, count: 4, limit: 2);
      if (page == 2 && duplicate) response['data'][1]['id'] = 'site-0';
      return response;
    });
    await data.resume();
    expect(data.points, hasLength(2));
    expect(data.complete, isFalse);
    duplicate = false;
    await data.resume();
    expect(data.points, hasLength(4));
    expect(data.complete, isTrue);
  });

  test('a scope change or withdrawn permission invalidates both layers', () async {
    for (final scenario in ['network', 'page', 'revoked']) {
      final data = NetworkMapData(includeCustomers: true, read: (path, page, limit) async {
        if (scenario == 'revoked' && page == 2) throw ApiException('denied', statusCode: 403);
        final changed = (scenario == 'network' && path == _customers) || (scenario == 'page' && page == 2);
        return _page(path, page, count: 2, limit: 1, scope: changed ? 'operator-b' : 'operator-a');
      });
      await data.resume();
      expect(data.points, isEmpty);
      expect(data.total, isNull);
      expect(data.complete, isFalse);
      expect(data.problem, contains('نطاق الوصول'));
    }
  });

  test('empty layer, fallback profile and missing coordinates are not invented points', () async {
    final data = NetworkMapData(includeCustomers: true, read: (path, page, limit) async {
      if (path == _nodes) return _page(path, page, count: 0);
      final response = _page(path, page, count: 3);
      response['data'][0]['latitude'] = 0;
      response['data'][0]['package_name'] = null;
      response['data'][1]['latitude'] = 0;
      response['data'][1]['longitude'] = 0;
      response['data'][2]['latitude'] = 'NaN';
      return response;
    });
    await data.resume();
    expect(data.complete, isTrue);
    expect(data.total, 3);
    expect(data.missingCoordinates, 2);
    expect(data.points.keys, ['CUSTOMER:site-0']);
    expect(data.points.values.single.rows, contains(('الباقة', 'قديم')));
  });

  test('a delayed reply is ignored when the account or screen has changed', () async {
    final pending = Completer<Map<String, dynamic>>();
    var current = true;
    var calls = 0;
    final data = NetworkMapData(includeCustomers: false, read: (path, page, limit) {
      calls++;
      return pending.future;
    });
    final loading = data.resume(active: () => current);
    await data.resume();
    current = false;
    pending.complete(_page(_nodes, 1, count: 2, limit: 1));
    await loading;
    expect(data.points, isEmpty);
    expect(calls, 1);
  });

  testWidgets('screen gates each source and never requests online map tiles', (tester) async {
    final calls = <String>[];
    Widget scoped(Set<String> permissions) {
      final user = AdminUser(id: 'limited', username: 'staff', name: 'مراقب', role: 'VIEWER', permissions: permissions);
      return ChangeNotifierProvider(
        key: ValueKey(user),
        create: (_) => AuthProvider()..user = user,
        child: MaterialApp(
          home: NetworkMapScreen(
            baseLayer: const SizedBox.shrink(),
            read: (path, page, limit) async {
              calls.add(path);
              return _page(path, page, count: 1);
            },
          ),
        ),
      );
    }
    await tester.pumpWidget(scoped({'network.view'}));
    await tester.pumpAndSettle();
    expect(calls, [_nodes]);
    expect(find.byType(TileLayer), findsNothing);
    expect(find.text('1 من 1 نقطة'), findsOneWidget);
    await tester.pumpWidget(scoped({'customers.view'}));
    await tester.pumpAndSettle();
    expect(calls, [_nodes]);
    expect(find.byType(MarkerLayer), findsNothing);
    expect(find.text('لا تملك صلاحية عرض الخريطة.'), findsOneWidget);
  });

  testWidgets('the offline map shows a partial count, resumes, then filters markers and lines', (tester) async {
    var fail = true;
    final calls = <(String, int)>[];
    await tester.pumpWidget(AuthMaterialApp(
      home: NetworkMapScreen(
        baseLayer: const SizedBox.shrink(),
        read: (path, page, limit) async {
          calls.add((path, page));
          if (fail && path == _customers && page == 2) throw TimeoutException('mock');
          return _page(path, page, count: 2, limit: 1);
        },
      ),
    ));
    await tester.pumpAndSettle();
    expect(find.textContaining('تحميل جزئي · 3 من 4 نقطة'), findsOneWidget);
    expect(tester.widget<MarkerLayer>(find.byType(MarkerLayer)).markers, hasLength(3));
    fail = false;
    calls.clear();
    await tester.tap(find.text('استئناف'));
    await tester.pumpAndSettle();
    expect(calls, [(_customers, 2)]);
    expect(find.text('استئناف'), findsNothing);
    expect(find.text('4 من 4 نقطة'), findsOneWidget);
    expect(tester.widget<MarkerLayer>(find.byType(MarkerLayer)).markers, hasLength(4));
    final lines = find.byWidgetPredicate((widget) => widget is PolylineLayer);
    expect(lines, findsOneWidget);
    await tester.tap(find.text('المشترك 2'));
    await tester.pumpAndSettle();
    expect(find.textContaining('الظاهر بعد التصفية 2'), findsOneWidget);
    expect(lines, findsNothing);
    expect(tester.widget<MarkerLayer>(find.byType(MarkerLayer)).markers, hasLength(2));
    expect(tester.takeException(), isNull);
  });
}
