import 'dart:io';

import 'package:admin_app/features/reports/report_files.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('D28 retain a live share, expire on next launch, ignore unrelated paths and links', () async {
    final temp = await Directory.systemTemp.createTemp('report-cleanup-test-');
    addTearDown(() => temp.delete(recursive: true));
    final share = await ReportFiles.create(temp: temp);
    final file = await File('${share.path}/report.csv').writeAsString('data');
    final unrelated = await temp.createTemp('report-');
    final otherFile = await File('${unrelated.path}/retain').writeAsString('other');
    if (!Platform.isWindows) {
      await Link('${temp.path}/hadramout-report-link').create(unrelated.path);
    }
    final created = (await share.stat()).modified;
    await ReportFiles.cleanup(temp: temp, now: created.add(const Duration(minutes: 59)));
    expect(await file.readAsString(), 'data');
    await ReportFiles.cleanup(temp: temp, now: created.add(ReportFiles.lifetime));
    expect(await share.exists(), isFalse);
    expect(await otherFile.readAsString(), 'other');
  });
}
