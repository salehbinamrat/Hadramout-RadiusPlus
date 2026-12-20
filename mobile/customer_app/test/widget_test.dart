import 'dart:typed_data';

import 'package:customer_app/core/api/api_client.dart';
import 'package:customer_app/features/auth/server_settings_screen.dart';
import 'package:customer_app/main.dart';
import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

class _BrandingAdapter implements HttpClientAdapter {
  final paths = <String>[];

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    paths.add(options.path);
    return ResponseBody.fromString('{"success":true,"company":{"name":"شبكة اختبار"}}', 200,
        headers: {Headers.contentTypeHeader: [Headers.jsonContentType]});
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  Future<void> boot(WidgetTester tester, String origin) async {
    FlutterSecureStorage.setMockInitialValues({'server_base_url': origin});
    final api = ApiClient.instance;
    final adapter = _BrandingAdapter();
    api.initForTest(adapter);
    await api.restoreSavedBaseUrl();
    await tester.pumpWidget(const CustomerApp());
    await tester.pump();
    await tester.pump(const Duration(seconds: 3));
    await tester.pumpAndSettle();
    expect(adapter.paths, everyElement('/api/public/company'));
  }

  testWidgets('App boots to the login screen when logged out', (tester) async {
    await boot(tester, 'https://isp.example.test');
    expect(find.byType(ServerSettingsScreen), findsNothing);
    expect(find.text('تسجيل الدخول'), findsOneWidget);
    expect(find.text('متابعة'), findsOneWidget);
  });

  testWidgets('An unconfigured server opens setup first and returns to login', (tester) async {
    await boot(tester, 'https://hadramout.invalid');
    expect(find.byType(ServerSettingsScreen), findsOneWidget);
    expect(find.text('ربط التطبيق بالخادم'), findsOneWidget);
    expect(find.text('تسجيل الدخول'), findsNothing);
    // Exercise Android's back event independently of the localized tooltip.
    expect(await tester.binding.handlePopRoute(), isTrue);
    await tester.pumpAndSettle();
    expect(find.byType(ServerSettingsScreen), findsNothing);
    expect(find.text('تسجيل الدخول'), findsOneWidget);
    expect(find.text('إعداد الخادم أولاً'), findsOneWidget);
  });
}
