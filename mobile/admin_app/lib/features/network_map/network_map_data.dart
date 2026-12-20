import 'package:latlong2/latlong.dart';

import '../../core/api/api_client.dart';

typedef MapPageReader = Future<dynamic> Function(String path, int page, int limit);

enum PointKind {
  router('ROUTER', 'الراوتر'),
  customer('CUSTOMER', 'المشترك'),
  olt('OLT', 'OLT'),
  odc('ODC', 'ODC'),
  odp('ODP', 'ODP'),
  otb('OTB', 'OTB'),
  joint('JOINT_CLOSURE', 'علبة لحام');

  const PointKind(this.type, this.label);
  final String type;
  final String label;
}

String _text(dynamic value) => value?.toString().trim() ?? '';

String _package(Map row) {
  final name = _text(row['package_name']);
  if (name.isNotEmpty) return name;
  final legacy = _text(row['pppoe_profiles']);
  return legacy == 'Unknown' || legacy.isEmpty ? 'غير محددة' : legacy;
}

class NetworkPoint {
  NetworkPoint._(this.id, this.kind, this.name, this.pos, this.status, this.rows, this.routerId);

  final String id;
  final PointKind kind;
  final String name;
  final LatLng pos;
  final String status;
  final List<(String, String)> rows;
  final String routerId;

  String get key => '${kind.type}:$id';

  static NetworkPoint? parse(Map row, PointKind kind, String id) {
    final lat = double.tryParse(_text(row['latitude']));
    final lng = double.tryParse(_text(row['longitude']));
    if (lat == null || lng == null || !lat.isFinite || !lng.isFinite ||
        lat.abs() > 90 || lng.abs() > 180 || (lat == 0 && lng == 0)) {
      return null;
    }
    final meta = row['metadata'] is Map ? row['metadata'] as Map : const {};
    final name = _text(row['name']);
    return NetworkPoint._(
      id, kind, name.isNotEmpty ? name : _text(row['username'] ?? row['code']),
      LatLng(lat, lng), _text(row['status']),
      [
        if (kind == PointKind.customer) ...[
          ('اسم المستخدم', _text(row['username'])),
          ('الباقة', _package(row)),
          ('السرعة', _text(row['speed'])),
          ('العنوان', _text(row['address'])),
          ('ODP', _text(row['odpName'])),
        ] else ...[
          ('IP', _text(meta['ipAddress'])),
          ('النوع', _text(meta['routerType'])),
          ('عدد المنافذ', _text(meta['portCount'])),
          if (_text(row['code']) != name) ('الرمز', _text(row['code'])),
        ],
      ],
      _text(row['routerId']),
    );
  }
}

class _Layer {
  _Layer(this.path, this.label);
  final String path;
  final String label;
  int next = 1;
  int? total;
  String? error;
  final Set<String> keys = {};
  bool get complete => total == keys.length;
}

/// Each layer advances independently. A page is committed only after its
/// identity, cardinality and scope have all been checked.
class NetworkMapData {
  NetworkMapData({required bool includeCustomers, MapPageReader? read})
      : _read = read ?? _request,
        _layers = [
          _Layer('/api/network/nodes', 'أجهزة الشبكة'),
          if (includeCustomers) _Layer('/api/customers/with-location', 'المشتركين'),
        ];

  static Future<dynamic> _request(String path, int page, int limit) =>
      ApiClient.instance.get(path, query: {'page': page, 'limit': limit});

  static const _limit = 2000;
  final MapPageReader _read;
  final List<_Layer> _layers;
  final Map<String, NetworkPoint> _points = {};
  String? _scope;
  bool _busy = false;
  bool _expired = false;

  Map<String, NetworkPoint> get points => Map.unmodifiable(_points);
  bool get complete => !_expired && _layers.every((layer) => layer.complete);
  int? get total => _layers.any((layer) => layer.total == null)
      ? null
      : _layers.fold<int>(0, (sum, layer) => sum + layer.total!);
  int get missingCoordinates => _layers.fold<int>(0, (sum, layer) => sum + layer.keys.length) - _points.length;

  String get problem => _expired
      ? 'تغيّر نطاق الوصول أو تعذّر التحقق منه. أعد تحميل الخريطة.'
      : _layers.map((layer) => layer.error).whereType<String>().join('\n');

  void _expire() {
    _expired = true;
    _points.clear();
    for (final layer in _layers) {
      layer.keys.clear();
      layer.total = null;
    }
  }

  Future<void> resume({bool Function()? active}) async {
    if (_busy || _expired || complete) return;
    _busy = true;
    try {
      await Future.wait(_layers.where((layer) => !layer.complete).map((layer) async {
        layer.error = null;
        while (!_expired && !layer.complete && (active?.call() ?? true)) {
          try {
            final result = await _read(layer.path, layer.next, _limit);
            if (_expired || !(active?.call() ?? true)) return;
            if (result is! Map || result['success'] != true) throw const FormatException();
            final token = result['scopeToken'];
            if (token is! String || token.trim().isEmpty || (_scope != null && token != _scope)) {
              _expire();
              return;
            }
            _scope = token;
            _commit(layer, result);
          } catch (e) {
            if (e is ApiException && (e.statusCode == 401 || e.statusCode == 403)) {
              _expire();
              return;
            }
            layer.error = 'تعذر تحميل ${layer.label}، الصفحة ${layer.next}.';
            return;
          }
        }
      }));
    } finally {
      _busy = false;
    }
  }

  void _commit(_Layer layer, Map response) {
    final rows = response['data'];
    final pagination = response['pagination'];
    if (rows is! List || pagination is! Map) throw const FormatException();
    final count = pagination['total'];
    final limit = pagination['limit'];
    if (count is! int || count < 0 || (layer.total != null && count != layer.total) ||
        limit is! int || limit < 1 || limit > _limit || pagination['page'] != layer.next ||
        (layer.next - 1) * limit != layer.keys.length ||
        pagination['totalPages'] != (count / limit).ceil() ||
        rows.length != (count - layer.keys.length).clamp(0, limit) ||
        pagination['hasMore'] != (layer.keys.length + rows.length < count)) {
      throw const FormatException();
    }

    final customers = layer.path == '/api/customers/with-location';
    final keys = <String>{};
    final points = <String, NetworkPoint>{};
    for (final row in rows) {
      if (row is! Map) throw const FormatException();
      final id = row['id'];
      if (id is! String || id.trim().isEmpty) throw const FormatException();
      final kind = PointKind.values.firstWhere((kind) => kind.type == row['type']);
      final key = '${kind.type}:$id';
      if ((kind == PointKind.customer) != customers || layer.keys.contains(key) || !keys.add(key)) {
        throw const FormatException();
      }
      final point = NetworkPoint.parse(row, kind, id);
      if (point != null) points[key] = point;
    }
    layer.keys.addAll(keys);
    _points.addAll(points);
    layer.total = count;
    layer.next++;
  }
}
