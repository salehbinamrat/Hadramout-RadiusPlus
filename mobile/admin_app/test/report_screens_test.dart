import 'dart:convert';

import 'package:admin_app/core/api/api_client.dart';
import 'package:admin_app/core/crud/crud_list_screen.dart';
import 'package:admin_app/core/theme/app_theme.dart';
import 'package:admin_app/features/reports/report_screens.dart';
import 'package:admin_app/features/network_hub/network_hub_screen.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'test_support.dart';
import 'package:intl/date_symbol_data_local.dart';

/// Answers each request with the JSON the matching backend route returns,
/// shaped from the route source, and records what was asked for.
class _Fixtures implements HttpClientAdapter {
  final requests = <Uri>[];
  bool multiPage = false;

  static const _long = 'مشترك لاختبار عرض الأسماء الطويلة ضمن النطاق التجريبي';

  Object _body(Uri uri) => switch (uri.path) {
    '/api/admin/laporan' => {
      'success': true,
      'type': uri.queryParameters['type'],
      'meta': {
        'total': multiPage ? 101 : 1,
        'totalPages': multiPage ? 2 : 1,
        'page': int.parse(uri.queryParameters['page']!),
        'limit': int.parse(uri.queryParameters['limit']!),
        'truncated': false,
        'hasMore': multiPage && uri.queryParameters['page'] == '1',
        'snapshot': 'fixture-snapshot',
      },
      'rows': [
        for (var i = 0; i < (multiPage && uri.queryParameters['page'] == '1' ? 100 : 1); i++)
        {
          'رقم الفاتورة': 'INV-20261001-0001',
          'اسم المشترك': _long,
          'اسم المستخدم': 'testuser01',
          'الهاتف': 'TEST-PHONE',
          'المبلغ': 250000,
          'المبلغ (ر.ي)': '250,000 ر.ي',
          'Status': 'OVERDUE',
          'النوع': 'شهري',
          'تاريخ الاستحقاق': '10/10/2026',
          'تاريخ السداد': '-',
          'تاريخ الإنشاء': '01/10/2026',
          'ملاحظة': '-',
        },
      ],
      'summary': {
        'total': multiPage ? 101 : 1, 'paid': 0, 'pending': 0, 'overdue': 1, 'totalAmount': 250000, 'paidAmount': 0,
        if (uri.queryParameters['type'] == 'payment') ...{
          'collectedAmount': 0, 'internalAmount': 250000, 'settledAmount': 250000,
        },
      },
    },
    '/api/hotspot/rekap-voucher' => {
      'rekap': [
        {
          'batchCode': 'BATCH-20261001-ABCDEFGHIJ',
          'createdAt': '2026-10-01T03:00:00.000Z',
          'firstLoginAt': null,
          'agent': {'id': 'a1', 'name': _long, 'phone': 'TEST-CONTACT'},
          'profile': {'id': 'p1', 'name': 'باقة يوم واحد بسرعة 5 ميجابت'},
          'router': {'id': 'r1', 'name': 'راوتر المركز'},
          'totalQty': 50,
          'stock': 20,
          'active': 10,
          'expired': 20,
          'sold': 30,
          'sellingPrice': null,
          'unestablishedCount': 1,
          'costPrice': 4000,
          'resellerFee': 1000,
          'totalRevenue': 150000,
          'agentProfit': 30000,
          'adminEarnings': 120000,
        },
      ],
      'dailyBreakdown': [],
      'mode': 'all',
      'agents': [
        {'id': 'a1', 'name': _long},
      ],
      'profiles': [],
    },
    '/api/hotspot/agent-report' => {
      'type': uri.queryParameters['type'],
      'periodLabel': 'الاثنين، 12 أكتوبر 2026',
      'report': [
        {
          'agentId': 'a1',
          'agentName': _long,
          'agentPhone': 'TEST-CONTACT',
          'isActive': false,
          'balance': 1250000,
          'router': {'id': 'r1', 'name': 'راوتر المركز'},
          'totalGenerated': 50,
          'waiting': 20,
          'active': 10,
          'expired': 20,
          'sold': 30,
          'totalRevenue': 150000,
          'totalCommission': 30000,
          'adminEarnings': 120000,
          'salesCount': 3,
          'totalSalesAmount': 15000,
          'paidCount': 2,
          'paidAmount': 10000,
          'unpaidCount': 1,
          'unpaidAmount': 5000,
          'currentStock': 20,
          'stockValue': 80000,
          'profileBreakdown': [
            {'profileName': 'باقة يوم واحد', 'generated': 50, 'waiting': 20, 'active': 10, 'expired': 20, 'sold': 30, 'revenue': 150000, 'commission': 30000},
          ],
        },
      ],
      'summary': {
        'totalAgents': 1,
        'totalGenerated': 50,
        'totalSold': 30,
        'totalRevenue': 150000,
        'totalCommission': 30000,
        'totalAdminEarnings': 120000,
        'totalStock': 20,
        'totalStockValue': 80000,
        'totalSalesAmount': 15000,
        'totalPaidAmount': 10000,
        'totalUnpaidAmount': 5000,
      },
      'agents': [
        {'id': 'a1', 'name': _long},
      ],
    },
    '/api/admin/isolated-users' => {
      'success': true,
      'data': [
        {
          'id': 'u1',
          'username': 'testuser01',
          'name': _long,
          'phone': 'TEST-PHONE',
          'status': 'isolated',
          'expiredAt': '2026-10-01T00:00:00.000Z',
          'customerId': 'TEST-ID',
          'areaName': 'منطقة تريم - حضرموت',
          'profileName': 'FIBER-100MBPS-UNLIMITED',
          'profilePrice': 250000,
          'unpaidInvoicesCount': 1,
          'totalUnpaid': 250000,
          'unpaidInvoices': [
            {'id': 'i1', 'amount': 250000, 'invoiceNumber': 'INV-20261001-0001', 'dueDate': '2026-10-10T00:00:00.000Z', 'status': 'OVERDUE', 'paymentLink': null, 'paymentToken': 'tok123'},
          ],
          'isOnline': true,
          'ipAddress': '10.255.0.12',
          'loginTime': '2026-10-12T01:00:00.000Z',
          'nasIp': '10.0.0.1',
        },
      ],
      'stats': {},
    },
    _ => {'error': 'no fixture for ${uri.path}'},
  };

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    requests.add(options.uri);
    final body = _body(options.uri);
    final status = body is Map && body['error'] != null ? 404 : 200;
    return ResponseBody.fromString(jsonEncode(body), status, headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    });
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  late _Fixtures fixtures;

  setUpAll(() async {
    await initializeDateFormatting('ar', null);
    final loader = FontLoader('Cairo')..addFont(rootBundle.load('assets/fonts/Cairo-Regular.ttf'));
    await loader.load();
  });

  setUp(() {
    fixtures = _Fixtures();
    ApiClient.instance.initForTest(fixtures);
  });

  Future<void> pump(WidgetTester tester, Widget screen, ThemeData theme, double width) async {
    tester.view.physicalSize = Size(width, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(AuthMaterialApp(theme: theme, home: screen));
    await tester.pumpAndSettle();
  }

  // Chip rows scroll sideways on narrow phones; bring the chip into view first.
  Future<void> tapChip(WidgetTester tester, String label) async {
    final chip = find.text(label).first;
    await tester.ensureVisible(chip);
    await tester.pumpAndSettle();
    await tester.tap(chip);
    await tester.pumpAndSettle();
  }

  Future<void> openFirstTileAndClose(WidgetTester tester, Finder tile, String expectInSheet) async {
    await tester.tap(tile.last);
    await tester.pumpAndSettle();
    expect(find.text(expectInSheet), findsWidgets);
    await tester.tapAt(const Offset(10, 10));
    await tester.pumpAndSettle();
  }

  testWidgets('changing sessions clears report rows and disables the old export', (tester) async {
    await pump(tester, const LaporanScreen(), AppTheme.light, 360);
    expect(find.text('إجمالي الفواتير'), findsOneWidget);
    ApiClient.instance.uploads.invalidate();
    await tester.pumpAndSettle();
    expect(find.text('إجمالي الفواتير'), findsNothing);
    final exportButton = find.byWidgetPredicate((w) => w is IconButton && w.tooltip == 'تصدير CSV');
    expect(tester.widget<IconButton>(exportButton).onPressed, isNull);
  });

  testWidgets('Laporan preserves snapshot and date filters while paging', (tester) async {
    fixtures.multiPage = true;
    await pump(tester, const LaporanScreen(), AppTheme.light, 360);
    final first = fixtures.requests.last.queryParameters;
    expect(first['page'], '1');
    expect(first['limit'], '100');
    await tester.tap(find.text('التالي'));
    await tester.pumpAndSettle();
    final second = fixtures.requests.last.queryParameters;
    expect(second['page'], '2');
    expect(second['snapshot'], 'fixture-snapshot');
    expect(second['dateFrom'], first['dateFrom']);
    expect(second['dateTo'], first['dateTo']);
    expect(find.text('2 / 2'), findsOneWidget);
    await tapChip(tester, 'حسب الفني');
    expect(fixtures.requests.last.queryParameters['type'], 'installer');
    expect(fixtures.requests.last.queryParameters['page'], '1');
    expect(fixtures.requests.last.queryParameters.containsKey('snapshot'), isFalse);
  });

  for (final width in [320.0, 360.0]) {
    for (final theme in {'light': AppTheme.light, 'dark': AppTheme.dark}.entries) {
      final label = '${width.toInt()}dp ${theme.key}';

      testWidgets('Laporan renders, switches type, opens a row at $label', (tester) async {
        await pump(tester, const LaporanScreen(), theme.value, width);
        expect(find.text('مدفوعة'), findsOneWidget);
        expect(find.text('متأخرة'), findsWidgets);
        await openFirstTileAndClose(tester, find.text('250,000 ر.ي'), 'INV-20261001-0001');
        await tapChip(tester, 'الدفع');
        expect(fixtures.requests.last.queryParameters['type'], 'payment');
        expect(fixtures.requests.last.queryParameters['status'], 'completed');
        expect(find.text('المقبوض الخارجي'), findsOneWidget);
        expect(find.text('التسويات الداخلية'), findsOneWidget);
        expect(find.text('إجمالي التسويات'), findsOneWidget);
        await tester.tap(find.byTooltip('الحالة'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('كل محاولات الدفع'));
        await tester.pumpAndSettle();
        expect(fixtures.requests.last.queryParameters['status'], 'all');
        expect(fixtures.requests.last.queryParameters['page'], '1');
        expect(fixtures.requests.last.queryParameters.containsKey('snapshot'), isFalse);
      });

      testWidgets('Rekap Voucher renders batches and sends period params at $label', (tester) async {
        await pump(tester, const RekapVoucherScreen(), theme.value, width);
        expect(find.text('BATCH-20261001-ABCDEFGHIJ'), findsOneWidget);
        expect(find.text('بيع 30 من 50 · المتبقي 20'), findsOneWidget);
        expect(find.text('كروت ببيانات سعر ناقصة'), findsOneWidget);
        await openFirstTileAndClose(tester, find.text('BATCH-20261001-ABCDEFGHIJ'), 'السعر لكل كرت');
        await tapChip(tester, 'هذا الأسبوع');
        final week = DateTime.parse(fixtures.requests.last.queryParameters['week']!);
        expect(week.weekday, DateTime.monday);
      });

      testWidgets('Laporan Agent renders and opens breakdown at $label', (tester) async {
        await pump(tester, const AgentReportScreen(), theme.value, width);
        expect(find.text('غير نشط'), findsOneWidget);
        expect(find.text('الاثنين، 12 أكتوبر 2026'), findsOneWidget);
        await openFirstTileAndClose(tester, find.text('30 مبيعًا · المخزون 20'), 'الكروت المنشأة في هذه الفترة');
        await tapChip(tester, 'الشهر الماضي');
        expect(fixtures.requests.last.queryParameters['type'], 'monthly');
      });

      testWidgets('Pelanggan Terisolir list, filter and detail at $label', (tester) async {
        await pump(tester, CrudListScreen(config: isolatedUsersConfig()), theme.value, width);
        expect(find.text('متأخرات المشتركين المعزولين'), findsOneWidget);
        await tapChip(tester, 'غير متصل');
        expect(find.text('@testuser01 · FIBER-100MBPS-UNLIMITED'), findsNothing);
        await tapChip(tester, 'متصل');
        await tester.tap(find.text('@testuser01 · FIBER-100MBPS-UNLIMITED'));
        await tester.pumpAndSettle();
        expect(find.text('معرّف المشترك'), findsOneWidget);
        final sheet = find.byType(Scrollable).last;
        await tester.dragUntilVisible(find.text('الاتصال'), sheet, const Offset(0, -150));
        await tester.dragUntilVisible(find.text('الفواتير غير المدفوعة'), sheet, const Offset(0, -150));
        expect(find.text('INV-20261001-0001'), findsOneWidget);
        await tester.dragUntilVisible(find.text('إرسال رابط الدفع'), sheet, const Offset(0, -150));
        await tester.tap(find.text('إرسال رابط الدفع'));
        await tester.pumpAndSettle();
        // Token-only invoices get a link on the server the app is signed in to.
        expect(find.textContaining('https://isp.test/pay/tok123'), findsOneWidget);
        expect(find.text('TEST-PHONE'), findsOneWidget);
      });

      testWidgets('Network hub exposes only supported routes and no fiber operations at $label', (tester) async {
        await pump(tester, const NetworkHubScreen(), theme.value, width);
        expect(find.text('خريطة الشبكة'), findsOneWidget);
        expect(find.text('الجلسات المتصلة'), findsOneWidget);
        expect(find.text('الراوترات / NAS'), findsOneWidget);
        expect(find.text('جرد أجهزة الشبكة'), findsOneWidget);
        expect(find.text('ستارلينك'), findsOneWidget);
        expect(find.byType(ListTile), findsNWidgets(5));
        for (final oldLabel in ['Trace Fiber', 'Telusuri Fiber', 'ODC', 'ODP', 'Core Fiber']) {
          expect(find.text(oldLabel), findsNothing);
        }
        expect(fixtures.requests.where((uri) => RegExp(r'/api/network/(trace|cores|cables|splices|odcs|odps)').hasMatch(uri.path)), isEmpty);
        expect(tester.takeException(), isNull);
      });
    }
  }
}
