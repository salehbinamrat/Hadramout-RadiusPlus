import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const current = [
  'update-source', 'local-regressions', 'security-contracts', 'debian-update-lab',
  'debian-runtime-lab', 'debian-independent-runtime-lab', 'systemd-request-lab',
  'update-panel-browser', 'schema-baseline-lab', 'build', 'backend-build',
];
export const historical = [
  'historical-reference-import', 'debian-independent-reboot-lab', 'debian-independent-full-upgrade-lab',
  'debian-current-host-panel-lab', 'debian-vm-reboot-lab', 'release-candidate-evidence',
];
const labels = { success:'نجح', failure:'فشل', cancelled:'أُلغي', skipped:'تخطّاه GitHub' };
export function summarize(needs) {
  const required = [...new Set([...current, ...Object.keys(needs).filter(k => !historical.includes(k))])];
  const passed = required.filter(k => needs[k]?.result === 'success').length;
  const rows = list => list.map(k => '| `'+k+'` | '+(labels[needs[k]?.result] ?? 'لا توجد نتيجة')+' |').join('\n');
  const valid = passed === required.length && historical.every(k => needs[k]?.result === 'skipped');
  return { valid, markdown: [
    '## فحوص Hadramout RadiusPlus',
    'نجح '+passed+' من '+required.length+' فحصًا مطلوبًا. لا يُحتسب أي فحص متخطّى ضمنها.',
    '| الفحص | النتيجة |','|---|---|',rows(required),'',
    'يفحص debian-runtime-lab الانتقال بين بنائين والتراجع وإعادة التطبيق وحفظ سجلات RADIUS على Debian مع MariaDB مؤقتة.',
    '## الفحوص المرتبطة بالسجل السابق',
    'تتطلب مهمتا استيراد التاريخ وإعادة الإقلاع إيداعات خاصة بالسجل السابق. تعتمد بقية هذه المجموعة عليهما. تبقى إعادة تشغيل الآلة والترقية الموقّعة من اللوحة واعتماد النشر بحاجة إلى إثبات مستقل.',
    '| الفحص | النتيجة |','|---|---|',rows(historical),'',
    valid ? 'اكتملت فحوص التغيير الحالي فقط.' : 'راجع الفحوص المفقودة أو المتعثرة وشروط تشغيل المختبرات قبل الدمج.',
  ].join('\n\n').replaceAll('|\n\n|','|\n|')+'\n' };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = summarize(JSON.parse(process.env.CI_NEEDS));
  appendFileSync(process.env.GITHUB_STEP_SUMMARY,report.markdown);
  if (!report.valid) process.exitCode = 1;
}
