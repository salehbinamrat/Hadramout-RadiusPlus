import 'dart:async';
import 'dart:io';

import 'package:path_provider/path_provider.dart';

/// Only the app's own export directories are eligible. Never follow a link.
class ReportFiles {
  static const lifetime = Duration(hours: 1);
  static const _prefix = 'hadramout-report-';

  static Future<Directory> create({Directory? temp}) async {
    final root = temp ?? await getTemporaryDirectory();
    return root.createTemp(_prefix);
  }

  static Future<void> expireAfterShare(Directory dir) async {
    // Start the grace period after the receiving app was offered the file.
    // Large exports may already have been open for a long time.
    try {
      await File('${dir.path}/.shared').writeAsString('');
    } on FileSystemException {
      // A subsequent launch will also sweep the temporary directory.
    }
    Timer(lifetime, () => unawaited(_remove(dir)));
  }

  static Future<void> _remove(Directory dir) async {
    try {
      if (await FileSystemEntity.type(dir.path, followLinks: false) == FileSystemEntityType.directory) {
        await dir.delete(recursive: true);
      }
    } on FileSystemException {
      // Files can already have been removed by the OS.
    }
  }

  static Future<void> cleanup({Directory? temp, DateTime? now}) async {
    try {
      final root = temp ?? await getTemporaryDirectory();
      final cutoff = (now ?? DateTime.now()).subtract(lifetime);
      await for (final entry in root.list(followLinks: false)) {
        if (entry is! Directory || !entry.path.split(Platform.pathSeparator).last.startsWith(_prefix)) continue;
        final info = await entry.stat();
        if (info.type == FileSystemEntityType.directory && !info.modified.isAfter(cutoff)) {
          await _remove(entry);
        }
      }
    } on Exception {
      // Missing temporary storage must never stop a login.
    }
  }
}
