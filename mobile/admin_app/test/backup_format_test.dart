import 'package:admin_app/core/api/api_client.dart';
import 'package:admin_app/core/files.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('reject unsafe backup names before touching the filesystem', () async {
    for (final name in ['', '..', '../outside', 'subdir/file', r'subdir\file', 'invalid\x00.zip']) {
      await expectLater(ApiClient.instance.download('/api/backup/download/test', name), throwsA(isA<ApiException>()));
    }
  });

  test('database accepts plain, compressed and encrypted backups only', () {
    final check = BackupFormat.database.validationError;
    for (final name in ['db.sql', 'db.SQL.GZ', 'db.sql.gz.enc', 'db.ENC']) {
      expect(check(name, 1), isNull, reason: name);
    }
    for (final name in ['db.sql.zip', 'db.zip', 'dbsql', 'db.enc.tmp']) {
      expect(check(name, 1), isNotNull, reason: name);
    }
    expect(check('db.sql', 0), isNotNull);
  });

  test('FreeRADIUS requires a nonempty tar.gz of at most 10 MiB', () {
    final check = BackupFormat.freeRadius.validationError;
    const limit = 10 * 1024 * 1024;
    expect(check('config.TAR.GZ', limit), isNull);
    expect(check('config.tar.gz', limit + 1), isNotNull);
    expect(check('config.tar.gz', 0), isNotNull);
    for (final name in ['config.tar', 'config.tgz', 'config.zip', 'config.gz', 'db.sql.gz']) {
      expect(check(name, 1), isNotNull, reason: name);
    }
  });
}
