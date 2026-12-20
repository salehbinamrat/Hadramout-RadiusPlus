import 'dart:convert';
import 'dart:typed_data';

import 'package:admin_app/core/api/api_client.dart';
import 'package:admin_app/core/crud/crud_list_screen.dart';
import 'package:admin_app/core/theme/app_theme.dart';
import 'package:admin_app/features/resources/network_resources.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'test_support.dart';

const _row = {
  'id': 'r', 'name': 'راوتر المختبر', 'description': 'الوصف الأول',
  'type': 'mikrotik', 'isActive': true, 'authMode': 'radius',
  'ipAddress': '192.0.2.1', 'nasname': '192.0.2.2', 'port': 8728,
  'username': 'lab', 'hasSecret': true, 'hasPassword': true,
  'latitude': 3.0, 'longitude': 4.0, 'updatedAt': '2036-01-01T00:00:00.000Z',
};

class _RouterApi implements HttpClientAdapter {
  var item = <String, dynamic>{..._row};
  var statusReads = 0;
  final writes = <List<String>>[];

  @override
  Future<ResponseBody> fetch(RequestOptions req, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    var body = <String, dynamic>{'success': true};
    if (req.path == '/api/network/routers' && req.method == 'GET') {
      body = {'routers': [item]};
    } else if (req.path == '/api/network/routers/status') {
      statusReads++;
      body = {'statusMap': {'r': {'state': statusReads == 1 ? 'partial' : 'ready', 'source': 'RouterOS'}}};
    } else if (req.path == '/api/network/routers' && req.method == 'PUT') {
      final patch = (req.data as Map).cast<String, dynamic>();
      writes.add(patch.keys.toList()..sort());
      item = {...item, ...patch};
      body = {'success': true, 'router': item};
    } else {
      body = {'clients': []};
    }
    return ResponseBody.fromString(jsonEncode(body), 200, headers: {Headers.contentTypeHeader: [Headers.jsonContentType]});
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  test('redacted updates preserve network settings, zero and explicit location removal', () {
    final cfg = routersConfig();
    final initial = cfg.initialOf!(_row);
    expect(initial['password'] == null && initial['secret'] == null, isTrue);
    final patch = routerUpdate(_row, {...initial, 'password': '', 'secret': '', 'latitude': '3', 'description': 'جديد'});
    expect(patch.keys.toSet(), {'id', 'description', 'expectedUpdatedAt'});
    expect(routerUpdate(_row, {'latitude': '0', 'longitude': null}).keys.toSet(), {'id', 'latitude', 'longitude', 'expectedUpdatedAt'});
    for (final type in ['mikrotik', 'gateway', 'other']) {
      final fields = cfg.fields!(null).where((field) => field.isVisible({'type': type})).map((field) => field.key);
      expect(fields.contains('password'), type == 'mikrotik');
      expect(fields.contains('username'), type == 'mikrotik');
    }
    expect(routerStatusLabel({..._row, '_status': {'state': 'partial'}}), 'قراءة جزئية');
    expect(routerStatusLabel({..._row, '_status': {'state': 'failed'}}), 'تعذّر تأكيد الحالة');
    expect(routerStatusLabel({..._row, '_status': {'state': 'ready', 'freshness': 'stale'}}), 'قراءة قديمة');
  });

  testWidgets('status refresh and description edit update the rendered card', (tester) async {
    tester.view.physicalSize = const Size(420, 2300);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final adapter = _RouterApi();
    ApiClient.instance.initForTest(adapter);
    await tester.pumpWidget(AuthMaterialApp(theme: AppTheme.light, home: CrudListScreen(config: routersConfig())));
    await tester.pumpAndSettle();
    expect(find.text('قراءة جزئية'), findsOneWidget);
    Future<void> tap(String text) async {
      await tester.ensureVisible(find.text(text).last);
      await tester.tap(find.text(text).last);
      await tester.pumpAndSettle();
    }
    await tap('راوتر المختبر');
    await tap('تحديث حالة الاتصال');
    expect(find.text('متصل'), findsOneWidget);
    await tap('راوتر المختبر');
    await tap('Edit');
    await tester.enterText(find.widgetWithText(TextField, 'الوصف الأول'), 'تعديل موضعي');
    await tap('حفظ');
    expect(adapter.writes.single, ['description', 'expectedUpdatedAt', 'id']);
    expect(find.textContaining('تعديل موضعي'), findsOneWidget);
  });
}
