import '../../core/formatters.dart';

typedef DishRow = Map<String, dynamic>;

const _alerts = {
  'dishIsHeating': 'تسخين الصحن',
  'dishThermalThrottle': 'تقييد الأداء بسبب الحرارة',
  'dishThermalShutdown': 'إيقاف حراري',
  'powerSupplyThermalThrottle': 'ارتفاع حرارة مزوّد الطاقة',
  'motorsStuck': 'تعطّل المحركات',
  'mastNotNearVertical': 'ميل حامل الصحن',
  'slowEthernetSpeeds': 'بطء وصلة إيثرنت',
  'softwareInstallPending': 'تحديث ينتظر إعادة التشغيل',
  'movingTooFastForPolicy': 'تجاوز سرعة الحركة المسموح بها',
  'obstructed': 'عوائق أمام الصحن',
};

String dishAlerts(Object? codes, {bool recovered = false}) {
  if (codes is! List || !codes.every((key) => key is String)) return 'غير متاحة';
  if (codes.isEmpty) return recovered ? 'لا يوجد تعافٍ مسجّل' : 'لا توجد تنبيهات مسجّلة';
  return codes.map((key) => _alerts[key] ?? 'تنبيه غير مصنّف').join('، ');
}

String dishRestriction(String? code) => switch (code) {
  'OKAY' => 'لم يُبلّغ عن قيود',
  'NO_ACTIVE_ACCOUNT' => 'لا يوجد اشتراك نشط',
  'ACCOUNT_DISABLED' => 'الحساب معطّل',
  'TOO_FAR_FROM_SERVICE_ADDRESS' => 'بعيد عن عنوان الخدمة',
  'DATA_OVERAGE_SANDBOX_POLICY' => 'تجاوز حصّة البيانات',
  'CELL_IS_DISABLED' => 'خلية التغطية معطّلة',
  'BLOCKED_COUNTRY' => 'الخدمة محظورة في هذه الدولة',
  'IN_OCEAN' => 'الخطة لا تسمح بالاستخدام في البحر',
  'ROAM_RESTRICTED' => 'التجوال مقيّد',
  'UNKNOWN_LOCATION' => 'تعذّر تحديد الموقع للتحقق من التغطية',
  'UNSUPPORTED_VERSION' => 'برنامج الصحن يحتاج إلى تحديث',
  'UNKNOWN' || null => 'غير متاحة',
  _ => 'رمز القيد · $code',
};

bool linkedDish(DishRow t) => t['linked'] == true &&
    ['routerId', 'areaId', 'wanPort'].every((k) => str(t,k)?.trim().isNotEmpty == true);

class DishPage {
  DishPage._(this.terminals, this.total, this.page, this.pages, this.configuration, this.canEdit, this.toolsReady);
  final List<DishRow> terminals;
  final int total, page, pages;
  final DishRow configuration;
  final bool canEdit, toolsReady;

  factory DishPage.parse(dynamic json, int requestedPage) {
    if (json is! DishRow || json['success'] != true || json['page'] != requestedPage) throw const FormatException();
    final total = json['total'] as int;
    final size = json['pageSize'] as int;
    if (total < 0 || size < 1) throw const FormatException();
    final rows = List<DishRow>.from(json['terminals'] as List);
    final pages = (total / size).ceil();
    final expected = (total - (requestedPage - 1) * size).clamp(0, size);
    if (rows.length != expected || json['hasMore'] != (requestedPage < pages) ||
        rows.map((t) => t['id']).toSet().length != rows.length) {
      throw const FormatException();
    }
    for (final t in rows) {
      if (t['id'] is! String || t['name'] is! String || dateOf(t,'updatedAt') == null) throw const FormatException();
    }
    final tools = mapOf(json, 'tools');
    return DishPage._(rows, total, requestedPage, pages, mapOf(json, 'configuration') ?? {},
        json['canEdit'] == true, tools?['grpcurl'] == true && tools?['definition'] == true);
  }

  DishRow? find(String? id) {
    for (final terminal in terminals) {
      if (terminal['id'] == id) return terminal;
    }
    return null;
  }

  bool get configured => const ['inventory', 'legacy'].contains(configuration['source']) &&
      const ['ok', 'partial'].contains(configuration['state']);
  String get source => switch (configuration['source']) {
    'inventory' => 'سجل أجهزة ستارلينك',
    'legacy' => 'الإعدادات الموروثة',
    _ => 'المصدر غير معروف',
  };
  String? get warning {
    if (configured && configuration['state'] == 'ok') return null;
    return str(configuration, 'messageAr') ?? (switch (configuration['state']) {
      'missing' => 'إعدادات الاتصال غير متوفرة.',
      'partial' => 'إعدادات بعض المسارات غير مكتملة.',
      'too-large' => 'تجاوزت إعدادات الاتصال السعة المتاحة.',
      'conflict' => 'تعارض في إعدادات الاتصال أو الهوية.',
      _ => 'تعذّر التحقق من إعدادات الاتصال.',
    });
  }

  bool reachableRoute(DishRow t) => configured && linkedDish(t) && t['routeConfigured'] == true;
  bool verifiedRoute(DishRow t) => reachableRoute(t) && t['identityConfigured'] == true;

  // Only server-verified readings for this binding are history. Never render
  // diagnostics from a transient action response as a stored observation.
  List<DishRow> history(DishRow t) {
    if (!verifiedRoute(t) || t['history'] is! List) return [];
    final rows = (t['history'] as List).whereType<DishRow>()
        .where((r) => dateOf(r,'checkedAt') != null && r['diagnostics'] is DishRow).toList();
    rows.sort((a,b) => dateOf(b,'checkedAt')!.compareTo(dateOf(a,'checkedAt')!));
    return rows.take(5).toList();
  }
}

typedef DishOutcome = ({String message, bool hideHistory});

const rejectedReading = (message: 'تغيّر ربط الصحن أو هويته. لم تُعتمد النتيجة السابقة. حدّث السجل.', hideHistory: true);

DishOutcome verifyDishResult(DishRow before, DishPage current, String action, DishRow result) {
  final now = current.find(before['id'] as String);
  final at = dateOf(result,'checkedAt');
  if (now == null || !current.canEdit || !current.reachableRoute(now) ||
      result['success'] != true || at == null || result['id'] != before['id'] || result['updatedAt'] != before['updatedAt'] ||
      ['updatedAt','endpointKey','routerId','areaId','wanPort','identityConfigured'].any((k) => before[k] != now[k])) {
    return rejectedReading;
  }
  final stamp = formatDateTime(at);
  final state = result['state'];
  if (action == 'reachability') {
    final ms = result['elapsedMs'];
    if (state == 'port-reachable' && ms is int && ms > 0) {
      return (message: 'فُتح منفذ الإدارة خلال $ms مللي ثانية · $stamp بتوقيت عدن', hideHistory: false);
    }
    if (state == 'port-unreachable') {
      return (message: 'تعذّر الوصول إلى منفذ الإدارة · $stamp بتوقيت عدن. حالة اتصال الإنترنت غير محسومة.', hideHistory: false);
    }
  }
  if (action == 'diagnostics' && state == 'diagnostics-verified') {
    final latest = current.history(now);
    if (latest.isEmpty || !dateOf(latest.first,'checkedAt')!.isAtSameMomentAs(at)) return rejectedReading;
    return (message: 'اعتمد الخادم القراءة بعد مطابقة هوية الصحن.', hideHistory: false);
  }
  final message = switch (state) {
    'identity-mismatch' => 'لم تتطابق هوية الصحن. حُجبت القراءة.',
    'identity-unconfigured' => 'لم تُضبط هوية الصحن المتوقّعة.',
    'unconfigured' => 'مسار الاتصال غير مهيّأ.',
    'diagnostics-unavailable' => 'أداة التشخيص غير متاحة على الخادم.',
    _ => 'تعذّر اعتماد قراءة التشخيص.',
  };
  return (message: message, hideHistory: true);
}
