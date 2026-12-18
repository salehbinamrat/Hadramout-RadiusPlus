import '../../core/api/api_client.dart';

/// Authoritative centralized voucher & quota status fetched from
/// `GET /api/customer/voucher-status` (Hadramout RADIUS v5.55.0).
class CentralVoucherStatus {
  final String username;
  final String loginMode;
  final String status;
  final bool isOnline;
  final int activeSessions;
  final int maxDevices;
  final String profileName;
  final String speed;
  final bool isOpenSpeed;
  final String formattedOriginalQuota;
  final String formattedUsed;
  final String formattedRemaining;
  final int? usageDurationSeconds;
  final int usedDurationSeconds;
  final int? remainingDurationSeconds;
  final String? firstLoginAt;
  final String? expiresAt;
  final int? calendarRemainingSeconds;

  const CentralVoucherStatus({
    required this.username,
    required this.loginMode,
    required this.status,
    required this.isOnline,
    required this.activeSessions,
    required this.maxDevices,
    required this.profileName,
    required this.speed,
    required this.isOpenSpeed,
    required this.formattedOriginalQuota,
    required this.formattedUsed,
    required this.formattedRemaining,
    required this.usageDurationSeconds,
    required this.usedDurationSeconds,
    required this.remainingDurationSeconds,
    required this.firstLoginAt,
    required this.expiresAt,
    required this.calendarRemainingSeconds,
  });

  factory CentralVoucherStatus.fromJson(Map<String, dynamic> json) {
    return CentralVoucherStatus(
      username: (json['username'] ?? '').toString(),
      loginMode: (json['loginMode'] ?? 'same').toString(),
      status: (json['status'] ?? 'WAITING').toString(),
      isOnline: json['isOnline'] == true,
      activeSessions: (json['activeSessions'] as num?)?.toInt() ?? 0,
      maxDevices: (json['maxDevices'] as num?)?.toInt() ?? 1,
      profileName: (json['profileName'] ?? '').toString(),
      speed: (json['speed'] ?? 'مفتوحة').toString(),
      isOpenSpeed: json['isOpenSpeed'] == true,
      formattedOriginalQuota: (json['formattedOriginalQuota'] ?? 'غير محدود').toString(),
      formattedUsed: (json['formattedUsed'] ?? '0 B').toString(),
      formattedRemaining: (json['formattedRemaining'] ?? 'غير محدود').toString(),
      usageDurationSeconds: (json['usageDurationSeconds'] as num?)?.toInt(),
      usedDurationSeconds: (json['usedDurationSeconds'] as num?)?.toInt() ?? 0,
      remainingDurationSeconds: (json['remainingDurationSeconds'] as num?)?.toInt(),
      firstLoginAt: json['firstLoginAt']?.toString(),
      expiresAt: json['expiresAt']?.toString(),
      calendarRemainingSeconds: (json['calendarRemainingSeconds'] as num?)?.toInt(),
    );
  }
}

class VoucherStatusService {
  final ApiClient _api;
  VoucherStatusService(this._api);

  Future<CentralVoucherStatus?> fetchVoucherStatus({String? code}) async {
    final query = (code != null && code.trim().isNotEmpty)
        ? '?code=${Uri.encodeQueryComponent(code.trim())}'
        : '';
    final res = await _api.get('/api/customer/voucher-status$query');
    if (res['success'] == true && res['voucher'] is Map<String, dynamic>) {
      return CentralVoucherStatus.fromJson(res['voucher'] as Map<String, dynamic>);
    }
    return null;
  }
}
