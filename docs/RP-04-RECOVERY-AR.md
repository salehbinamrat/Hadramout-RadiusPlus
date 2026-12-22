# RP-04 · أدلة الإقلاع والاسترداد · 22 ديسمبر 2026

**القرار معلّق.** هذا تحقق من المصدر والمختبر. النسخة التي يشغلها جهاز المشتركين وملفات المشرف المثبّتة وصلاحياتها وبصمات الترحيلات غير متحققة. لا يترتب على التقرير سماح بتثبيت أو ترقية أو نقل وسم. لا يبدّل هذا السجل أي قرار تاريخي أو يُعيد تصنيف فحص متخطّى.

## تدقيق مسار 24.0.4 إلى 24.0.9

أبلغ المالك عن `b1bcfcf`. يحدد ذلك إيداعًا في Git دون إثبات حالة الخادم. أعادت [مقارنة GitHub](https://github.com/salehbinamrat/Hadramout-RadiusPlus/compare/b1bcfcf23168a390ccb68dda8ad1a0102798dabc...9039326e2a0b96be5f6a1c2fe30ec3b658583da5) 156 مسارًا تطابقت أسماؤها مع Git محليًا. تغيّر **صفر ملف** ضمن المسارات الثمانية التي تفحصها الدالة والعامل في هاتين الشجرتين. تطابقت سبعة كائنات وغاب `frontend/prisma` في الطرفين. رقم 14 في لقطة التدقيق السابقة لم يتكرر لهذه المقارنة. يبقى سبب الاختلاف مفتوحًا. يختلف أساس مختبر الصيانة `aca57e0` عن المصدر المبلّغ عنه.

للتحقق بأمر قراءة واحد من جذر نسخة كاملة مع Node 24، ينفذ المقطع دالة المشروع، ويرفض عدم تطابق مصادر السياسة، ويفحص كل مسار دون تعديلات أو تنزيلات. مدخل المقارنة الضابط هو تاريخ المستودع الحقيقي. لا تُستخدم نتيجة الدالة وحدها لاتخاذ قرار ترقية.

```bash
node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {protectedPaths, routineUpgrade} from './backend/src/server/update-readiness.ts';
const git = args => execFileSync('git', ['--no-replace-objects', ...args], {encoding:'utf8'});
const from = 'b1bcfcf23168a390ccb68dda8ad1a0102798dabc';
const to = '9039326e2a0b96be5f6a1c2fe30ec3b658583da5';
const control = 'aca57e0bfa2b108edb16fb09172c85d16fb10c08';
const worker = 'frontend/vps-install/safe-update/worker.sh';
assert.equal(git(['merge-base',from,to]).trim(), from);
assert.equal(git(['show',from+':VERSION']).trim(), '24.0.4');
assert.equal(git(['show',to+':VERSION']).trim(), '24.0.9');
for (const file of [worker, 'backend/src/server/update-readiness.ts', 'backend/src/server/server-update-policy.ts']) {
  for (const ref of [from,to]) assert.equal(git(['show',ref+':'+file]), readFileSync(file,'utf8'));
}
const lines = readFileSync(worker,'utf8').split('\n').filter(x => x.includes('diff --quiet "$LOCAL" "$TARGET" -- '));
assert.equal(lines.length,1);
assert.deepEqual(lines[0].split(' -- ')[1].split(' '), protectedPaths);
assert.equal(new Set(protectedPaths).size, 8);
const paths = git(['diff','--name-only','--no-renames','-z',from,to]).split('\0').filter(Boolean);
assert.equal(paths.length,156);
for (const p of protectedPaths) {
  const tree = ref => git(['ls-tree',ref,'--',p]);
  assert.equal(tree(from),tree(to));
  assert.equal(Boolean(tree(from)),p!=='frontend/prisma');
  assert.equal(paths.some(x=>x===p || x.startsWith(p+'/')),false);
}
assert.equal(routineUpgrade(git,from,to),true);
assert.equal(routineUpgrade(git,control,to),false);
console.log('PASS 156 changed, 0 protected, 8 checked, control rejected');
NODE
```

## دليلان منفصلان

- **PASS · اختبار سياسة** على Debian 13.7 وNode 24.22.3. انتهى المقطع أعلاه بصفر. على شجرة `0076b61de036e3b7b5c5bac7441922d6706ca08a` اجتازت 44/44 حالة في 2.79 ثانية دون تخطٍّ. شملت غياب الاعتماد وحساب المساحة ورفض سجل استعادة متناقض واختبار تحقق تقارير الضيف ببيانات مصطنعة. الاختبارات لا تُصدر توقيعًا تشغيليًا.

```bash
node --test scripts/phase5a/report.test.mjs backend/tests/{radiusplus-panel,hadramout-update-source,panel-prerequisites,update-storage,v24-local-update}.test.mjs
```

- **PASS · ضيفان بلا بطاقة شبكة** في [تشغيل GitHub على الطلب 54](https://github.com/salehbinamrat/Hadramout-RadiusPlus/actions/runs/51131002362). شجرة رأس الطلب وشجرة مرجع فحص GitHub المؤقت `57ec2106706ce33992d9079a2100153c94f3ceca` متطابقتان عند `00ddf352d06cf31d559cd4c5beb528662ac51a6d`. نجح [Debian 12](https://github.com/salehbinamrat/Hadramout-RadiusPlus/actions/runs/51131002362/job/157901677493) و[Debian 13](https://github.com/salehbinamrat/Hadramout-RadiusPlus/actions/runs/51131002362/job/157901676667). شملت [خطوات الفحص](../.github/workflows/phase5a.yml) تشغيل خدمات الضيف والإقلاع الثاني والدخول المحلي والانقطاع والتعافي. يشترط [مدقق الدليل](../scripts/phase5a/report.mjs) استعادة قاعدة البيانات والملفات والعودة من تبديل تجريبي منقطع مع حفظ الرصيد وتسجيل نتيجة واحدة.
- **BLOCKED · تحقق مستقل من القياسات** أعادت واجهة GitHub بيانات المرفقين 17579141920 و17579431830، وحُجب تنزيل المحتوى. لا يُستنتج زمن الاستعادة من مدة تنفيذ العمل. لا يمكن تعميم هذا الفحص على تثبيت Dell أو نسخة مدمجة من الفروع.

## ما يلزم قبل تغيير القرار

1. **NOT RUN** يتولى مسؤول التشغيل اختبار المثبت الكامل والوصول السلكي وإقلاع Dell بمعزل عن المشتركين. يراجع مسؤول الشبكة سياسة الإدارة وNAS من مسار مستقل.
2. **BLOCKED** يطابق مسؤول قاعدة البيانات مع مسؤول التشغيل هوية العامل المثبت وبصمات الشيفرة والملفات والترحيلات ونسخة البيانات المستعادة في مختبر مخوّل. يبقى الانتقال من الجهاز الحالي خارج التحديث الروتيني حتى اكتمال التأهيل الخاص.
3. **NOT RUN** يتولى مسؤول الإصدار بعد تفويض منفصل [التحقق من الهدف الموقّع](RADIUSPLUS-APPROVAL-AR.md) ثم اختبار بدء الخدمة والفشل والانقطاع والإقلاع والاستعادة المتكررة على مرشح واحد. لا يوجد اعتماد موقّع موثّق في هذا الفحص.
4. لا يوجد إسناد شخصي للمراجعة المستقلة أو اعتماد للإنتاج. إزالة سجل الأدلة تعكس هذه الدفعة المحلية فقط. لا تعديل تشغيلي يحتاج إلى استرجاع.

## استكمال تجربة اللوحة · 22 ديسمبر 2026

شيفرة الاختبار `5b3acb58d14b644198b8a5db173150641b30a698` وشجرتها `0b7a1979a7eb6c83b6580faf9b7ef296e69bd434`. أُضيفت [تجربة استعادة](../frontend/scripts/update-panel-recovery.mjs) إلى [اختبار اللوحة](../frontend/scripts/update-panel-browser.mjs) في مسار Chromium الموجود. لا مسار API جديد أو تغيير لعامل الإنتاج أو قواعد الترخيص. تُعكس الدفعة بعكس فرق فرع RP-04 كاملًا. البيئة Debian 13.7 وNode 24.22.3 وChromium 156.0.8078.79 محليًا.

| نطاق الدليل | نتيجة الاختبار |
|---|---|
| مصدر مستقل | PASS. من استنساخ HTTPS كامل نظيف لـ`9039326` نجح `bash frontend/vps-install/install-radiusplus-debian.sh --check` برمز 0 دون تثبيت. |
| تبديل ملفات فعلي معزول | PASS. من نسخة عمل مستقلة عند `9039326` نجح `node scripts/panel-switch-lab.mjs b1bcfcf23168a390ccb68dda8ad1a0102798dabc` برمز 0. جرى استخراج شجرتي 24.0.4 و24.0.9 وتبديل الدليل ثم إرجاعه مرتين. حُفظت مهمة طباعة مصطنعة وأذونها. لا خدمات أو قاعدة بيانات في هذا الاختبار. |
| لوحة بعرض 360 بكسل ومعالج الطلب | PASS. شُغّل مدخل المتصفح من مجلد مؤقت باعتماديات الاختبار الواردة في [المشغّل](../frontend/scripts/test-update-panel-browser.sh) ومتغير CHROMIUM_PATH. خرج بصفر في 31 ثانية. وصلت الطلبات إلى GET وPOST الفعليين عبر loopback. اعترض المختبر الجلسة وبيانات الحساب وعرض الناشر واستدعاء المشرف. نقص المساحة عند التأكيد أعاد 503، تغيّر البصمة 409، سحب الصلاحية في أثناء التحقق 403. لم يعبر أي منها حدّ استدعاء المشرف. بعد تصحيحها قُبل الطلب 202 مرة واحدة. |
| الاسترداد ومطابقة القرار | PASS. بعد تبديل مجلدين تجريبيين نفّذ المختبر استعادة الملفات مرتين. أبقت دالة finish_recovery الحقيقية سجل الانتقال عند فشل الهوية أو الصحة أو حفظ العمليات أو بقاء ترحيل معلّق. استُبدلت فحوص المضيف باستجابات اختبار محددة. منعت اللوحة التكرار ورفض POST المباشر برمز 409. بعد زوال المانع اختفى السجل وظهرت نتيجة فشل التحديث واستعادة السابق. |
| التراجع المقصود إلى شيفرة سابقة | PASS إلى حدود الأمر. إلغاء التأكيد لم يرسل طلبًا. رُفض تبدّل مصدر التراجع برمز 409، وقُبل طلب restore-code المطابق بمعرّف مستقل برمز 202. العرض مصطنع، ولم تُثبت ترقية موقّعة. |
| فحوص مساندة متداخلة | PASS. نجح 81/81 من اختبارات السياسة وأدلة الاستعادة في 9.53 ثوانٍ، و115/115 من فحوص الواجهة في 0.88 ثانية، وفحصا host-readiness-test.sh وlab-guest-readiness-test.sh. استُخدمت بيانات ومفاتيح تجريبية مؤقتة فقط. |

في أول تشغيل للتجربة الإضافية انتظر الاختبار شرطًا في عرض أزالته اللوحة عند انتهاء الطلب وخرج بمهلة. صُحّح تسلسل الاختبار بقراءة إخفاق الاستعادة أولًا ثم جلب عرض جديد وإثبات استمرار القفل. لم يُحذف شرط المنع. لا تثبت هذه الجولة تشغيل systemd أو PM2 على جهاز المشتركين أو نجاح استعادة بياناته، ولا تنقل نتائج الطلب 54 إلى رأس هذا الفرع.

لإعادة مجموعة السياسة من جذر المشروع مع Node 24 في مختبر مستقل استخدم Bash.

```bash
node --test scripts/phase5a/*.test.mjs scripts/{panel-setup,airmax-maintenance,radiusplus-switch-plan,verify-publisher-release,radiusplus-ci-summary}.test.mjs backend/tests/{hadramout-update-source,panel-prerequisites,radiusplus-panel,signed-release,update-storage,v24-local-update}.test.mjs frontend/scripts/verify-independent-upgrade-evidence.test.mjs
```
