import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:admin_app/core/api/api_client.dart';
import 'package:admin_app/core/theme/app_theme.dart';
import 'package:admin_app/core/theme/theme_controller.dart';
import 'package:admin_app/features/auth/auth_provider.dart';
import 'package:admin_app/features/auth/login_screen.dart';
import 'package:admin_app/features/dashboard/dashboard_provider.dart';
import 'package:admin_app/features/invoices/invoice_detail_screen.dart';
import 'package:admin_app/features/invoices/invoice_provider.dart';
import 'package:admin_app/features/more/more_menu_screen.dart';
import 'package:admin_app/features/notifications/notifications_provider.dart';
import 'package:admin_app/features/notifications/notifications_screen.dart';
import 'package:admin_app/features/pppoe/pppoe_detail_screen.dart';
import 'package:admin_app/features/pppoe/pppoe_provider.dart';
import 'package:admin_app/core/guides/guides.dart';
import 'package:admin_app/features/pppoe/pppoe_list_screen.dart';
import 'package:admin_app/features/network_map/network_map_screen.dart';
import 'package:admin_app/features/profile/profile_screen.dart';
import 'package:admin_app/features/registrations/registration_provider.dart';
import 'package:admin_app/features/shell/main_shell.dart';
import 'package:admin_app/features/tickets/ticket_list_screen.dart';
import 'package:admin_app/models/admin_user.dart';
import 'package:admin_app/features/resources/network_resources.dart';
import 'package:admin_app/models/invoice.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:provider/provider.dart';

const _long = 'Muhammad Abdurrahman Wiryawan Kusumadinata';

Map<String, dynamic> _user(int i, String status) => {
      'id': 'u$i',
      'username': 'pelanggan$i',
      'name': i == 1 ? _long : 'Siti Rahmawati $i',
      'phone': '+967 7XX XXX XXX',
      'status': status,
      'customerId': 'TEST-ID-$i',
      'subscriptionType': 'POSTPAID',
      'connectionType': 'PPPOE',
      'expiredAt': '2026-11-0${i}T00:00:00Z',
      'createdAt': '2025-01-17T00:00:00Z',
      'address': 'Perumahan Griya Asri Blok C12 No. $i',
      'ipAddress': '10.20.30.4$i',
      'balance': 0,
      'billingDay': 5,
      'isOnline': status == 'active',
      'profile': {'name': 'Fiber 30 Mbps', 'price': 200000},
      'area': {'name': 'Sukamaju Selatan'},
      'router': {'name': 'MikroTik Pusat'},
    };

Map<String, dynamic> _invoice(int i, String status) => {
      'id': 'i$i',
      'invoiceNumber': 'INV-20261005-000$i',
      'amount': 200000 + i * 25000,
      'status': status,
      'dueDate': '2026-10-0${i}T00:00:00Z',
      'createdAt': '2026-09-0${i}T00:00:00Z',
      'invoiceType': 'MONTHLY',
      'customerName': i == 1 ? _long : 'Siti Rahmawati $i',
      'customerUsername': 'pelanggan$i',
      'customerPhone': '+967 7XX XXX XXX',
      'paymentLink': 'https://isp.test/pay/$i',
      if (status == 'PAID') 'paidAt': '2026-10-02T00:00:00Z',
      'user': {'profile': {'name': 'Fiber 30 Mbps'}, 'area': {'name': 'Sukamaju Selatan'}},
    };

class _Fixtures implements HttpClientAdapter {
  final requests = <RequestOptions>[];

  Object _body(String path) {
    path = path.split('?').first;
    switch (path) {
      case '/api/manual-payments':
        return {'success': true, 'pagination': {'total': 2}, 'data': [{'id': 'm1'}, {'id': 'm2'}]};
      case '/api/network/olts':
        return {'success': true, 'olts': [{'id': 'olt1', 'name': 'OLT Pusat Huawei MA5608T', 'ipAddress': '10.0.0.2', 'latitude': -6.2000, 'longitude': 106.8166, 'status': 'active', 'vendor': 'huawei', 'onlineOnu': 182, 'offlineOnu': 3}]};
      case '/api/network/odcs':
        return {'success': true, 'odcs': [{'id': 'odc1', 'name': 'ODC Sukamaju', 'latitude': '-6.2050', 'longitude': '106.8200', 'oltId': 'olt1', 'ponPort': 1, 'portCount': 16, 'status': 'active', 'olt': {'name': 'OLT Pusat'}}]};
      case '/api/network/odps':
        return {'success': true, 'odps': [
          {'id': 'odp1', 'name': 'ODP-SKM-01', 'latitude': -6.2070, 'longitude': 106.8230, 'odcId': 'odc1', 'portCount': 8, 'status': 'active', 'odc': {'name': 'ODC Sukamaju'}},
          {'id': 'odp2', 'name': 'ODP-SKM-02', 'latitude': -6.2080, 'longitude': 106.8250, 'parentOdpId': 'odp1', 'portCount': 8, 'status': 'maintenance'},
          {'id': 'odp3', 'name': 'ODP tanpa koordinat', 'latitude': 0, 'longitude': 0, 'status': 'active'},
        ]};
      case '/api/network/nodes':
        return {'success': true, 'scopeToken': 'map-test',
          'pagination': {'page': 1, 'limit': 2000, 'total': 1, 'totalPages': 1, 'hasMore': false},
          'data': [{'id': 'jc1', 'type': 'JOINT_CLOSURE', 'code': 'JC-01', 'name': 'JC Simpang', 'latitude': -6.2030, 'longitude': 106.8180, 'status': 'active', 'upstreamId': 'olt1'}]};
      case '/api/customers/with-location':
        return {'success': true, 'scopeToken': 'map-test',
          'pagination': {'page': 1, 'limit': 2000, 'total': 2, 'totalPages': 1, 'hasMore': false},
          'data': [
          {'type': 'CUSTOMER', 'id': 'u1', 'username': 'pelanggan1', 'name': _long, 'latitude': -6.2075, 'longitude': 106.8240, 'status': 'active', 'pppoe_profiles': 'Fiber 30 Mbps', 'odpName': 'ODP-SKM-01', 'odpCoordinates': {'latitude': -6.2070, 'longitude': 106.8230}},
          {'type': 'CUSTOMER', 'id': 'u2', 'username': 'pelanggan2', 'name': 'Siti', 'latitude': -6.2085, 'longitude': 106.8255, 'status': 'isolated', 'pppoe_profiles': 'Fiber 20 Mbps'},
        ]};
      case '/api/dashboard/stats':
        return {
          'success': true,
          'stats': {
            'totalPppoeUsers': 1240, 'activePppoeUsers': 1180, 'activeSessionsPPPoE': 1102, 'activeSessionsHotspot': 37,
            'unusedVouchers': 450, 'isolatedCount': 21, 'suspendedCount': 3, 'newRegistrations': 4,
            'upcomingInvoices': [
              {'invoiceNumber': 'INV-20261005-0001', 'customerName': _long, 'customerUsername': 'u1', 'amount': 250000, 'dueDate': '2026-10-05T00:00:00Z', 'status': 'OVERDUE', 'daysUntilDue': -8},
            ],
            'invoiceRevenueFormatted': '182,750,000 ر.ي', 'invoiceRevenueTodayFormatted': '4,500,000 ر.ي',
            'voucherRevenueFormatted': '3,450,000 ر.ي', 'voucherRevenueTodayFormatted': '120,000 ر.ي',
            'invoiceCountToday': 18, 'invoiceCountMonth': 1150, 'unpaidInvoicesCount': 96,
          },
          'activities': [],
          'systemStatus': {'radius': true, 'database': true, 'api': true},
        };
      case '/api/pppoe/areas':
        return {'areas': [{'id': 'a1', 'name': 'منطقة الاختبار', '_count': {'users': 3}}]};
      case '/api/pppoe/users':
        return {
          'users': [_user(1, 'active'), _user(2, 'isolated'), _user(3, 'active'), _user(4, 'stop')],
          'total': 4,
          'totalPages': 1,
        };
      case '/api/pppoe/users/u1':
        return {'user': _user(1, 'active'), 'activeSession': {'framedipaddress': '10.20.30.41', 'acctstarttime': '2026-10-15T01:00:00Z'}};
      case '/api/invoices':
        return {
          'invoices': [_invoice(1, 'OVERDUE'), _invoice(2, 'PENDING'), _invoice(3, 'PAID')],
          'totalPages': 1,
          'stats': {'total': 1150, 'unpaid': 96, 'paid': 1054, 'pending': 75, 'overdue': 21, 'totalUnpaidAmount': 19200000, 'totalPaidAmount': 182750000},
        };
      case '/api/notifications':
        return {
          'success': true,
          'unreadCount': 2,
          'notifications': [
            {'id': 'n1', 'title': 'دفعة واردة', 'message': 'تم سداد الفاتورة INV-20261005-0002 بمبلغ 225,000 ر.ي', 'type': 'payment', 'isRead': false, 'createdAt': '2026-10-15T02:00:00Z', 'link': '/admin/invoices?status=paid&invoiceNumber=INV-20261005-0002'},
            {'id': 'n2', 'title': 'Registrasi baru', 'message': 'Andi Pratama mendaftar paket Fiber 30 Mbps', 'type': 'registration', 'isRead': true, 'createdAt': '2026-10-14T02:00:00Z'},
          ],
        };
      case '/api/tickets':
        return {
          'success': true,
          'data': [
            {'id': 't1', 'ticketNumber': 'TKT-20261014-0003', 'subject': 'Internet putus-putus sejak kemarin sore', 'status': 'OPEN', 'priority': 'HIGH', 'customerName': _long, 'createdAt': '2026-10-14T09:00:00Z'},
          ],
        };
    }
    return {'success': true, 'data': []};
  }

  @override
  Future<ResponseBody> fetch(RequestOptions o, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    requests.add(o);
    return ResponseBody.fromString(jsonEncode(_body(o.path)), 200, headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    });
  }

  @override
  void close({bool force = false}) {}
}

final _shotKey = GlobalKey();

Future<void> _shot(WidgetTester tester, String name) async {
  final dir = Platform.environment['SHOT_DIR'];
  if (dir == null) return;
  await tester.runAsync(() async {
    final boundary = _shotKey.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    final image = await boundary.toImage(pixelRatio: 2);
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    await File('$dir/$name.png').writeAsBytes(bytes!.buffer.asUint8List());
  });
}

void main() {
  setUpAll(() async {
    await initializeDateFormatting('ar', null);
    // Load the bundled guides here, on real time: a load started inside a
    // test's fake clock never completes, and the cached future would hang
    // every later test.
    await GuideBook.load();
    final jakarta = FontLoader('Cairo')..addFont(rootBundle.load('assets/fonts/Cairo-Regular.ttf'));
    await jakarta.load();
    final iconFile = File('${Platform.environment['FLUTTER_ROOT'] ?? 'C:/flutter'}/bin/cache/artifacts/material_fonts/materialicons-regular.otf');
    if (iconFile.existsSync()) {
      final icons = FontLoader('MaterialIcons')..addFont(Future.value(ByteData.sublistView(iconFile.readAsBytesSync())));
      await icons.load();
    }
  });

  setUp(() => ApiClient.instance.initForTest(_Fixtures()));

  Future<void> pump(WidgetTester tester, Widget screen, bool dark, double width, {AdminUser? user}) async {
    tester.view.physicalSize = Size(width, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MultiProvider(
        providers: [
          ChangeNotifierProvider(create: (_) => ThemeController()),
          ChangeNotifierProvider(create: (_) => AuthProvider()..user = user ?? AdminUser(id: '1', username: 'admin', name: 'Rina Kartika', role: 'SUPER_ADMIN')),
          ChangeNotifierProvider(create: (_) => DashboardProvider()),
          ChangeNotifierProvider(create: (_) => PppoeProvider()),
          ChangeNotifierProvider(create: (_) => InvoiceProvider()),
          ChangeNotifierProvider(create: (_) => RegistrationProvider()),
          ChangeNotifierProvider(create: (_) => NotificationsProvider()),
        ],
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: dark ? AppTheme.dark : AppTheme.light,
          home: RepaintBoundary(key: _shotKey, child: screen),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));
  }

  final invoice = Invoice.fromJson(_invoice(1, 'OVERDUE'));
  final screens = <String, Widget Function()>{
    'login': () => const LoginScreen(),
    'shell': () => const MainShell(),
    'pppoe-detail': () => const PppoeDetailScreen(userId: 'u1'),
    'invoice-detail': () => InvoiceDetailScreen(invoice: invoice),
    'notifications': () => const NotificationsScreen(),
    'tickets': () => const TicketListScreen(),
    'profile': () => const ProfileScreen(),
    'network-map': () => const NetworkMapScreen(baseLayer: SizedBox.shrink()),
    'guide-hub': () => const GuideHubScreen(),
  };
  final tabs = {'pelanggan': 'المشتركون', 'jaringan': 'الشبكات', 'home': 'الرئيسية', 'lainnya': 'المزيد'};

  // Role templates as seeded (backend/prisma/seeds/permissions.ts).
  const finance = {
    'dashboard.view', 'dashboard.stats', 'invoices.view', 'invoices.create', 'invoices.edit', 'invoices.delete', 'invoices.approve',
    'customers.view', 'keuangan.view', 'keuangan.create', 'keuangan.edit', 'keuangan.delete', 'keuangan.categories',
    'reports.view', 'reports.export', 'reports.financial', 'notifications.view',
  };
  const customerService = {
    'dashboard.view', 'customers.view', 'customers.create', 'customers.edit', 'customers.isolate', 'invoices.view', 'invoices.create',
    'registrations.view', 'registrations.approve', 'registrations.reject', 'whatsapp.view', 'whatsapp.send', 'notifications.view',
    'hotspot.view', 'vouchers.view', 'vouchers.generate', 'sessions.view',
  };
  const marketing = {
    'dashboard.view', 'dashboard.stats', 'customers.view', 'registrations.view', 'hotspot.view', 'hotspot.manage', 'vouchers.view',
    'vouchers.generate', 'whatsapp.view', 'whatsapp.send', 'whatsapp.broadcast', 'whatsapp.templates', 'reports.view', 'reports.export',
    'notifications.view',
  };
  AdminUser staff(String role, Set<String> perms) => AdminUser(id: '2', username: 'staf', name: 'Dewi Lestari', role: role, permissions: perms);

  testWidgets('a transfer under review has no cash, reminder or payment link action', (tester) async {
    final held = Invoice.fromJson({..._invoice(1, 'OVERDUE'), 'transferPending': true});
    await pump(tester, InvoiceDetailScreen(invoice: held), false, 360);
    expect(find.text('قيد مراجعة الإدارة'), findsOneWidget);
    expect(find.byTooltip('إرسال تذكير'), findsNothing);
    expect(find.text('تعيين كمدفوعة'), findsNothing);
    expect(find.text('مشاركة الرابط'), findsNothing);
    expect(find.text(held.paymentLink!), findsNothing);
  });

  testWidgets('Keuangan sees billing tools, not network or customer setup', (tester) async {
    await pump(tester, const MainShell(), false, 360, user: staff('FINANCE', finance));
    expect(find.text('الدفع'), findsOneWidget);
    expect(find.text('مشترك جديد'), findsNothing);
    expect(find.text('Kasir QRIS'), findsNothing);
    expect(find.text('خريطة الشبكة'), findsNothing);
    await tester.tap(find.widgetWithText(NavigationDestination, 'المزيد'));
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('الفاتورة'), findsWidgets);
    await _searchMenu(tester, 'المدفوعات اليدو');
    expect(find.text('المدفوعات اليدوية'), findsOneWidget);
    await _searchMenu(tester, 'ستارلي');
    expect(find.text('ستارلينك'), findsNothing);
    await _searchMenu(tester, 'جرد أجهزة');
    expect(find.text('جرد أجهزة الشبكة'), findsNothing);
    await _searchMenu(tester, 'الراوترات');
    expect(find.text('الراوترات / NAS'), findsNothing);
    await _searchMenu(tester, 'الموظفون');
    expect(find.text('الموظفون والفريق'), findsNothing);
  });

  testWidgets('Customer service sees customer tools, not finance', (tester) async {
    await pump(tester, const MainShell(), false, 360, user: staff('CUSTOMER_SERVICE', customerService));
    expect(find.text('مشترك جديد'), findsOneWidget);
    expect(find.text('الجلسات النشطة'), findsOneWidget);
    expect(find.text('الدفع'), findsNothing);
    await tester.tap(find.widgetWithText(NavigationDestination, 'المزيد'));
    await tester.pump(const Duration(seconds: 1));
    await _searchMenu(tester, 'الاعتماد');
    expect(find.text('الاعتمادات'), findsOneWidget);
    await _searchMenu(tester, 'Provider W');
    expect(find.text('Provider WhatsApp'), findsNothing);
  });

  testWidgets('Marketing has no Tagihan tab and no network menus', (tester) async {
    await pump(tester, const MainShell(), false, 360, user: staff('MARKETING', marketing));
    expect(find.widgetWithText(NavigationDestination, 'الفاتورة'), findsNothing);
    expect(find.text('إنشاء كروت'), findsOneWidget);
    expect(find.text('مشترك جديد'), findsNothing);
    await tester.tap(find.widgetWithText(NavigationDestination, 'المزيد'));
    await tester.pump(const Duration(seconds: 1));
    await _searchMenu(tester, 'Template WhatsA');
    expect(find.text('Template WhatsApp'), findsOneWidget);
    await _searchMenu(tester, 'المدفوعات اليدو');
    expect(find.text('المدفوعات اليدوية'), findsNothing);
    await _searchMenu(tester, 'الجلسات النش');
    expect(find.text('الجلسات النشطة'), findsNothing);
  });

  for (final tools in [false, true]) {
    for (final role in ['denied', 'branch', 'global']) {
      testWidgets('PPPoE areas from ${tools ? "tools" : "more"} for $role', (tester) async {
        final api = _Fixtures();
        ApiClient.instance.initForTest(api);
        final global = role == 'global';
        final user = AdminUser.verified(const {'id': 'u', 'role': 'SUPER_ADMIN'}, {
          'success': true, 'userId': 'u', 'global': global, 'role': global ? 'SUPER_ADMIN' : 'CUSTOMER_SERVICE',
          'permissions': [if (role == 'branch') 'customers.view', 'customers.edit', 'customers.delete', 'global'],
        })!;
        await pump(tester, tools ? const PppoeListScreen() : const MoreMenuScreen(), false, 390, user: user);
        if (tools) {
          await tester.tap(find.byTooltip('الأدوات'));
          await tester.pumpAndSettle();
        } else {
          await _searchMenu(tester, 'المناط');
        }
        final areas = find.text('المناطق');
        final calls = api.requests.where((r) => r.path == '/api/pppoe/areas');
        if (role == 'denied') {
          expect(areas, findsNothing);
          expect(calls, isEmpty);
          return;
        }
        await tester.tap(areas);
        await tester.pumpAndSettle();
        expect(find.text('3 مشترك'), findsOneWidget);
        expect(find.text('إضافة المنطقة'), global ? findsOneWidget : findsNothing);
        await tester.tap(find.text('منطقة الاختبار'));
        await tester.pumpAndSettle();
        expect(find.text('اسم المنطقة'), findsOneWidget);
        expect(find.text('Edit'), global ? findsOneWidget : findsNothing);
        expect(find.text('حذف'), global ? findsOneWidget : findsNothing);
        expect(calls.single.method, 'GET');
      });
    }
  }

  testWidgets('a branch account cannot read the global inbox', (tester) async {
    final api = _Fixtures();
    ApiClient.instance.initForTest(api);
    await pump(tester, const NotificationsScreen(), false, 360, user: staff('VIEWER', {'notifications.view', 'invoices.view'}));
    expect(find.text('الإشعارات غير متاحة لصلاحيات هذا الحساب.'), findsOneWidget);
    expect(api.requests, isEmpty);
  });

  testWidgets('global inbox routes the paid invoice link after reading the notice', (tester) async {
    final api = _Fixtures();
    ApiClient.instance.initForTest(api);
    await pump(tester, const NotificationsScreen(), false, 360);
    await tester.tap(find.text('دفعة واردة'));
    await tester.pumpAndSettle();
    final query = api.requests.singleWhere((r) => r.path == '/api/invoices').queryParameters;
    expect(query['status'], 'PAID');
    expect(query['search'], 'INV-20261005-0002');
  });

  test('the server identity and current role control grants and transfer decisions', () {
    const cached = {'id': 'u', 'role': 'SUPER_ADMIN'};
    final grants = <String, dynamic>{
      'success': true, 'userId': 'u', 'global': false, 'role': 'FINANCE',
      'permissions': ['invoices.edit', 'invoices.view', 'global'],
    };
    final staff = AdminUser.verified(cached, grants)!;
    expect(staff.isSuperAdmin, isFalse);
    expect(staff.can('global'), isFalse);
    expect(staff.canReviewTransfers, isFalse);
    expect(AdminUser.verified(cached, {...grants, 'userId': 'other'}), isNull);
    expect(AdminUser.verified(cached, {...grants, 'global': true}), isNull);
    expect(AdminUser.verified(cached, {...grants, 'warning': 'denied'}), isNull);
    expect(AdminUser.verified(cached, {...grants, 'permissions': ['invoices.view', 'invoices.approve']})!.canReviewTransfers, isTrue);
    expect(AdminUser.verified(cached, {...grants, 'permissions': ['invoices.approve']})!.canReviewTransfers, isFalse);
  });

  for (final allowed in [false, true]) {
    testWidgets('invoice notifications honor view access and keep the paid filter (allowed=$allowed)', (tester) async {
      final api = _Fixtures();
      ApiClient.instance.initForTest(api);
      final user = staff('VIEWER', {'notifications.view', if (allowed) 'invoices.view'});
      await pump(tester, Scaffold(body: Builder(builder: (context) => TextButton(
        onPressed: () => openAdminNotificationLink(context, '/admin/invoices?status=paid&invoiceNumber=INV-20261005-0002'),
        child: const Text('دفعة واردة'),
      ))), false, 360, user: user);
      await tester.tap(find.text('دفعة واردة'));
      await tester.pumpAndSettle();
      final invoices = api.requests.where((r) => r.path == '/api/invoices');
      expect(api.requests.every((r) => r.method == 'GET'), isTrue);
      if (allowed) {
        expect(invoices.single.queryParameters['status'], 'PAID');
        expect(invoices.single.queryParameters['search'], 'INV-20261005-0002');
      } else {
        expect(invoices, isEmpty);
        expect(find.textContaining('صلاحيات هذا الحساب'), findsOneWidget);
      }
    });
  }

  test('menu and direct links use the same grants, inactive devices have no live operations', () {
    final limited = staff('CUSTOMER_SERVICE', customerService);
    expect(adminLinkReason(limited, '/admin/hotspot/voucher'), isNull);
    expect(adminLinkReason(limited, '/admin/sessions/hotspot'), isNull);
    expect(adminLinkReason(limited, '/admin/network/routers'), isNotNull);
    expect(adminLinkReason(limited, '/admin/network/olt'), isNotNull);
    expect(adminLinkReason(null, '/admin/sessions'), isNotNull);
    final router = <String, dynamic>{'id': 'test', 'type': 'mikrotik', 'isActive': true, 'ipAddress': '192.0.2.1'};
    expect(supportsRouterApi(router), isTrue);
    expect(supportsRouterApi({...router, 'type': 'gateway'}), isFalse);
    expect(supportsRouterApi({...router, 'isActive': false}), isFalse);
    expect(supportsRouterApi({...router, 'ipAddress': ''}), isFalse);
  });

  testWidgets('unknown permissions hide permission-gated destinations', (tester) async {
    await pump(tester, const MainShell(), false, 360, user: AdminUser(id: '3', username: 'lama', name: 'Akun Lama', role: 'FINANCE'));
    expect(find.text('Kasir QRIS'), findsNothing);
    expect(find.widgetWithText(NavigationDestination, 'الشبكات'), findsNothing);
  });

  for (final (width, dark) in [(360.0, false), (360.0, true), (320.0, false)]) {
    final label = '${width.toInt()}-${dark ? 'dark' : 'light'}';
    for (final MapEntry(key: name, value: build) in screens.entries) {
      testWidgets('$name renders without overflow at $label', (tester) async {
        await pump(tester, build(), dark, width);
        await _shot(tester, 'a-$name-$label');
        expect(tester.takeException(), isNull);
      });
    }
    testWidgets('دليل الاستخدام button opens the guide of a scoped screen at $label', (tester) async {
      await pump(tester, const GuideScope(path: '/admin/pppoe/users', child: PppoeListScreen()), dark, width);
      // The guides loaded in setUpAll, outside the test clock; their result
      // reaches the FutureBuilder once the real event loop turns.
      await tester.runAsync(() => Future<void>.delayed(Duration.zero));
      await tester.pump();
      await tester.tap(find.byTooltip('دليل الاستخدام'));
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pump(const Duration(milliseconds: 500));
      await _shot(tester, 'a-guide-sheet-$label');
      expect(find.text('مشتركو PPPoE'), findsWidgets);
      expect(find.text('طريقة الاستخدام'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
    testWidgets('Pusat دليل الاستخدام lists setup steps and searches at $label', (tester) async {
      await pump(tester, const GuideHubScreen(), dark, width);
      await tester.runAsync(() => Future<void>.delayed(Duration.zero));
      await tester.pump();
      expect(find.text('خطوات الإعداد الأولى'), findsOneWidget);
      expect(find.text('إعداد بيانات الشركة'), findsOneWidget);
      await _shot(tester, 'a-guide-hub-$label');
      await tester.enterText(find.byType(TextField), 'إعدادات العزل');
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('خطوات الإعداد الأولى'), findsNothing);
      expect(find.text('إعدادات العزل'), findsNWidgets(2));
      await tester.enterText(find.byType(TextField), 'zzzz');
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.textContaining('لا يوجد دليل يطابق'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
    testWidgets('no دليل الاستخدام button without a guide at $label', (tester) async {
      await pump(tester, const PppoeListScreen(), dark, width);
      expect(find.byTooltip('دليل الاستخدام'), findsNothing);
    });
    for (final MapEntry(key: name, value: tab) in tabs.entries) {
      testWidgets('tab $name renders without overflow at $label', (tester) async {
        await pump(tester, const MainShell(), dark, width);
        await tester.tap(find.widgetWithText(NavigationDestination, tab));
        await tester.pump(const Duration(seconds: 1));
        await tester.pump(const Duration(seconds: 1));
        await _shot(tester, 'a-tab-$name-$label');
        expect(tester.takeException(), isNull);
      });
    }
  }

  // Fase 12: skala teks besar. Berlabel `textscale` agar dijalankan terpisah
  // (lihat dart_test.yaml dan workflow); hasilnya dipakai memperbaiki overflow.
  for (final scale in [1.5, 2.0]) {
    for (final MapEntry(key: name, value: tab) in tabs.entries) {
      testWidgets('tab $name at text scale $scale', tags: ['textscale'], (tester) async {
        tester.platformDispatcher.textScaleFactorTestValue = scale;
        addTearDown(tester.platformDispatcher.clearAllTestValues);
        await pump(tester, const MainShell(), false, 360);
        await tester.tap(find.widgetWithText(NavigationDestination, tab));
        await tester.pump(const Duration(seconds: 1));
        await tester.pump(const Duration(seconds: 1));
        expect(tester.takeException(), isNull);
      });
    }
  }
}

/// Menu Lainnya dikelompokkan dan kategorinya tertutup; cari lewat kolom
/// pencarian agar tes tidak bergantung pada kategori mana yang terbuka.
Future<void> _searchMenu(WidgetTester tester, String query) async {
  await tester.enterText(find.byType(TextField).first, query);
  await tester.pump(const Duration(milliseconds: 600));
}
