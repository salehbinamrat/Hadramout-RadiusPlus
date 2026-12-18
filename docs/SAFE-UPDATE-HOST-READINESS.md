# فحص التوافق قبل الترقية الأولى — AR13a.16

> وثيقة تاريخية تخصّ Radius2. البصمات وأوامر الاستنساخ التالية تخصّ سجلّه القديم. لا تستخدمها لمستودع RadiusPlus. اتبع [خطة التأهيل](RADIUSPLUS-FINAL-PLAN-AR.md) و[دليل الترقية](../UPGRADE_GUIDE.md).

هذه خطوة تشخيصية فقط؛ لا تعني اعتماد تحديث الإنتاج. بعد مراجعة الشفرة من نسخة مستقلة موثوقة، يمكن لمسؤول Debian تشغيل `sudo bash frontend/vps-install/safe-update/host-readiness.sh` بدون أي وسيطات. لا تشغّل كودًا غير موثوق بصلاحية root.

يعرض التقرير رموز PASS/HOLD، وبصمة Git المثبتة، ومساحة القرص بالكيلوبايت. لا يطبع كلمات المرور أو مفاتيح الجلسة أو محتويات .env أو عنوان Git origin. لا ينزل حزمًا، ولا يبدأ أو يوقف خدمة، ولا يغير قاعدة البيانات أو ينشئ طلب تحديث. يفحص مسار التثبيت القياسي، المستخدم غير root، تطابق env، البيانات المحلية غير المدعومة، أصل Git ونظافة المصدر، خدمات PM2/MariaDB/Nginx/FreeRADIUS، صحة HTTP المحلية، socket قاعدة البيانات، المساحة وفق معادلة العامل، وحالة الاستعادة. يستعمل استعلام SELECT فقط. قد تسجل الخدمات طلبات الصحة في سجلاتها المعتادة.

RESULT=PRECHECK_ONLY يعني نجاح هذه الفحوص الأولية فقط. لا يغطي تشغيل عمليات PM2 الأربع منفردة ولا فحص مخطط Prisma أو صلاحية إصدار GitHub أو الاستعادة الفعلية أو اختبار إعادة إقلاع VM أو تشغيل التحديث التالي من اللوحة. لا يعد إذنًا بتثبيت bootstrap أو ترقية الإنتاج. RESULT=HOLD يعني عدم المتابعة إلى أن يعالج المسؤول السبب. لا نشر server-approved حتى قبول VM الكامل.

أضيف اختبار CI للتوافق الهيكلي (روابط env المتطابقة، اختلاف المحتوى، env إضافي، رفع محلي، مساحة القرص)، وليس تنفيذًا على الخادم الحالي.


AR13a.29: REPORT_VERSION=2 يضيف فحص توفر أدوات node/pnpm/pm2/gcc/g++/make/python3 تحت حساب التطبيق نفسه (لا تثبيت ولا تجميع)، ويمرر مساعدات Git من النسخة الخاصة بالمسؤول عبر stdin إلى المستخدم غير المميز؛ لا تفتح صلاحية القراءة لمجلد root. يختبر التشخيص فعليًا قبل bootstrap في VM. ما زال PRECHECK_ONLY لا يعني موافقة إنتاجية.


## AR13a.30

### إجراء فحص الخادم الفعلي قبل اتخاذ قرار الترقية

نجحت أداة التشخيص بالإصدار الثاني في المختبر الحقيقي، لكن لم تُشغّل على خادم المستخدم. الفحص التالي لا يثبت اعتماد الإنتاج. ينشئ نسخة مؤقتة مستقلة للشفرة داخل مجلد خاص بالمسؤول ويزيلها بعد الفحص، ولا يغير التثبيت القائم أو إعداداته أو بياناته. يحتاج Git وNode والأدوات الموجودة أصلًا؛ لا يثبت حزمًا. راجع هذه الشفرة في المستودع قبل التنفيذ بصلاحية root.

```bash
sudo bash -eu <<'HADRAMOUT_READINESS'
set -o pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0
export GIT_ALLOW_PROTOCOL=https:file
repo=https://github.com/salehbinamrat/Hadramout-Radius2.git
candidate=2c24ca2490471ad76e6a59f80472c0f14aaafd84
diagnostic=c5626e1d175ab5e537e64cdab1fe533d1968eb17
work=$(mktemp -d /root/hadramout-readiness.XXXXXX)
trap 'rm -rf -- "$work"' EXIT
git -c http.followRedirects=false -c fetch.fsckObjects=true clone --no-checkout --single-branch --branch main "$repo" "$work/source"
git -C "$work/source" fsck --full --strict
git -C "$work/source" merge-base --is-ancestor "$diagnostic" refs/remotes/origin/main
git -C "$work/source" merge-base --is-ancestor "$candidate" "$diagnostic"
[ "$(git -C "$work/source" rev-parse "$diagnostic^{tree}")" = "9d02346837cf0ed07b75e6c083c419d09782eb30" ]
[ "$(git -C "$work/source" rev-parse "$candidate^{tree}")" = "aea2eeafa9b83c00b16394891dee5a1e9ebb1e97" ]
[ "$(git -C "$work/source" archive --format=tar "$candidate" | sha256sum | cut -d' ' -f1)" = "740b2f3b150f5cb14aeba3288c34bc7d84e53dbbaaa68013bb220016dadd8ac8" ]
git -C "$work/source" -c core.hooksPath=/dev/null checkout --detach "$diagnostic"
bash "$work/source/frontend/vps-install/safe-update/host-readiness.sh"
HADRAMOUT_READINESS
```

أرسل مخرجات التقرير من REPORT_VERSION إلى RESULT فقط، دون ملفات .env أو كلمات المرور أو مفاتيح SSH أو سجلات PM2 الخام. حتى PRECHECK_ONLY ليس ترخيصًا للتحديث: يلزم مطابقة الإصدار المثبت مع المرشح وتقييم وضع الخادم والنسخة الاحتياطية المستقلة. HOLD أو فشل الأمر يعني التوقف وعدم تشغيل التحديث القديم أو bootstrap. لا يوجد server-approved منشور حتى هذه المراجعة. هذا الإجراء يشغل تشخيصًا تمت مراجعته واختباره في VM، وليس أمر تحديث.

## Current installed version qualification — 2026-12-11

Owner screenshot reports c1c75d9; GitHub resolves it to `c1c75d94aa2f25acd2f2414c9eb381040a3c5414` (merge #87). This version is newer than the previous lab candidate 2c24ca2. That approval cannot update this installation. The new lab independently installs the exact screenshot baseline with synthetic data, restores after a reboot, checks the host, runs the genuine bootstrap from `f60bb83f51360eeedb711c43bfbec4a3f885ae9f` (main, tree `59c680bb0d80b0909372ab9cafd7f1c4ec6d0531`), checks rejection of a wrong digest, then performs the first valid update from the actual authenticated admin API without a valid terminal update request. Retains the original legacy VM regression. The current comparison has no changes to protected Prisma or FreeRADIUS deployment paths; runtime schema equivalence is still mandatory. The report records both baseline and candidate and is not approval. This is not a field result or permission to publish; validate host readiness and exact candidate evidence first. No production changes or release publication. The candidate currently precedes open hotspot fixes; requalify any newer production target after their accepted merge.

### UP19 — Node runtime parity and source diagnostics

The second owner screenshot reports Node v22.24.0. The current-host VM now pins that exact Node release, while the legacy regression retains v24.22.3. Evidence must explicitly record and match the current-host runtime. The diagnostic reports the app user's Node and pnpm versions without secrets. Future application builds distinguish local Git, remote-origin, fetch, main, approval and history failures using fixed Arabic messages, never raw process output. No source trust rule, privilege boundary or approval requirement is relaxed. This does not change the already installed UI until a separately approved upgrade succeeds. The fixed candidate remains f60bb83; these diagnostic code changes require subsequent qualification if included in the production release.

### UP19.1 — fix VM scenario/accelerator collision

Runs 48736594643 and 48737797286 showed the legacy VM and the first current-host VM passing three reboots, original service recovery, RADIUS and the business fingerprint of 19 records, then failing with exit 2 at the SSH guest invocation before bootstrap. Source review identifies the shared variable `mode`: QEMU acceleration replaced legacy/current-host with kvm/tcg; current-host selected the wrong setup and both guests rejected the invalid argument. Split the immutable upgrade scenario from the accelerator state, print non-secret scenario/identity checkpoints, and execute a four-case early dispatch regression (two scenarios × two accelerators). All original gates remain. Node 22 parity and actual panel acceptance need fresh evidence, not earlier green results. No production changes or approval.

### UP19.2 — preserve the pnpm version probe
Run 48749200445: both scenarios now selected correctly; the current-host fixture actually built c1c75d9 with Node v22.24.0. Both recovered three reboots and retained all 19 business records, but readiness blocked at APP_PNPM_VERSION=HOLD. The lab tracing wrapper captured real stdout and printed a diagnostic line instead of the numeric version expected by host-readiness. Correct only its isolated version-probe branch, preserve actual stdout/exit, verify wrapped and direct versions before expensive builds, add early tests for both flags and nonzero status, and report bounded diagnostics when readiness blocks. Keep the production readiness gate unchanged; no release or production changes. Full new CI is required.


## UP20 — نتيجة المختبر الحالي وخطوة المضيف الفعلي (2026-12-11)

نجحت المسارات العشرة في [48775092766](https://github.com/salehbinamrat/Hadramout-Radius2/actions/runs/48775092766) على رأس #95 `3c587a46429e8255a855532c598c39358a9bae99`؛ دمج إلى `45285939a7e8fea01425c1c6b01b02789186d02a`. نجح التحديث من `c1c75d94aa2f25acd2f2414c9eb381040a3c5414` إلى `f60bb83f51360eeedb711c43bfbec4a3f885ae9f` على Node v22.24.0، مع قبول الطلب الإداري HTTP 202، ورفض البصمة الخاطئة والطلب المكرر وحفظ بصمة 19 سجلًا في 17 جدولًا ونجاح النسخ والاستعادة والمصادقة. دليل [current-host-report.json ضمن مخرجات التشغيل](https://github.com/salehbinamrat/Hadramout-Radius2/actions/runs/48775092766) يخص المرشح f60bb83 فقط وليس main الجديد أو الموافقة الإنتاجية. لم ينشر server-approved. لا تستخدم أمر AR13a.30 القديم الذي يثبت المرشح 2c24ca2 الأقدم من النسخة الحالية.

للفحص فقط، استخدم نسخة مراجعة مستقلة من main مثبتة على `45285939a7e8fea01425c1c6b01b02789186d02a` وشجرتها `da4ace2a98b7b1590318f57802cb0a1f64235abb`؛ بعد تحقق المسؤول من الهوية والمصدر، يشغل `sudo bash frontend/vps-install/safe-update/host-readiness.sh` بلا وسائط، من النسخة المستقلة لا مجلد التطبيق القائم. أرسل تقرير REPORT_VERSION حتى RESULT فقط. لا تبدأ bootstrap حتى مطابقة المضيف والنسخة المستقلة والمرشح المعتمد والموافقة الصريحة. لا يُنشر إصدار أحدث استنادًا إلى دليل مرشح أقدم.
