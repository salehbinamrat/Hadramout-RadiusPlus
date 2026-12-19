import 'package:flutter/material.dart';

import '../../core/api/api_client.dart';
import '../../core/formatters.dart';
import '../../core/theme/feature_colors.dart';
import '../../core/widgets/state_views.dart';
import '../../models/dashboard_data.dart';

class UsageHistoryScreen extends StatefulWidget {
  const UsageHistoryScreen({super.key, this.overview});

  final DashboardData? overview;

  @override
  State<UsageHistoryScreen> createState() => _UsageHistoryScreenState();
}

class _UsageHistoryScreenState extends State<UsageHistoryScreen> {
  late Future<_UsageHistory> _history;

  @override
  void initState() {
    super.initState();
    _history = _load();
  }

  Future<_UsageHistory> _load() async {
    try {
      final response = await ApiClient.instance.get(
        '/api/customer/usage',
        query: const {'history': 'sessions'},
      );
      final data = response['data'];
      if (response['success'] == true && data is Map<String, dynamic>) {
        final sessions = data['sessions'];
        if (sessions is List) {
          return _UsageHistory(
            sessions: [
              for (final row in sessions.whereType<Map<String, dynamic>>())
                _UsageSession.fromJson(row),
            ],
            hasMore: data['hasMore'] == true,
          );
        }
        // Older servers ignore the history parameter and return monthly usage.
        if (data['download'] is num && data['upload'] is num) {
          return _UsageHistory(
            monthly: (
              download: (data['download'] as num).toInt(),
              upload: (data['upload'] as num).toInt(),
            ),
          );
        }
      }
      throw const FormatException('صيغة السجل غير معروفة');
    } on ApiException catch (e) {
      final overview = widget.overview;
      if (e.statusCode == 401 || e.statusCode == 403 || overview == null) {
        rethrow;
      }
      return _UsageHistory(
        monthly: (
          download: overview.downloadBytes,
          upload: overview.uploadBytes,
        ),
      );
    }
  }

  void _reload() => setState(() => _history = _load());

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: featureAppBar(
        title: 'سجل الاستهلاك',
        icon: Icons.history_rounded,
        accent: FeatureColors.invoice,
      ),
      body: FutureBuilder(
        future: _history,
        builder: (context, snapshot) {
          if (snapshot.connectionState == ConnectionState.waiting) {
            return const Center(
              child: AppLoadingState(label: 'جاري تحميل سجل الاستهلاك...'),
            );
          }
          final history = snapshot.data;
          if (history == null) {
            return ScrollableCenter(
              child: AppErrorState(
                message: 'تعذّر تحميل سجل الاستهلاك.',
                onRetry: _reload,
              ),
            );
          }
          if (history.monthly case final monthly?) {
            return ListView(
              padding: const EdgeInsets.all(16),
              children: [
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'استهلاك هذا الشهر',
                          style: Theme.of(context).textTheme.titleSmall,
                        ),
                        const SizedBox(height: 10),
                        _UsageTotals(
                          download: monthly.download,
                          upload: monthly.upload,
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                const Text(
                  'سجل الجلسات التفصيلي غير متوفر حاليًا من الخادم، ويمكنك استعراض ملخص الشهر.',
                ),
                const SizedBox(height: 12),
                OutlinedButton(
                  onPressed: _reload,
                  child: const Text('إعادة تحميل'),
                ),
              ],
            );
          }
          if (history.sessions.isEmpty) {
            return ScrollableCenter(
              child: AppEmptyState(
                icon: Icons.history_rounded,
                accent: FeatureColors.invoice,
                title: 'لا يوجد سجل',
                message: 'ستظهر هنا جلسات الإنترنت المكتملة خلال آخر 30 يومًا.',
                action: TextButton(
                  onPressed: _reload,
                  child: const Text('إعادة تحميل'),
                ),
              ),
            );
          }
          return RefreshIndicator(
            onRefresh: () async {
              _reload();
              try {
                await _history;
              } catch (_) {
                // FutureBuilder shows the retry state.
              }
            },
            child: ListView.separated(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
              itemCount: history.sessions.length + 1,
              separatorBuilder: (_, _) => const SizedBox(height: 8),
              itemBuilder: (context, index) {
                if (index == 0) {
                  return Text(
                    history.hasMore
                        ? 'أحدث 50 جلسة مكتملة خلال آخر 30 يومًا.'
                        : 'الجلسات المكتملة خلال آخر 30 يومًا.',
                    style: Theme.of(context).textTheme.bodySmall,
                  );
                }
                final session = history.sessions[index - 1];
                return Card(
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'الانتهاء ${formatDateTime(session.endedAt.toLocal())}',
                          style: Theme.of(context).textTheme.titleSmall,
                        ),
                        const SizedBox(height: 4),
                        Text(
                          'البدء ${formatDateTime(session.startedAt.toLocal())}',
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                        const SizedBox(height: 10),
                        _UsageTotals(
                          download: session.download,
                          upload: session.upload,
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
          );
        },
      ),
    );
  }
}

class _UsageHistory {
  const _UsageHistory({
    this.sessions = const [],
    this.hasMore = false,
    this.monthly,
  });
  final List<_UsageSession> sessions;
  final bool hasMore;
  final ({int download, int upload})? monthly;
}

class _UsageTotals extends StatelessWidget {
  const _UsageTotals({required this.download, required this.upload});
  final int download;
  final int upload;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Expanded(
          child: StatBlock(label: 'التنزيل', value: formatBytes(download)),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: StatBlock(label: 'رفع', value: formatBytes(upload)),
        ),
      ],
    );
  }
}

class _UsageSession {
  const _UsageSession({
    required this.startedAt,
    required this.endedAt,
    required this.download,
    required this.upload,
  });

  final DateTime startedAt;
  final DateTime endedAt;
  final int download;
  final int upload;

  factory _UsageSession.fromJson(Map<String, dynamic> json) {
    return _UsageSession(
      startedAt: DateTime.parse(json['startedAt'] as String),
      endedAt: DateTime.parse(json['endedAt'] as String),
      download: (json['download'] as num).toInt(),
      upload: (json['upload'] as num).toInt(),
    );
  }
}
