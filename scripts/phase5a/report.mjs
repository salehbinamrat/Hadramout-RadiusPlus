// This process runs on the host. The guest report may contain private test
// details, so construct a new projection before emitting any evidence.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const apps = ['salfanet-frontend', 'salfanet-backend', 'salfanet-cron', 'salfanet-wa'];
const services = ['nginx', 'mariadb', 'freeradius', 'health', 'outage503'];
const sha = /^[0-9a-f]{40}$/;
const bootId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const duration = value => Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;

class InvalidEvidence extends Error {}
function check(valid, message) {
  if (!valid) throw new InvalidEvidence(message);
}

// Require the individual assertions even when the summary says ok.
function passed(section, flags) {
  return record(section) && section.ok === true &&
    flags.every(key => section[key] === true);
}

export function verifyReport(raw, expectedSHA, expectedDebian, expectedBoot) {
  check(record(raw), 'بنية تقرير الضيف غير صالحة.');
  check(typeof expectedSHA === 'string' && sha.test(expectedSHA) && !/^0+$/.test(expectedSHA) &&
    raw.commit === expectedSHA, 'تعذّرت مطابقة بصمة النسخة.');
  check(['12', '13'].includes(expectedDebian) && raw.debian === expectedDebian,
    'تعذّرت مطابقة إصدار Debian.');
  check(typeof expectedBoot === 'string' && bootId.test(expectedBoot) && raw.firstBoot === expectedBoot,
    'تعذّرت مطابقة معرّف الإقلاع الأول مع سجل المضيف.');
  check(typeof raw.secondBoot === 'string' && bootId.test(raw.secondBoot) &&
    raw.secondBoot.toLowerCase() !== expectedBoot.toLowerCase(), 'لم يثبت حدوث إقلاع ثانٍ مستقل.');
  check(duration(raw.uptimeMs) && raw.uptimeMs > 0, 'زمن تشغيل الضيف غير صالح.');
  check(Array.isArray(raw.interfaces) && raw.interfaces.length === 1 && raw.interfaces[0] === 'lo',
    'لم يثبت عزل شبكة الضيف.');
  check(Array.isArray(raw.pm2) && raw.pm2.length === apps.length && apps.every(app => raw.pm2.includes(app)),
    'تعذّر إثبات تشغيل عمليات PM2 الأربع.');
  check(passed(raw.pm2Installer, ['saved', 'retryBlocked', 'unitRestored']),
    'لم تكتمل أدلة حفظ PM2 وحماية التثبيت القائم والاستعادة عبر وحدة المثبّت.');
  for (const name of services) check(raw[name] === true, 'لم ينجح فحص ' + name + '.');
  check(duration(raw.recoveryMs), 'زمن عودة الخدمة غير صالح.');
  check(passed(raw.login, ['loopbackOnly', 'rebooted', 'nginx', 'loginRecorded', 'scopedDashboard', 'signedOut', 'fixtureDisabled']),
    'لم ينجح فحص الدخول المحلي.');
  check(passed(raw.database, ['allRowsMatch', 'schemaMatches', 'radiusTriggersVerified', 'laterWritePreserved']) &&
    duration(raw.database.restoreMs),
    'دليل استعادة قاعدة البيانات غير مكتمل.');
  check(passed(raw.files, ['synthetic']) && raw.files.ownershipTest === 'mixed-uid-gid' &&
    Number.isInteger(raw.files.distinctOwners) && raw.files.distinctOwners >= 2 &&
    Number.isInteger(raw.files.distinctGroups) && raw.files.distinctGroups >= 3 && duration(raw.files.restoreMs),
    'دليل استعادة الملفات غير مكتمل.');

  check(passed(raw.rollback, ['prePm2', 'healthVerified', 'journalClosed', 'singleHistoryEntry',
    'balancePreserved', 'configurationPreserved']) && raw.rollback.restoredCommit === expectedSHA,
    'تعذّر إثبات استعادة النسخة بعد انقطاع التبديل.');

  // Never spread raw, nested guest records or arbitrary values into the
  // upload. Only validated scalars and the fixed set of identifiers leave.
  return {
    commit: expectedSHA, debian: expectedDebian, firstBoot: expectedBoot, secondBoot: raw.secondBoot,
    interfaces: ['lo'], uptimeMs: raw.uptimeMs, pm2: [...apps],
    pm2Installer: { ok: true, saved:true, retryBlocked:true, unitRestored:true },
    nginx: true, mariadb: true, freeradius: true, health: true, outage503: true,
    recoveryMs: raw.recoveryMs, login: { ok: true, loopbackOnly:true, rebooted:true, nginx:true, loginRecorded:true, scopedDashboard:true, signedOut:true, fixtureDisabled:true },
    rollback: { ok: true, restoredCommit:expectedSHA, prePm2:true, healthVerified:true,
      journalClosed:true, singleHistoryEntry:true, balancePreserved:true, configurationPreserved:true },
    database: { ok: true, restoreMs: raw.database.restoreMs, allRowsMatch:true, schemaMatches:true, radiusTriggersVerified:true, laterWritePreserved:true },
    files: { ok: true, restoreMs: raw.files.restoreMs, synthetic:true, ownershipTest:"mixed-uid-gid", distinctOwners:raw.files.distinctOwners, distinctGroups:raw.files.distinctGroups },
  };
}

function summary(report) {
  return [
    '## نتائج مختبر المرحلة 5A على Debian ' + report.debian,
    '',
    'طابقت نسخة الضيف الإيداع `' + report.commit + '`. تغيّر معرّف الإقلاع ونجح الدخول المحلي مع اقتصار الشبكة على `lo`.',
    '',
    'استُخدمت خطوة PM2 من المثبّت مع حزمة مبنية مسبقًا. رُفضت إعادة التثبيت وحُمّلت العمليات الأربع من الوحدة المولّدة. نجحت فحوص PM2 وNginx وMariaDB وFreeRADIUS. أعادت نقطة الصحة HTTP 503 أثناء الانقطاع ثم تعافت الخدمة.',
    '',
    'أعاد المشرف النسخة المختبرة قبل PM2 بعد تبديل تجريبي منقطع. اجتازت الخدمة فحص الصحة وبقيت الإعدادات والرصيد وسُجلت نتيجة استعادة واحدة. لم يُختبر نشر إصدار موقّع.',
    '',
    '| القياس | الزمن بالملّي ثانية |',
    '|---|---:|',
    '| مدة تشغيل الضيف بعد الإقلاع | ' + report.uptimeMs + ' |',
    '| عودة الخدمة | ' + report.recoveryMs + ' |',
    '| استعادة قاعدة البيانات | ' + report.database.restoreMs + ' |',
    '| استعادة الملفات | ' + report.files.restoreMs + ' |',
    '',
    'تخصّ النتيجة ضيفًا معزولًا وبيانات اختبار. يبقى اعتماد النشر على الخادم الفعلي منفصلًا.',
    '',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const destination = process.env.GITHUB_STEP_SUMMARY;
  try {
    const args = process.argv.slice(2);
    check(args.length === 4, 'يلزم مسار التقرير وبصمة النسخة وإصدار Debian ومعرّف الإقلاع الأول.');
    const [input, commit, debian, firstBoot] = args;
    const report = verifyReport(JSON.parse(readFileSync(input, 'utf8')), commit, debian, firstBoot);
    if (destination) appendFileSync(destination, summary(report));
    process.stdout.write(JSON.stringify(report) + '\n');
  } catch (error) {
    // SyntaxError can quote the input. Filesystem errors can include private paths.
    const reason = error instanceof InvalidEvidence ? error.message : 'تعذّرت قراءة التقرير أو كتابة الملخص.';
    const failure = 'فشل التحقق من أدلة المرحلة 5A. ' + reason;
    process.stderr.write(failure + '\n');
    if (destination) {
      try { appendFileSync(destination, '## ' + failure + '\n'); } catch { /* Already failing closed. */ }
    }
    process.exitCode = 1;
  }
}
