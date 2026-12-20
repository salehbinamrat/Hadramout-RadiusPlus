import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:admin_app/core/api/api_client.dart';
import 'package:admin_app/core/forms/form_screen.dart';
import 'package:admin_app/core/theme/app_theme.dart';
import 'package:admin_app/features/auth/auth_provider.dart';
import 'package:admin_app/features/pppoe/pppoe_bulk.dart';
import 'package:admin_app/features/pppoe/pppoe_user_form.dart';
import 'package:admin_app/features/pppoe/subscriber_password.dart';
import 'package:admin_app/models/admin_user.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

class _PasswordApi implements HttpClientAdapter {
  final requests = <RequestOptions>[];
  Completer<void>? pending;
  int status = 200;

  @override
  Future<ResponseBody> fetch(RequestOptions o, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    requests.add(o);
    await pending?.future;
    final body = switch (o.path) {
      '/api/pppoe/users' => {'success': true, 'deleted': 1, 'failed': 0},
      '/api/pppoe/users/u1' => {
        'user': {'id': 'u1', 'idCardNumber': '123', 'password': 'legacy'},
      },
      _ when o.path.endsWith('/password') => {'password': 'fixture-${requests.length}'},
      _ => <String, dynamic>{},
    };
    return ResponseBody.fromString(jsonEncode(body), status, headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    });
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  late AuthProvider auth;
  late _PasswordApi api;

  setUp(() {
    auth = AuthProvider()
      ..status = AuthStatus.authenticated
      ..user = AdminUser(id: 'admin', name: 'Admin', username: 'admin', role: 'SUPER_ADMIN');
    api = _PasswordApi();
    ApiClient.instance.initForTest(api);
  });

  Future<void> showRow(WidgetTester tester, {String id = 'u1', int revision = 1}) async {
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpWidget(ChangeNotifierProvider.value(
      value: auth,
      child: MaterialApp(
        theme: AppTheme.light,
        home: Builder(builder: (context) => Scaffold(body: SubscriberPassword.forAccount(context, id, revision))),
      ),
    ));
    await tester.pumpAndSettle();
  }

  Future<void> reveal(WidgetTester tester) async {
    await tester.tap(find.byTooltip('إظهار كلمة المرور'));
    await tester.pumpAndSettle();
  }

  testWidgets('unknown sessions and ordinary editors cannot request a password', (tester) async {
    auth.status = AuthStatus.unknown;
    await showRow(tester);
    expect(find.byType(SubscriberPassword), findsNothing);
    auth.status = AuthStatus.authenticated;
    auth.user = AdminUser(id: 'staff', name: 'Staff', username: 'staff', role: 'CUSTOMER_SERVICE', permissions: {'customers.view', 'customers.edit'});
    await showRow(tester);
    expect(find.byType(SubscriberPassword), findsNothing);
    expect(api.requests, isEmpty);
  });

  testWidgets('reveal is explicit, expires, and never reuses an earlier successful response', (tester) async {
    await showRow(tester);
    expect(api.requests, isEmpty);
    await reveal(tester);
    expect(api.requests.single.method, 'GET');
    expect(api.requests.single.path, '/api/pppoe/users/u1/password');
    expect(find.text('fixture-1'), findsOneWidget);
    expect(find.byTooltip('نسخ كلمة المرور'), findsNothing);
    await tester.pump(const Duration(seconds: 21));
    expect(find.text('fixture-1'), findsNothing);
    api.status = 403;
    await reveal(tester);
    expect(api.requests, hasLength(2));
    expect(find.textContaining('fixture-'), findsNothing);
    expect(find.text('تعذّر عرض كلمة المرور.'), findsOneWidget);
  });

  testWidgets('covering the detail clears its secret, and manual hide clears a fresh reveal', (tester) async {
    await showRow(tester);
    await reveal(tester);
    final dialog = showDialog<void>(
      context: tester.element(find.byType(Scaffold)),
      builder: (_) => const AlertDialog(title: Text('overlay')),
    );
    await tester.pumpAndSettle();
    expect(find.text('fixture-1', skipOffstage: false), findsNothing);
    Navigator.pop(tester.element(find.byType(AlertDialog)));
    await tester.pumpAndSettle();
    await dialog;
    expect(find.textContaining('fixture-'), findsNothing);
    await reveal(tester);
    expect(find.text('fixture-2'), findsOneWidget);
    await tester.tap(find.byTooltip('إخفاء كلمة المرور'));
    await tester.pumpAndSettle();
    expect(find.textContaining('fixture-'), findsNothing);
  });

  testWidgets('backgrounding clears a visible value and discards in-flight results', (tester) async {
    await showRow(tester);
    await reveal(tester);
    expect(find.text('fixture-1'), findsOneWidget);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump();
    expect(find.text('fixture-1'), findsNothing);
    api.pending = Completer<void>();
    await reveal(tester);
    expect(api.requests, hasLength(2));
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    api.pending!.complete();
    await tester.pumpAndSettle();
    expect(find.textContaining('fixture-'), findsNothing);
  });

  testWidgets('changing subscriber, refreshing and switching sessions discard the value', (tester) async {
    await showRow(tester);
    await reveal(tester);
    await showRow(tester, id: 'u2');
    expect(find.textContaining('fixture-'), findsNothing);
    await reveal(tester);
    expect(api.requests.last.path, '/api/pppoe/users/u2/password');
    await showRow(tester, id: 'u2', revision: 2);
    expect(find.textContaining('fixture-'), findsNothing);
    await reveal(tester);
    auth.user = AdminUser(id: 'other', name: 'Other', username: 'other', role: 'SUPER_ADMIN');
    await showRow(tester, id: 'u2', revision: 2);
    expect(find.textContaining('fixture-'), findsNothing);
  });

  testWidgets('editing a partial response never offers absent documents or pre-fills a credential', (tester) async {
    await showRow(tester);
    final context = tester.element(find.byType(Scaffold));
    final result = openEditCustomer(context, 'u1');
    await tester.pumpAndSettle();
    expect(api.requests.first.path, '/api/pppoe/users/u1');
    expect(api.requests.first.queryParameters, {'includeDocuments': 1});
    final form = tester.widget<FormScreen>(find.byType(FormScreen));
    final keys = form.fields.map((f) => f.key);
    expect(keys, contains('idCardNumber'));
    expect(keys, isNot(contains('idCardPhoto')));
    expect(keys, isNot(contains('installationPhotos')));
    expect(form.initial?['password'], isNull);
    expect(form.fields.singleWhere((f) => f.key == 'password').omitWhenEmpty, isTrue);
    Navigator.pop(tester.element(find.byType(FormScreen)));
    await tester.pumpAndSettle();
    expect(await result, isFalse);
  });

  testWidgets('a selection of one still uses the stopped-only batch route and obscures confirmation', (tester) async {
    await showRow(tester);
    final result = bulkDelete(tester.element(find.byType(Scaffold)), ['u1']);
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(find.byType(TextField)).obscureText, isTrue);
    await tester.enterText(find.byType(TextField), 'fixture-admin');
    await tester.pump();
    await tester.tap(find.text('حذف'));
    await tester.pumpAndSettle();
    expect(await result, isTrue);
    final request = api.requests.single;
    expect(request.method, 'DELETE');
    expect(request.queryParameters, isEmpty);
    expect(request.data, {'userIds': ['u1'], 'confirmPassword': 'fixture-admin'});
  });
}
