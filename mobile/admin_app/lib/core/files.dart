import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:share_plus/share_plus.dart';

import 'api/api_client.dart';
import 'widgets/dialogs.dart';

/// Check the complete filename after selection. Platform extension filters
/// may not recognize encrypted backups and cannot distinguish .tar.gz from .gz.
enum BackupFormat {
  database(['.sql', '.gz', '.enc']),
  freeRadius(['.tar.gz'], maxMiB: 10);

  const BackupFormat(this.suffixes, {this.maxMiB});
  final List<String> suffixes;
  final int? maxMiB;

  String? validationError(String name, int size) {
    if (!suffixes.any(name.toLowerCase().endsWith)) {
      return 'اختر نسخة احتياطية بأحد الامتدادات التالية ${suffixes.join('، ')}.';
    }
    if (size <= 0) return 'ملف النسخة الاحتياطية فارغ.';
    final limit = maxMiB;
    if (limit != null && size > limit * 1024 * 1024) {
      return 'يتجاوز حجم النسخة الاحتياطية $limit ميغابايت.';
    }
    return null;
  }
}

/// Picks a file and uploads it as multipart. Returns the server response,
/// or null when nothing was picked or the upload failed (already toasted).
Future<dynamic> pickAndUpload(
  BuildContext context,
  String path, {
  String field = 'file',
  Map<String, dynamic>? fields,
  List<String>? extensions,
  BackupFormat? backupFormat,
}) async {
  final picked = await FilePicker.platform.pickFiles(type: extensions == null ? FileType.any : FileType.custom, allowedExtensions: extensions);
  final file = picked?.files.single;
  if (file == null || file.path == null || !context.mounted) return null;
  final error = backupFormat?.validationError(file.name, file.size);
  if (error != null) {
    showToast(context, error);
    return null;
  }
  dynamic result;
  final ok = await runAction(context, () async {
    result = await ApiClient.instance.upload(path, file.path!, field: field, filename: file.name, fields: fields);
  });
  return ok ? result : null;
}

/// Downloads a server-generated file and opens the share sheet so staff can
/// save it or send it on (WhatsApp, Drive, email).
Future<void> downloadAndShare(BuildContext context, String path, String filename, {Map<String, dynamic>? query}) async {
  final api = ApiClient.instance;
  final generation = api.uploads.generation;
  try {
    final local = await api.download(path, filename, query: query);
    if (!context.mounted || generation != api.uploads.generation) {
      await File(local).parent.delete(recursive: true);
      return;
    }
    await Share.shareXFiles([XFile(local)], subject: filename);
  } on ApiException catch (e) {
    if (context.mounted && generation == api.uploads.generation) showToast(context, e.message);
  } catch (_) {
    if (context.mounted && generation == api.uploads.generation) showToast(context, 'تعذّرت مشاركة الملف.');
  }
}
