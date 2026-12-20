import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:provider/provider.dart';

import '../../core/guides/guides.dart';
import '../../core/location/route_launcher.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/state_views.dart';
import '../auth/auth_provider.dart';
import 'network_map_data.dart';

/// Unifies network devices and permitted subscribers on the same map.
class NetworkMapScreen extends StatelessWidget {
  const NetworkMapScreen({super.key, this.read, this.baseLayer});

  final MapPageReader? read;
  final Widget? baseLayer;

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AuthProvider>().user;
    if (user == null || !user.can('network.view')) {
      return Scaffold(
        appBar: AppBar(title: const Text('خريطة الشبكة')),
        body: const Center(child: Text('لا تملك صلاحية عرض الخريطة.')),
      );
    }
    final includeCustomers = user.can('customers.view');
    return _NetworkMap(
      key: ValueKey((user, includeCustomers)),
      includeCustomers: includeCustomers,
      read: read,
      baseLayer: baseLayer,
    );
  }
}

class _NetworkMap extends StatefulWidget {
  const _NetworkMap({super.key, required this.includeCustomers, this.read, this.baseLayer});
  final bool includeCustomers;
  final MapPageReader? read;
  final Widget? baseLayer;

  @override
  State<_NetworkMap> createState() => _NetworkMapState();
}

const _kindIcon = {
  PointKind.router: Icons.router_rounded,
  PointKind.customer: Icons.home_rounded,
  PointKind.olt: Icons.dns_rounded,
  PointKind.odc: Icons.hub_rounded,
  PointKind.odp: Icons.device_hub_rounded,
  PointKind.otb: Icons.inventory_2_rounded,
  PointKind.joint: Icons.cable_rounded,
};

const _kindTone = {
  PointKind.router: Tone.accent,
  PointKind.customer: Tone.primary,
  PointKind.olt: Tone.violet,
  PointKind.odc: Tone.success,
  PointKind.odp: Tone.accent,
  PointKind.otb: Tone.warning,
  PointKind.joint: Tone.neutral,
};

class _NetworkMapState extends State<_NetworkMap> {
  final _map = MapController();
  bool _loading = false;
  late NetworkMapData _data;
  List<NetworkPoint> _points = [];
  List<(LatLng, LatLng)> _lines = [];
  final Set<PointKind> _shown = {...PointKind.values};
  bool _showLines = true;
  bool _satellite = false;
  LatLng? _me;
  bool _locating = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _map.dispose();
    super.dispose();
  }

  Future<void> _load({bool resume = false}) async {
    if (_loading) return;
    setState(() {
      _loading = true;
      if (!resume) {
        _data = NetworkMapData(includeCustomers: widget.includeCustomers, read: widget.read);
        _points = [];
        _lines = [];
      }
    });
    await _data.resume(active: () => mounted);
    if (!mounted) return;

    // Links may span pages or be returned before the router layer.
    final byKey = _data.points;
    final lines = <(LatLng, LatLng)>[];
    for (final point in byKey.values) {
      if (point.kind != PointKind.customer || point.routerId.isEmpty) continue;
      final router = byKey['ROUTER:${point.routerId}'];
      if (router != null) lines.add((point.pos, router.pos));
    }
    setState(() {
      _points = byKey.values.toList(growable: false);
      _lines = lines;
      _loading = false;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && !_loading) _fitAll();
    });
  }

  List<NetworkPoint> get _visible => _points.where((p) => _shown.contains(p.kind)).toList();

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

  Color _statusColor(BuildContext context, NetworkPoint p) {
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
      case 'inactive':
      case 'offline':
        return context.tone(Tone.danger);
      default:
        return context.tone(Tone.neutral);
    }
  }

  void _openPoint(NetworkPoint p) {
    final openedFor = context.read<AuthProvider>().user;
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (ctx) {
        final user = ctx.watch<AuthProvider>().user;
        if (user == null || user != openedFor || !user.can('network.view') ||
            (p.kind == PointKind.customer && !user.can('customers.view'))) {
          return const SizedBox.shrink();
        }
        final text = Theme.of(ctx).textTheme;
        final muted = Theme.of(ctx).colorScheme.onSurfaceVariant;
        return SafeArea(
          child: SingleChildScrollView(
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
                Text('${p.kind.label} · ${p.status.isEmpty ? '-' : p.status}', style: text.bodySmall?.copyWith(color: muted)),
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
                    onPressed: () => openRouteTo(ctx, p.pos.latitude, p.pos.longitude),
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

  Widget _marker(BuildContext context, NetworkPoint p) {
    final color = _statusColor(context, p);
    if (p.kind == PointKind.customer) {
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

  Widget _statusBar(int visible, ColorScheme scheme) {
    final partial = !_data.complete;
    final total = _data.total;
    final missing = _data.missingCoordinates;
    final count = total == null ? '${_points.length} نقطة' : '${_points.length} من $total نقطة';
    final status = [
      if (partial) 'تحميل جزئي · $count' else count,
      if (visible != _points.length) 'الظاهر بعد التصفية $visible',
      if (missing != 0) 'بلا إحداثيات صالحة $missing',
    ].join(' · ');
    return Material(
      color: partial ? scheme.errorContainer : scheme.surface,
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  partial ? '$status\n${_data.problem}' : status,
                  style: TextStyle(color: partial ? scheme.onErrorContainer : scheme.onSurface, fontSize: 13),
                ),
              ),
              if (partial)
                TextButton(onPressed: () => _load(resume: true), child: const Text('استئناف')),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final visible = _visible;
    final counts = <PointKind, int>{};
    for (final point in _points) {
      counts[point.kind] = (counts[point.kind] ?? 0) + 1;
    }
    final lineColor = scheme.primary.withValues(alpha: 0.35);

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
          if (widget.includeCustomers)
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
              initialCenter: const LatLng(14.54, 49.12),
              initialZoom: 5,
              interactionOptions: const InteractionOptions(flags: InteractiveFlag.all & ~InteractiveFlag.rotate),
            ),
            children: [
              // Same tile sources as the web map.
              if (widget.baseLayer != null)
                widget.baseLayer!
              else if (_satellite)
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
              if (_showLines && _lines.isNotEmpty && _shown.contains(PointKind.router) && _shown.contains(PointKind.customer))
                PolylineLayer(
                  polylines: [
                    for (final (a, b) in _lines)
                      Polyline(points: [a, b], strokeWidth: 1.5, color: lineColor),
                  ],
                ),
              MarkerLayer(
                markers: [
                  for (final p in visible.where((p) => p.kind == PointKind.customer))
                    Marker(key: ValueKey(p.key), point: p.pos, width: 16, height: 16, child: Builder(builder: (ctx) => _marker(ctx, p))),
                  for (final p in visible.where((p) => p.kind != PointKind.customer))
                    Marker(key: ValueKey(p.key), point: p.pos, width: 34, height: 34, child: Builder(builder: (ctx) => _marker(ctx, p))),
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
                  for (final k in PointKind.values.where(counts.containsKey))
                    Padding(
                      padding: const EdgeInsets.only(right: 6),
                      child: FilterChip(
                        avatar: Icon(_kindIcon[k], size: 16, color: context.tone(_kindTone[k]!)),
                        label: Text('${k.label} ${counts[k]}'),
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
                child: _data.problem.isNotEmpty
                    ? ErrorView(message: _data.problem, onRetry: _load)
                    : const EmptyState(
                        icon: Icons.map_outlined,
                        message: 'لا توجد نقاط على الخريطة',
                        hint: 'أضف إحداثيات صالحة لعرض المواقع هنا.',
                      ),
              ),
            ),
        ],
      ),
      bottomNavigationBar: _loading || _points.isEmpty ? null : _statusBar(visible.length, scheme),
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
