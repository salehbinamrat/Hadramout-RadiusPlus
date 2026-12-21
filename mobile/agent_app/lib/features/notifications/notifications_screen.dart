import 'package:flutter/material.dart';

import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/dialogs.dart';
import '../../core/widgets/entity_tile.dart';
import '../../core/widgets/state_views.dart';

/// Notifikasi agen: voucher dibuat, deposit berhasil, saldo menipis, voucher terjual.
class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  List<Map<String, dynamic>> _items = [];
  int _unread = 0;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  int _request = 0;
  String? _after;
  bool _more = false;
  String? _moreError;

  Future<void> _load({bool append = false}) async {
    if (!mounted || (append && (_more || _loading || _after == null))) return;
    final request = ++_request;
    final api = ApiClient.instance;
    final session = api.uploads.generation;
    bool current() => mounted && _request == request && session == api.uploads.generation;
    setState(() {
      _loading = !append && _items.isEmpty;
      _more = append;
      _error = _moreError = null;
    });
    try {
      final res = await api.get('/api/agent/notifications', query: {'limit': 50, if (append) 'after': _after});
      if (!current()) return;
      if (res is! Map || res['notifications'] is! List || res['unreadCount'] is! int) {
        throw ApiException('تعذّر التحقق من الإشعارات.');
      }
      final rows = (res['notifications'] as List).whereType<Map>().map((e) => Map<String, dynamic>.from(e));
      final unique = {for (final row in [...(append ? _items : <Map<String,dynamic>>[]), ...rows]) row['id']: row};
      setState(() {
        _items = unique.values.toList();
        _unread = res['unreadCount'] as int;
        _after = res['nextCursor'] as String?;
      });
    } on ApiException catch (e) {
      if (current()) setState(() {
        if (append) {
          _moreError = e.message;
        } else {
          _error = e.message;
        }
      });
    } finally {
      if (current()) setState(() { _loading = false; _more = false; });
    }
  }

  Future<void> _mark(List<Map<String, dynamic>> rows) async {
    final ids = rows.where((e) => e['isRead'] != true).map((e) => e['id']).whereType<String>().toList();
    if (ids.isEmpty) return;
    final session = ApiClient.instance.uploads.generation;
    final request = ++_request;
    final ok = await runAction(context, () => ApiClient.instance.put('/api/agent/notifications', data: {'notificationIds': ids}));
    if (!mounted || !ok || request != _request || session != ApiClient.instance.uploads.generation) return;
    setState(() {
      for (final item in rows) {
        if (ids.contains(item['id'])) item['isRead'] = true;
      }
      _unread = _unread >= ids.length ? _unread - ids.length : 0;
    });
  }

  IconData _icon(String type) {
    switch (type) {
      case 'deposit_success':
        return Icons.account_balance_wallet_outlined;
      case 'low_balance':
        return Icons.warning_amber_rounded;
      case 'voucher_sold':
        return Icons.shopping_bag_outlined;
      default:
        return Icons.confirmation_number_outlined;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('الإشعارات'),
        actions: [if (_unread > 0 && _items.any((n) => n['isRead'] != true))
          TextButton(onPressed: _more ? null : () => _mark(_items.where((n) => n['isRead'] != true).take(50).toList()), child: const Text('قراءة حتى 50 من المعروض'))],
      ),
      body: DataStateView(
        loading: _loading,
        error: _error,
        isEmpty: _items.isEmpty,
        emptyIcon: Icons.notifications_none_rounded,
        emptyMessage: 'لا توجد إشعارات',
        onRetry: _load,
        child: RefreshableList(
          itemCount: _items.length + (_after == null ? 0 : 1),
          onRefresh: _load,
          itemBuilder: (context, i) {
            if (i == _items.length) {
              return TextButton(onPressed: _more ? null : () => _load(append: true),
                child: Text(_more ? 'جارٍ التحميل…' : _moreError == null ? 'تحميل الأقدم' : '$_moreError · إعادة المحاولة'));
            }
            final n = _items[i];
            final unread = n['isRead'] != true;
            return EntityTile(
              icon: _icon(str(n, 'type') ?? ''),
              tone: unread ? Tone.primary : Tone.neutral,
              title: str(n, 'title') ?? '-',
              subtitle: str(n, 'message'),
              meta: formatDateTimeOrNull(dateOf(n, 'createdAt')?.toLocal()),
              onTap: _more ? null : () => _mark([n]),
            );
          },
        ),
      ),
    );
  }
}
