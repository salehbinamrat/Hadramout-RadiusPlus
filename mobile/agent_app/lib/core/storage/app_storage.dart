import 'package:flutter_secure_storage/flutter_secure_storage.dart';

class AppStorage {
  AppStorage._internal();
  static final AppStorage instance = AppStorage._internal();

  final _storage = const FlutterSecureStorage(aOptions: AndroidOptions(encryptedSharedPreferences: true));

  static const _serverUrlKey = 'server_base_url';

  /// Every Salfanet Radius install runs on its own domain — this app isn't
  /// built for one specific ISP, so the server URL is configurable at
  /// runtime rather than baked in at compile time.
  Future<void> saveServerUrl(String url) => _storage.write(key: _serverUrlKey, value: url);
  Future<String?> readServerUrl() => _storage.read(key: _serverUrlKey);

  static const _themeModeKey = 'theme_mode';
  Future<void> saveThemeMode(String mode) => _storage.write(key: _themeModeKey, value: mode);
  Future<String?> readThemeMode() => _storage.read(key: _themeModeKey);

  Future<String?> readPrinter(String scope) => _storage.read(key: 'printer_$scope');
  Future<void> savePrinter(String scope, String value) => _storage.write(key: 'printer_$scope', value: value);

  Future<String?> pendingIssue(String scope) => _storage.read(key: 'pending_issue_$scope');
  Future<void> saveIssue(String scope, String value) => _storage.write(key: 'pending_issue_$scope', value: value);
  Future<void> clearIssue(String scope) => _storage.delete(key: 'pending_issue_$scope');

  Future<String?> readPrintReceipts(String scope) => _storage.read(key: 'print_receipts_$scope');
  Future<void> writePrintReceipts(String scope, String? value) => value == null
      ? _storage.delete(key: 'print_receipts_$scope')
      : _storage.write(key: 'print_receipts_$scope', value: value);

  static const _tokenKey = 'agent_token';
  Future<void> saveToken(String token) => _storage.write(key: _tokenKey, value: token);
  Future<String?> readToken() => _storage.read(key: _tokenKey);
  Future<void> clearToken() => _storage.delete(key: _tokenKey);
}
