import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../auth/auth_provider.dart';

String operationTitle(Map<String, dynamic> row) {
  switch (row['kind']) {
    case 'sale':
      return 'بيع نقدي';
    case 'access':
      final name = switch (row['action']) {
        'pause' => 'تعليق', 'resume' => 'استئناف', _ => 'إيقاف للمراجعة',
      };
      return "طلب $name · ${switch (row['status']) {
        'APPROVED' => 'معتمد', 'REJECTED' => 'مرفوض', _ => 'قيد المراجعة'}}";
    case 'share':
      return 'حصة من إصدار تابع';
    case 'adjustment':
      return switch (row['type']) {
        'repay' => 'إيصال تحصيل دين',
        'add' => 'إضافة رصيد',
        _ => 'خصم رصيد',
      };
    case 'void':
      return 'إلغاء كرت وعكس العمولة';
    case 'accrual':
      return 'استحقاق حصة العمولة';
    case 'issue':
      if (row['point'] == 'ACTIVATION') return 'حجز للتفعيل';
      if (row['point'] == 'SALE') return 'حجز للبيع';
      return "${row['deferred'] == true ? 'شراء آجل' : 'شراء مسبق الدفع'} · ${row['count']} كرت";
    case 'pdf':
      return "تحضير ملف مشاركة PDF · ${row['count']} كرت";
    case 'print':
      return "طباعة ${row['count']} كرت · ${switch (row['status']) {
        'CONFIRMED' => 'مؤكدة', 'FAILED' => 'فشلت', _ => 'غير مؤكدة'}}";
    default:
      return 'عملية';
  }
}

String operationAmount(Map<String, dynamic> row) {
  final field = switch (row['kind']) {
    'sale' => 'price',
    'issue' => 'debit',
    'share' || 'accrual' || 'void' => 'commission',
    'adjustment' => 'amount',
    _ => null,
  };
  return field == null ? '' : formatCurrency(numOf(row, field));
}

class AgentStatement extends StatefulWidget {
  const AgentStatement({super.key});
  @override
  State<AgentStatement> createState() => _AgentStatementState();
}

class _AgentStatementState extends State<AgentStatement> {
  final _generation = ApiClient.instance.uploads.generation;
  late final _owner = context.read<AuthProvider>().user;
  int _page = 1;
  bool _monthly = false;
  late Future<Map<String, dynamic>> _request;

  @override
  void initState() {
    super.initState();
    _request = _read();
  }

  Future<Map<String, dynamic>> _read() async {
    final data = await ApiClient.instance.get('/api/agent/dashboard', query: {
      'view': 'statement', 'page': _page, 'unit': _monthly ? 'month' : 'day',
    });
    if (data is! Map || data['operations'] is! List || data['series'] is! List || data['page'] != _page ||
        _generation != ApiClient.instance.uploads.generation) {
      throw const FormatException();
    }
    return Map<String, dynamic>.from(data);
  }

  void _load(int page, {bool? monthly}) => setState(() {
    _page = page;
    _monthly = monthly ?? _monthly;
    _request = _read();
  });

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    if (_owner == null || !identical(auth.user, _owner) || auth.status != AuthStatus.authenticated ||
        _generation != ApiClient.instance.uploads.generation) {
      return const Scaffold(body: Center(child: Text('تغيّرت الجلسة. أعد فتح الكشف.')));
    }
    return Scaffold(
      appBar: AppBar(title: const Text('كشف الحساب'), actions: [
        IconButton(onPressed: () => _load(1), icon: const Icon(Icons.refresh), tooltip: 'تحديث'),
      ]),
      body: FutureBuilder<Map<String, dynamic>>(
        future: _request,
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) return const Center(child: CircularProgressIndicator());
          if (!snapshot.hasData) return Center(child: TextButton(onPressed: () => _load(_page), child: const Text('تعذر تحميل الكشف. إعادة المحاولة')));
          final data = snapshot.data!;
          final series = List<Map<String, dynamic>>.from(data['series']);
          final peak = series.fold<num>(1, (value, r) => numOf(r, 'amount') > value ? numOf(r, 'amount') : value);
          final rows = List<Map<String, dynamic>>.from(data['operations']);
          return ListView(padding: const EdgeInsets.all(16), children: [
            Text("حصتك المسجلة من العمولات · ${formatCurrency(numOf(data,'earned'))}", style: Theme.of(context).textTheme.titleMedium),
            Text("المدفوع من العمولات · ${formatCurrency(numOf(data,'paid'))}"),
            const SizedBox(height: 16),
            SegmentedButton<bool>(
              segments: const [ButtonSegment(value:false,label:Text('مبيعات ٣٠ يومًا')),ButtonSegment(value:true,label:Text('مبيعات ١٢ شهرًا'))],
              selected:{_monthly}, onSelectionChanged: (s) => _load(1, monthly:s.first),
            ),
            ExpansionTile(title: const Text('المبيعات بالريال · توقيت عدن'), children: [
              if (series.isEmpty) const Text('لا توجد مبيعات خلال الفترة'),
              for (final item in series) ListTile(
                title: Text("${item['period']} · ${formatCurrency(numOf(item,'amount'))}"),
                subtitle: Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
                  LinearProgressIndicator(value:numOf(item,'amount') / peak),
                  if (numOf(item,'missing') > 0) Text("بلا سعر موثّق · ${item['missing']}"),
                ]),
              ),
            ]),
            if (rows.isEmpty) const Text('لا توجد حركات مسجلة'),
            for (final row in rows) Card(child: ListTile(
              title: Text(operationTitle(row)),
              subtitle: Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
                Text(formatDateTimeOrNull(dateOf(row,'createdAt')) ?? ''),
                if (row['kind'] == 'issue') Text("حصتك ${formatCurrency(numOf(row,'commission'))}"),
                if (row['debt'] != null) Text("المديونية بعد العملية ${formatCurrency(numOf(row,'debt'))}"),
                SelectableText("${row['batch'] ?? row['id']}",textDirection:TextDirection.ltr),
              ]),
              trailing: Text(operationAmount(row)),
            )),
            SafeArea(child: Row(mainAxisAlignment:MainAxisAlignment.spaceBetween,children:[
              TextButton(onPressed:_page > 1 ? () => _load(_page-1) : null,child:const Text('السابق')),
              Text('$_page'),
              TextButton(onPressed:data['hasMore'] == true ? () => _load(_page+1) : null,child:const Text('التالي')),
            ])),
          ]);
        },
      ),
    );
  }
}
