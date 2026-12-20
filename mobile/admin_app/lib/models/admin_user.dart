class AdminUser {
  AdminUser({required this.id, required this.username, required this.name, required this.role, this.email, this.permissions});

  final String id;
  final String username;
  final String name;
  final String role;
  final String? email;

  bool get isSuperAdmin => role == 'SUPER_ADMIN';
  bool get canReviewTransfers => can('invoices.view') && can('invoices.approve');

  /// Never grant global controls from the cached role in the session cookie.
  static AdminUser? verified(Map<String, dynamic> session, dynamic response) {
    final id = session['id'];
    if (id is! String || id.isEmpty || response is! Map || response['success'] != true ||
        response['userId'] != id || response['warning'] != null || response['permissions'] is! List) {
      return null;
    }
    final role = response['role'];
    if (!const {'SUPER_ADMIN', 'FINANCE', 'CUSTOMER_SERVICE', 'MARKETING', 'VIEWER'}.contains(role) ||
        response['global'] != (role == 'SUPER_ADMIN')) {
      return null;
    }
    final account = AdminUser.fromJson({...session, 'role': role});
    account.permissions = (response['permissions'] as List).whereType<String>().toSet();
    return account;
  }

  /// Permission keys of this account, as the web sidebar uses them. Null
  /// when they could not be loaded (an older server refused the request):
  /// then permission-gated actions remain hidden.
  Set<String>? permissions;

  /// Whether a menu, tab or shortcut needing [key] is shown.
  bool can(String? key) => key == null || isSuperAdmin ||
      (key != 'global' && (permissions?.contains(key) ?? false));

  /// Whether this account may change anything at all. Fail-closed: when the
  /// permission list could not be read (null) a non-Super-Admin is treated as
  /// read-only, so buttons for add, edit and delete stay hidden. The server
  /// still enforces every write; this only keeps the screen honest.
  bool get canWrite => isSuperAdmin || (permissions?.any(_isWriteKey) ?? false);

  static bool _isWriteKey(String k) => const [
        '.create', '.edit', '.delete', '.manage', '.generate', '.approve', '.reject',
        '.send', '.broadcast', '.isolate', '.templates', '.providers', '.categories', '.permissions',
      ].any(k.endsWith);

  factory AdminUser.fromJson(Map<String, dynamic> json) {
    return AdminUser(
      id: (json['id'] ?? '').toString(),
      username: (json['username'] ?? '').toString(),
      name: (json['name'] ?? json['username'] ?? '').toString(),
      role: (json['role'] ?? '').toString(),
      email: json['email']?.toString(),
    );
  }
}


/// Supported destinations shared by the menu and notification links.
const adminRoutePermissions = <String, String>{
  '/admin/network/routers': 'routers.view',
  '/admin/hotspot/voucher': 'vouchers.view',
  '/admin/hotspot/agent': 'hotspot.view',
  '/admin/hotspot/agent/deposits': 'invoices.approve',
  '/admin/manual-payments': 'invoices.view',
  '/admin/session': 'sessions.view',
  '/admin/sessions': 'sessions.view',
  '/admin/sessions/pppoe': 'sessions.view',
  '/admin/sessions/hotspot': 'sessions.view',
  '/admin/pppoe/registrations': 'registrations.view',
  '/admin/pppoe/approvals': 'registrations.approve',
  '/admin/pppoe/users': 'customers.view',
  '/admin/logs/activity': 'settings.view',
  '/admin/invoices': 'invoices.view',
};

String? adminLinkReason(AdminUser? user, String path) {
  final permission = adminRoutePermissions[path];
  if (permission == null) return 'هذا الخيار غير متاح في تطبيق الإدارة.';
  if (user?.can(permission) != true) return 'صلاحيات هذا الحساب لا تسمح بفتح هذا الخيار.';
  return null;
}
