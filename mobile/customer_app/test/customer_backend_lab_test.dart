import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:customer_app/core/api/api_client.dart';
import 'package:customer_app/features/auth/auth_provider.dart';
import 'package:customer_app/features/dashboard/dashboard_provider.dart';
import 'package:customer_app/features/invoices/invoice_provider.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  // This non-widget integration test needs real loopback TCP, not the
  // widget-test HTTP override. All addresses are fixed local CI fixtures.
  HttpOverrides.global = null;
  final enabled = Platform.environment['HADRAMOUT_CUSTOMER_LAB'] == '1';
  test('real customer API: login, subscription, invoice, outage and recovery', () async {
    expect(Platform.environment['GITHUB_ACTIONS'], 'true');
    FlutterSecureStorage.setMockInitialValues({});
    final http = HttpClient()..findProxy = (_) => 'DIRECT';
    final auth = AuthProvider(afterSignIn: () async {});
    final dashboard = DashboardProvider();
    final invoices = InvoiceProvider();
    HttpServer? proxy;
    Future<HttpServer> startProxy(int port) async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, port);
      server.listen((req) async {
        try {
          const allowed = ['/api/customer/auth/login','/api/customer/me','/api/customer/dashboard','/api/customer/invoices'];
          if (!allowed.contains(req.uri.path)) {
            req.response.statusCode = 404; await req.response.close(); return;
          }
          final upstream = await http.openUrl(req.method, Uri.parse('http://127.0.0.1:3001${req.uri}'));
          req.headers.forEach((name, values) {
            if (!['host','connection','transfer-encoding','content-length'].contains(name)) upstream.headers.set(name,values);
          });
          await upstream.addStream(req);
          final response = await upstream.close();
          req.response.statusCode = response.statusCode;
          req.response.headers.contentType = ContentType.json;
          await req.response.addStream(response);
          await req.response.close();
        } catch (_) { try { await req.response.close(); } catch (_) {} }
      });
      return server;
    }
    try {
      proxy = await startProxy(0);
      final port = proxy.port;
      await ApiClient.instance.setBaseUrl('http://127.0.0.1:$port');
      await expectLater(auth.login('9' * 8), throwsA(isA<ApiException>()));
      expect(await auth.login('ci-customer-user', password: 'fixture-only'), isTrue);
      expect(auth.status, AuthStatus.authenticated);
      expect(await auth.fetchMe(), isTrue);
      expect(auth.customer?.name, 'CI Synthetic Customer');
      expect(auth.customer?.isActive, isTrue);
      await dashboard.load();
      await invoices.load();
      expect(dashboard.error, isNull);
      expect(dashboard.data?.unpaidCount, 1);
      expect(dashboard.data?.totalUnpaid, 250);
      expect(invoices.error, isNull);
      expect(invoices.invoices.single.invoiceNumber, 'CI-CUSTOMER-INVOICE');
      expect(invoices.nextUnpaid?.amount, 250);
      final last = dashboard.lastUpdated;
      await proxy.close(force: true);
      proxy = null;
      await dashboard.load(silent: true);
      await invoices.load(force: true);
      expect(dashboard.error, isNotNull);
      expect(dashboard.lastUpdated, last);
      expect(dashboard.data?.unpaidCount, 1);
      expect(invoices.error, isNotNull);
      expect(invoices.invoices.single.amount, 250);
      proxy = await startProxy(port);
      await dashboard.load(silent: true);
      await invoices.load(force: true);
      expect(dashboard.error, isNull);
      expect(invoices.error, isNull);
      expect(invoices.invoices.single.amount, 250);
      expect(auth.status, AuthStatus.authenticated);
    } finally {
      await proxy?.close(force:true);
      http.close(force:true);
      auth.dispose();dashboard.dispose();invoices.dispose();
    }
  }, skip: !enabled, timeout: const Timeout(Duration(minutes: 3)));
}
