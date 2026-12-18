import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';

import '../../core/api/api_client.dart';
import '../../core/forms/field_spec.dart' show extractList;
import '../../core/location/route_launcher.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/state_views.dart';
import '../../core/guides/guides.dart';

/// تعرض ارتباط كل مشترك بالراوتر المسجّل في حسابه.
class NetworkMapScreen extends StatefulWidget {
  const NetworkMapScreen({super.key});

  @override
  State<NetworkMapScreen> createState() => _NetworkMapScreenState();
}

enum _Kind { router, customer }

const _kindLabel = {
  _Kind.router: 'الراوتر',
  _Kind.customer: 'المشترك',
};

const _kindIcon = {
  _Kind.router: Icons.router_rounded,
  _Kind.customer: Icons.home_rounded,
};

const _kindTone = {
  _Kind.router: Tone.danger,
  _Kind.customer: Tone.primary,
};

class _Point {
  _Point({required this.id, required this.kind, required this.name, required this.pos, required this.status, required this.rows});
  final String id;
  final _Kind kind;
  final String name;
  final LatLng pos;
  final String status;

  final List<(String, String)> rows;
}

double? _num(dynamic v) {
  if (v is num) return v.toDouble();
  if (v is String) return double.tryParse(v);
  return null;
}

LatLng? _latLng(Map<String, dynamic> m) {
  final lat = _num(m['latitude']);
  final lng = _num(m['longitude']);
  if (lat == null || lng == null || (lat == 0 && lng == 0)) return null;
  if (lat.abs() > 90 || lng.abs() > 180) return null;
  return LatLng(lat, lng);
}

String _s(dynamic v) => v == null ? '' : v.toString();

class _NetworkMapScreenState extends State<NetworkMapScreen> {
  final _map = MapController();
  bool _loading = true;
  final List<String> _errors = [];
  List<_Point> _points = [];
  List<(LatLng, LatLng, _Kind)> _lines = [];
  final Set<_Kind> _shown = {..._Kind.values};
  bool _showLines = true;
  bool _satellite = false;
  LatLng? _me;
  bool _locating = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<dynamic> _get(String path, String what) async {
    try {
      return await ApiClient.instance.get(path);
    } catch (e) {
      _errors.add('$what: ${e is ApiException ? e.message : 'تعذر التحميل'}');
      return null;
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _errors.clear();
    });
    final res = await Future.wait([
      _get('/api/customers/with-location?limit=2000', 'المشترك'),
      _get('/api/network/routers', 'الراوتر'),
    ]);
    if (!mounted) return;

    final points = <_Point>[];
    final byId = <String, _Point>{};
    final lines = <(LatLng, LatLng, _Kind)>[];
    void add(_Point p) {
      points.add(p);
      byId[p.id] = p;
    }

    final routers = extractList(res[1], listKey: 'routers');
    for (final r in routers) {
      final pos = _latLng(r);
      if (pos == null) continue;
      add(_Point(
        id: 'r:${_s(r['id'])}',
        kind: _Kind.router,
        name: _s(r['name']),
        pos: pos,
        status: r['isActive'] == false ? 'inactive' : 'active',
        rows: [
          if (_s(r['ipAddress']).isNotEmpty) ('IP', _s(r['ipAddress'])),
          if (_s(r['type']).isNotEmpty) ('النوع', _s(r['type'])),
        ],
      ));
    }
    final customers = extractList(res[0], listKey: 'data');
    for (final c in customers) {
      final pos = _latLng(c);
      if (pos == null) continue;
      final p = _Point(
        id: 'c:${_s(c['id'])}',
        kind: _Kind.customer,
        name: _s(c['name']).isEmpty ? _s(c['username']) : _s(c['name']),
        pos: pos,
        status: _s(c['status']),
        rows: [
          ('اسم المستخدم', _s(c['username'])),
          ('الباقة', _s(c['pppoe_profiles'])),
          ('السرعة', _s(c['speed'])),
          if (_s(c['address']).isNotEmpty) ('العنوان', _s(c['address'])),
        ],
      );
      add(p);
      final router = byId['r:${_s(c['routerId'])}'];
      if (router != null) lines.add((pos, router.pos, _Kind.customer));
    }

    setState(() {
      _points = points;
      _lines = lines;
      _loading = false;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) => _fitAll());
  }

  List<_Point> get _visible => _points.where((p) => _shown.contains(p.kind)).toList();

  void _fitAll() {
    final pts = _visible.map((p) => p.pos).toList();
    if (pts.isEmpty) return;
    try {
      if (pts.length == 1) {
        _map.move(pts.first, 16);
      } else {
        _map.fitCamera(CameraFit.coordinates(coordinates: pts, padding: const EdgeInsets.fromLTRB(40, 120, 40, 40), maxZoom: 17));
      }
    } catch (_) {
      // Map not laid out yet.
    }
  }

  Future<void> _locateMe() async {
    setState(() => _locating = true);
    try {
      var perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
      if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) {
        throw Exception('تم رفض صلاحية الموقع.');
      }
      final pos = await Geolocator.getCurrentPosition(locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 20)));
      final me = LatLng(pos.latitude, pos.longitude);
      if (!mounted) return;
      setState(() => _me = me);
      _map.move(me, 17);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e is TimeoutException ? 'تعذر تحديد الموقع. حاول في مكان مفتوح.' : e.toString().replaceFirst('Exception: ', ''))));
      }
    } finally {
      if (mounted) setState(() => _locating = false);
    }
  }

  Color _statusColor(BuildContext context, _Point p) {
    switch (p.status.toLowerCase()) {
      case 'active':
      case 'online':
        return context.tone(_kindTone[p.kind]!);
      case 'isolated':
      case 'maintenance':
        return context.tone(Tone.warning);
      case 'stop':
      case 'blocked':
      case 'damaged':
      case 'offline':
        return context.tone(Tone.danger);
      default:
        return context.tone(Tone.neutral);
    }
  }

  void _openPoint(_Point p) {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (ctx) {
        final text = Theme.of(ctx).textTheme;
        final muted = Theme.of(ctx).colorScheme.onSurfaceVariant;
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(_kindIcon[p.kind], color: _statusColor(ctx, p)),
                    const SizedBox(width: 10),
                    Expanded(child: Text(p.name.isEmpty ? '-' : p.name, style: text.titleMedium)),
                  ],
                ),
                const SizedBox(height: 4),
                Text('${_kindLabel[p.kind]} · ${p.status.isEmpty ? '-' : p.status}', style: text.bodySmall?.copyWith(color: muted)),
                const SizedBox(height: 12),
                for (final (k, v) in p.rows)
                  if (v.trim().isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 3),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          SizedBox(width: 110, child: Text(k, style: text.bodySmall?.copyWith(color: muted))),
                          Expanded(child: Text(v, style: text.bodyMedium)),
                        ],
                      ),
                    ),
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 3),
                  child: Row(
                    children: [
                      SizedBox(width: 110, child: Text('الإحداثيات', style: text.bodySmall?.copyWith(color: muted))),
                      Expanded(
                        child: Text('${p.pos.latitude.toStringAsFixed(6)}, ${p.pos.longitude.toStringAsFixed(6)}', style: text.bodyMedium),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: () => openRouteTo(context, p.pos.latitude, p.pos.longitude),
                    icon: const Icon(Icons.directions_rounded),
                    label: const Text('الاتجاهات'),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _marker(BuildContext context, _Point p) {
    final color = _statusColor(context, p);
    if (p.kind == _Kind.customer) {
      return GestureDetector(
        onTap: () => _openPoint(p),
        child: Container(
          decoration: BoxDecoration(
            color: color,
            shape: BoxShape.circle,
            border: Border.all(color: Colors.white, width: 2),
            boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 3)],
          ),
        ),
      );
    }
    return GestureDetector(
      onTap: () => _openPoint(p),
      child: Container(
        decoration: BoxDecoration(
          color: color,
          shape: BoxShape.circle,
          border: Border.all(color: Colors.white, width: 2),
          boxShadow: const [BoxShadow(color: Colors.black38, blurRadius: 4)],
        ),
        child: Icon(_kindIcon[p.kind], color: Colors.white, size: 18),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final visible = _visible;
    final counts = {for (final k in _Kind.values) k: _points.where((p) => p.kind == k).length};
    final lineColor = scheme.primary.withValues(alpha: 0.55);

    return Scaffold(
      appBar: AppBar(
        title: const Text('خريطة الشبكة'),
        actions: [
          const GuideAction(),
          IconButton(
            tooltip: _satellite ? 'خريطة الطرق' : 'صورة القمر الصناعي',
            icon: Icon(_satellite ? Icons.map_outlined : Icons.satellite_alt_rounded),
            onPressed: () => setState(() => _satellite = !_satellite),
          ),
          IconButton(
            tooltip: _showLines ? 'إخفاء ارتباطات المشتركين' : 'إظهار ارتباطات المشتركين',
            icon: Icon(Icons.cable_rounded, color: _showLines ? null : scheme.onSurfaceVariant.withValues(alpha: 0.5)),
            onPressed: () => setState(() => _showLines = !_showLines),
          ),
          IconButton(tooltip: 'إعادة تحميل', icon: const Icon(Icons.refresh_rounded), onPressed: _loading ? null : _load),
        ],
      ),
      body: Stack(
        children: [
          FlutterMap(
            mapController: _map,
            options: MapOptions(
              initialCenter: const LatLng(-2.5, 118),
              initialZoom: 5,
              interactionOptions: const InteractionOptions(flags: InteractiveFlag.all & ~InteractiveFlag.rotate),
              // While a point is being moved, a map tap sets its new position.
            ),
            children: [
              // Same tile sources as the web map.
              if (_satellite)
                TileLayer(
                  urlTemplate: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
                  userAgentPackageName: 'id.my.salfa.admin_app',
                  maxNativeZoom: 18,
                )
              else
                TileLayer(
                  urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                  userAgentPackageName: 'id.my.salfa.admin_app',
                  maxNativeZoom: 19,
                ),
              if (_showLines)
                PolylineLayer(
                  polylines: [
                    for (final (a, b, kind) in _lines)
                      if (_shown.contains(kind))
                        Polyline(
                          points: [a, b],
                          strokeWidth: kind == _Kind.customer ? 1.5 : 3,
                          color: kind == _Kind.customer ? lineColor.withValues(alpha: 0.35) : lineColor,
                        ),
                  ],
                ),
              MarkerLayer(
                markers: [
                  for (final p in visible.where((p) => p.kind == _Kind.customer))
                    Marker(point: p.pos, width: 16, height: 16, child: _marker(context, p)),
                  for (final p in visible.where((p) => p.kind != _Kind.customer))
                    Marker(point: p.pos, width: 34, height: 34, child: _marker(context, p)),
                  if (_me != null)
                    Marker(
                      point: _me!,
                      width: 22,
                      height: 22,
                      child: Container(
                        decoration: BoxDecoration(
                          color: scheme.primary,
                          shape: BoxShape.circle,
                          border: Border.all(color: Colors.white, width: 3),
                          boxShadow: const [BoxShadow(color: Colors.black38, blurRadius: 4)],
                        ),
                      ),
                    ),
                ],
              ),
              RichAttributionWidget(attributions: [TextSourceAttribution(_satellite ? 'Esri World Imagery' : 'OpenStreetMap contributors')]),
            ],
          ),
          // Filter by kind, with counts.
          Positioned(
            left: 0,
            right: 0,
            top: 8,
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Row(
                children: [
                  for (final k in _Kind.values)
                    Padding(
                      padding: const EdgeInsets.only(right: 6),
                      child: FilterChip(
                        avatar: Icon(_kindIcon[k], size: 16, color: context.tone(_kindTone[k]!)),
                        label: Text('${_kindLabel[k]} ${counts[k]}'),
                        selected: _shown.contains(k),
                        showCheckmark: false,
                        backgroundColor: scheme.surface,
                        selectedColor: scheme.secondaryContainer,
                        elevation: 2,
                        onSelected: (on) => setState(() => on ? _shown.add(k) : _shown.remove(k)),
                      ),
                    ),
                ],
              ),
            ),
          ),
          if (_loading) const Positioned(left: 0, right: 0, top: 0, child: LinearProgressIndicator()),
          if (!_loading && _points.isEmpty)
            Positioned.fill(
              child: ColoredBox(
                color: scheme.surface.withValues(alpha: 0.9),
                child: _errors.isNotEmpty
                    ? ErrorView(message: _errors.join('\n'), onRetry: _load)
                    : const EmptyState(
                        icon: Icons.map_outlined,
                        message: 'لا توجد نقاط على الخريطة',
                        hint: 'أضف إحداثيات الراوترات والمشتركين لعرضها هنا.',
                      ),
              ),
            ),
          if (!_loading && _points.isNotEmpty && _errors.isNotEmpty)
            Positioned(
              left: 12,
              right: 12,
              bottom: 12,
              child: Material(
                color: scheme.errorContainer,
                borderRadius: BorderRadius.circular(10),
                child: Padding(
                  padding: const EdgeInsets.all(10),
                  child: Text('بعض البيانات لم تظهر:\n${_errors.join('\n')}', style: TextStyle(color: scheme.onErrorContainer, fontSize: 12)),
                ),
              ),
            ),
        ],
      ),
      floatingActionButton: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          FloatingActionButton.small(
            heroTag: 'fit',
            tooltip: 'عرض جميع النقاط',
            onPressed: _fitAll,
            child: const Icon(Icons.zoom_out_map_rounded),
          ),
          const SizedBox(height: 10),
          FloatingActionButton.small(
            heroTag: 'me',
            tooltip: 'موقعي الحالي',
            onPressed: _locating ? null : _locateMe,
            child: _locating
                ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.my_location_rounded),
          ),
        ],
      ),
    );
  }
}
