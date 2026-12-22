import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHotspotSpeed, hotspotRateReply, hotspotRateCommand, hotspotVoucherGroup } from '../../backend/src/lib/hotspot-speed.ts';
import { APK_ROLES, APK_ROLE_LABELS, isApkBuildStatus, apkBuildActionAllowed } from '../src/lib/apk-build-status.ts';
import { displayCompanyName, displayCompanyFooter, arabicDashboardDate, displayTenantName, HADRAMOUT_NAME } from '../src/lib/hadramout-display-brand.ts';
import { runInNewContext } from 'node:vm';
import { createHotspotLoginHtml, HOTSPOT_LOGIN_MODES, HOTSPOT_CREDENTIAL_SCRIPT } from '../src/lib/hotspot-login-template.ts';
import { finishPendingOntTask, pendingOntScope, parseOntTaskAction } from '../../backend/src/lib/ont-task-transition.ts';
import { validMonitorStats } from '../src/lib/monitor-summary.ts';
import { validCustomerCoordinates, parseCustomerCoordinates } from '../src/lib/customer-map-coordinates.ts';
import { createMonitorRequestGate } from '../src/lib/monitor-request-gate.ts';
import { canReadTechnicianTicket, readTechnicianThread } from '../../backend/src/lib/technician-ticket-read.ts';
import { planTechnicianClaim, executeTechnicianClaim } from '../../backend/src/lib/technician-ticket-claim.ts';
import { sendWithRateLimit } from '../../backend/src/lib/utils/rateLimiter.ts';
import { parseVoucherWhatsAppInput, normalizeVoucherRecipient, parseManualWhatsAppInput, normalizeStoredBroadcastRecipient } from '../../backend/src/lib/voucher-whatsapp-input.ts';
import { printVouchersThermal } from '../src/lib/voucher-print.ts';
import { normalizeCompanyWhatsApp, normalizeVoucherWhatsAppRecipient, normalizeStoredCustomerWhatsApp, storedCustomerWhatsAppLink } from '../src/lib/customer-support-whatsapp.ts';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const brandingChecks = [
  [
    "frontend/src/app/layout.tsx",
    "displayCompanyName(company?.name)"
  ],
  [
    "frontend/src/app/admin/layout.tsx",
    "displayCompanyName(company?.name)"
  ],
  [
    "frontend/src/app/agent/layout.tsx",
    "company?.name || 'حضرموت رايدوس'"
  ],
  [
    "frontend/src/app/customer/layout.tsx",
    "company?.name || 'حضرموت رايدوس'"
  ],
  [
    "frontend/src/app/collector/layout.tsx",
    "company?.name || 'حضرموت رايدوس'"
  ],
  [
    "frontend/src/app/technician/layout.tsx",
    "company?.name || 'حضرموت رايدوس'"
  ],
  [
    "frontend/src/app/admin/login/page.tsx",
    "useState(HADRAMOUT_NAME)"
  ],
  [
    "frontend/src/app/customer/login/page.tsx",
    "useState('حضرموت رايدوس')"
  ],
  [
    "frontend/src/app/collector/login/page.tsx",
    "useState('حضرموت رايدوس')"
  ],
  [
    "frontend/src/app/technician/login/page.tsx",
    "useState('حضرموت رايدوس')"
  ],
  [
    "frontend/src/lib/manifest.ts",
    "const FALLBACK_NAME = 'حضرموت رايدوس'"
  ],
  [
    "frontend/src/app/manifest.json/route.ts",
    "short_name: 'حضرموت رايدوس'"
  ],
  [
    "backend/prisma/seeds/seed-company.ts",
    "poweredBy: 'حضرموت رايدوس'"
  ],
  [
    "backend/prisma/seeds/seed-company.ts",
    "name: 'حضرموت رايدوس - Local Dev'"
  ],
  [
    "package.json",
    "Hadramout RADIUS — ISP/RADIUS"
  ]
];

for (const [path, expected] of brandingChecks) {
  test(`Branding: ${path} — ${expected}`, () => {
    assert.ok(read(path).includes(expected), 'Expected display branding missing');
  });
}

test('Keep workspace identifiers and upstream copyright', () => {
  assert.equal(JSON.parse(read('package.json')).name, 'salfanet-radius');
  assert.equal(JSON.parse(read('frontend/package.json')).name, '@salfanet/frontend');
  assert.ok(read('LICENSE').includes('Copyright (c) 2026 s4lfanet'));
});

// Branding must not remove customer-specific names or alter PWA navigation.
for (const [path, expected] of [
  [
    "frontend/src/lib/manifest.ts",
    "const companyName = company?.name || FALLBACK_NAME;"
  ],
  [
    "frontend/src/lib/manifest.ts",
    "start_url: config.start_url"
  ],
  [
    "frontend/src/lib/manifest.ts",
    "scope: config.scope"
  ],
  [
    "frontend/src/app/manifest.json/route.ts",
    "start_url: '/customer'"
  ],
  [
    "frontend/src/app/manifest.json/route.ts",
    "scope: '/'"
  ],
  [
    "frontend/src/app/layout.tsx",
    "manifest: \"/manifest.json\""
  ]
]) {
  test(`Preserve existing behavior: ${path} — ${expected}`, () => {
    assert.ok(read(path).includes(expected));
  });
}


test('Root and collector share bundled licensed typography without Google font compilation', () => {
  const root = read('frontend/src/app/layout.tsx');
  const collector = read('frontend/src/app/collector/(portal)/layout.tsx');
  const css = read('frontend/src/app/globals.css');
  assert.ok(!root.includes('next/font/google'));
  assert.ok(!collector.includes('next/font/google'));
  assert.ok(collector.includes('className="font-sans"'));
  assert.ok(collector.includes('<CollectorPortalLayout>{children}</CollectorPortalLayout>'));
  assert.ok(root.includes('className="antialiased"'));
  assert.ok(css.includes('--font-sans: var(--font-jakarta)'));
  assert.ok(css.includes('src: url("./fonts/Cairo-Regular.ttf") format("truetype");'));
  assert.ok(css.includes('src: url("./fonts/IBMPlexMono-Regular.ttf") format("truetype");'));
  assert.ok(css.includes('--font-jakarta: "Cairo";'));
  assert.ok(css.includes('--font-geist-sans: "Cairo", Tahoma, Arial;'));
  assert.ok(css.includes('--font-geist-mono: "IBM Plex Mono", ui-monospace'));
  assert.ok(!/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(css));
  const bytes = path => readFileSync(new URL('../../' + path, import.meta.url));
  const bundled = bytes('frontend/src/app/fonts/Cairo-Regular.ttf');
  assert.ok(bundled.length > 10000);
  assert.deepEqual(bundled, bytes('mobile/admin_app/assets/fonts/Cairo-Regular.ttf'));
  assert.deepEqual(bytes('frontend/src/app/fonts/IBMPlexMono-Regular.ttf'), bytes('mobile/admin_app/assets/fonts/IBMPlexMono-Regular.ttf'));
  assert.deepEqual(bytes('frontend/src/app/fonts/Cairo-Regular.ttf'), bytes('frontend/public/fonts/Cairo-Regular.ttf'));
  assert.deepEqual(bytes('frontend/src/app/fonts/OFL-Cairo.txt'), bytes('mobile/admin_app/assets/fonts/OFL-Cairo.txt'));
  assert.deepEqual(bytes('frontend/src/app/fonts/OFL.txt'), bytes('mobile/admin_app/assets/fonts/OFL.txt'));
  assert.match(read('frontend/src/app/fonts/OFL.txt'), /SIL OPEN FONT LICENSE/);
});

 
// P01b1: test the real updater's early refusal without networking or production files.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const updater = fileURLToPath(new URL('../vps-install/updater.sh', import.meta.url));
const isolatedEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };

const originGuard = fileURLToPath(new URL('../vps-install/safe-update/check-origin.sh', import.meta.url));

test('Updater uses independent release source and main; shell syntax is valid', () => {
  const terminal = read('frontend/vps-install/updater.sh');
  const worker = read('frontend/vps-install/safe-update/worker.sh');
  const bootstrap = read('frontend/vps-install/safe-update/bootstrap.sh');
  const guard = read('frontend/vps-install/safe-update/check-origin.sh');
  assert.ok(terminal.includes('/usr/local/sbin/hadramout-update-request'));
  assert.ok(worker.includes('as_app bash "$LIB/check-origin.sh" "$APP"'));
  assert.ok(worker.indexOf('as_app bash "$LIB/check-origin.sh" "$APP"') < worker.indexOf('step verify'));
  assert.ok(worker.includes('--single-branch --branch main https://github.com/salehbinamrat/Hadramout-RadiusPlus.git'));
  assert.ok(worker.includes('merge-base --is-ancestor "$TARGET" refs/remotes/origin/main'));
  const installLoop = bootstrap.match(/^for f in ([^;\n]+); do\n\s*install -m 755 "\$ROOT\/frontend\/vps-install\/safe-update\/\$f" "\$LIB\/\$f"\n\s*done$/m);
  assert.ok(installLoop, 'supervisor helpers must actually be installed by the privileged bootstrap');
  const installed = installLoop[1].trim().split(/\s+/);
  for (const file of ['worker.sh','db-backup-verify.sh','swap-dirs.sh','verify-approval.mjs','copy-install-config.sh','check-install-tree.sh','verify-recovery.sh','check-origin.sh','http-health.sh']) {
    assert.ok(installed.includes(file), 'missing installed helper: ' + file);
  }
  assert.equal(new Set(installed).size, installed.length);
  assert.ok(worker.includes('source "$LIB/http-health.sh"'));
  assert.ok(guard.includes('https://github.com/salehbinamrat/Hadramout-RadiusPlus.git'));
  for (const src of [terminal, worker, bootstrap, guard]) {
    assert.ok(!src.includes('origin/master'));
    assert.ok(!src.includes('--accept-data-loss'));
  }
  execFileSync('bash', ['-n', updater]);
  execFileSync('bash', ['-n', originGuard]);
});

for (const [name, urls, expected] of [
  ['upstream', ['https://github.com/s4lfanet/salfanet-radius.git'], 1],
  ['lookalike', ['https://github.com/salehbinamrat/Hadramout-RadiusPlus-other.git'], 1],
  ['multiple origins', ['https://github.com/salehbinamrat/Hadramout-RadiusPlus.git', 'https://github.com/s4lfanet/salfanet-radius.git'], 1],
  ['missing origin', [], 1],
  ['approved HTTPS', ['https://github.com/salehbinamrat/Hadramout-RadiusPlus.git'], 0],
  ['approved SSH', ['git@github.com:salehbinamrat/Hadramout-RadiusPlus.git'], 0]
]) {
  test('Supervisor origin guard: ' + name, () => {
    const dir = mkdtempSync(join(tmpdir(), 'hadramout-updater-'));
    try {
      const git = (...args) => execFileSync('git', ['-C', dir, ...args], { env: isolatedEnv, stdio: 'pipe' });
      git('init', '-q');
      if (urls.length) git('remote', 'add', 'origin', urls[0]);
      for (const url of urls.slice(1)) git('remote', 'set-url', '--add', 'origin', url);
      const result = spawnSync('bash', [originGuard, dir], { env: isolatedEnv, encoding: 'utf8', timeout: 5000 });
      assert.ifError(result.error);
      assert.equal(result.status, expected);
      if (expected) assert.match(result.stderr, /Hadramout update refused: Git origin/);
      else assert.equal(result.stderr, '');
      assert.equal(result.stdout, '');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('Legacy terminal options cannot bypass the approved request or backup', () => {
  for (const args of [[], ['--branch','master','--skip-backup'], ['--app-dir','/tmp/test'], ['--commit','abc','--sha256','d'.repeat(64)], ['--commit','a'.repeat(40),'--sha256','bad'], ['--commit','a'.repeat(40),'--sha256','d'.repeat(64),'--skip-backup']]) {
    const result = spawnSync('bash', [updater, ...args], { env: isolatedEnv, encoding: 'utf8', timeout: 5000 });
    assert.ifError(result.error);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /SHA/);
    assert.equal(result.stdout, '');
  }
});


test('Arabic dictionary covers every original key and preserves placeholders', () => {
  const id = JSON.parse(read('frontend/src/locales/id.json'));
  const ar = JSON.parse(read('frontend/src/locales/ar.json'));
  const placeholders = (s) => [...s.matchAll(/\{\{[^{}]+\}\}|\{[^{}]+\}/g)].map(m => m[0]).sort();
  function checkSection(source, translated, prefix) {
    assert.deepEqual(Object.keys(translated).sort(), Object.keys(source).sort(), prefix);
    for (const key of Object.keys(source)) {
      const path = prefix + '.' + key;
      if (typeof source[key] === 'string') {
        assert.equal(typeof translated[key], 'string', path);
        assert.ok(translated[key].trim(), path);
        assert.deepEqual(placeholders(translated[key]), placeholders(source[key]), path);
      } else {
        checkSection(source[key], translated[key], path);
      }
    }
  }
  checkSection(id, ar, 'locale');
  assert.match(read('frontend/src/hooks/useTranslation.ts'), /getNestedValue\(arTranslations, key\)/);
});


test('Web sign-in screens display Arabic authentication copy', () => {
  for (const { path, expected } of [
  {
    "path": "frontend/src/app/admin/login/page.tsx",
    "expected": [
      "حل متكامل لإدارة فوترة مزودي الإنترنت. أدر آلاف مشتركي MikroTik تلقائيًا وبأمان وكفاءة من لوحة واحدة.",
      "حل متكامل لإدارة فوترة مزودي الإنترنت وإدارة مشتركي MikroTik تلقائيًا.",
      "فوترة آلية — عزل تلقائي وإشعارات واتساب"
    ]
  },
  {
    "path": "frontend/src/app/collector/login/page.tsx",
    "expected": [
      "بوابة المحصلين لتحصيل مستحقات المشتركين في مناطق العمل وتسجيل المدفوعات النقدية والتحويلات وتلخيص الإيداعات اليومية.",
      "تحصيل مستحقات المشتركين ميدانيًا وتسجيل المدفوعات وتلخيص الإيداعات اليومية.",
      "تسجيل السداد ومواعيد الدفع وإرسال إثبات السداد عبر واتساب"
    ]
  },
  {
    "path": "frontend/src/app/customer/login/page.tsx",
    "expected": [
      "راجع فواتيرك وادفع إلكترونيًا وتابع حالة اشتراك الإنترنت في أي وقت.",
      "تعذر إرسال رمز التحقق. قد تكون خدمة واتساب غير متاحة حاليًا.",
      "الفواتير الرقمية — تنزيل الفواتير الشهرية وطباعتها بسهولة"
    ]
  },
  {
    "path": "frontend/src/app/technician/login/page.tsx",
    "expected": [
      "بوابة الفنيين الميدانيين لاستلام تذاكر العمل وتوثيق التركيب وتسجيل المشتركين من الموقع.",
      "بوابة الفنيين الميدانيين لاستلام التذاكر والتوثيق والتسجيل من الموقع.",
      "صور التوثيق — رفع صور التركيب والهوية من كاميرا الهاتف"
    ]
  },
  {
    "path": "frontend/src/app/admin/auth/two-factor/page.tsx",
    "expected": [
      "افتح تطبيق المصادقة (Google Authenticator أو Authy أو غيرهما) وأدخل رمز الحساب المكون من 6 أرقام.",
      "أدخل الرمز المكون من 6 أرقام من تطبيق المصادقة.",
      "رمز المصادقة غير صحيح. حاول مجددًا."
    ]
  },
  {
    "path": "frontend/src/app/agent/page.tsx",
    "expected": [
      "بوابة الموزعين الرسمية لإدارة مبيعات الكروت ومتابعة العمولات وتسجيل المشتركين الجدد في منطقتك.",
      "أدر مبيعات الكروت وتابع العمولات وسجل المشتركين في منطقتك.",
      "متابعة المشتركين — متابعة المسجلين عبر حسابك"
    ]
  }
]) {
    const source = read(path);
    for (const message of expected) assert.ok(source.includes(message), path + ': ' + message);
  }
});


test('Shared portal navigation and search expose Arabic display labels', () => {
  for (const { path, expected } of [
  {
    "path": "frontend/src/app/admin/AdminClientLayout.tsx",
    "expected": [
      "displayCompanyName(company.name)",
      "displayCompanyName(company.name).charAt(0)",
      "aria-label=\"إغلاق البحث\""
    ]
  },
  {
    "path": "frontend/src/app/collector/CollectorPortalLayout.tsx",
    "expected": [
      "aria-label=\"قائمة بوابة المحصلين\"",
      "title: 'المشتركون المعزولون'",
      "title: 'إثباتات التحويل'"
    ]
  },
  {
    "path": "frontend/src/app/customer/CustomerClientLayout.tsx",
    "expected": [
      "aria-label=\"إغلاق الإشعارات\"",
      "aria-label=\"حذف الإشعار\"",
      "aria-label=\"التنقل السريع\""
    ]
  },
  {
    "path": "frontend/src/app/technician/TechnicianPortalLayout.tsx",
    "expected": [
      "aria-label=\"التنقل الرئيسي\"",
      "aria-label=\"الإشعارات\"",
      "aria-label=\"إغلاق القائمة\""
    ]
  },
  {
    "path": "frontend/src/components/ao/GlobalSearch.tsx",
    "expected": [
      "بحث عن مشترك أو فاتورة أو قائمة…",
      "بحث عن مشترك أو فاتورة أو قائمة",
      "اكتب حرفين على الأقل…"
    ]
  },
  {
    "path": "frontend/src/lib/mobile-portal.ts",
    "expected": ["label: 'الإدارة وموظفو المكتب'", "label: 'الفنيون'", "label: 'المحصلون'", "label: 'موزعو الكروت'", "label: 'المشتركون'"]
  },
  {
    "path": "frontend/src/components/admin/LoginLinks.tsx",
    "expected": [
      "ربط التطبيق",
      "نسخ رابط تسجيل دخول ${label}",
      "فتح صفحة تسجيل دخول ${label}"
    ]
  }
]) {
    const source = read(path);
    for (const label of expected) assert.ok(source.includes(label), path + ': ' + label);
  }
});


test('Arabic notification controls, push explanations and install copy', () => {
  for (const { path, expected } of [
  {
    "path": "frontend/src/components/NotificationDropdown.tsx",
    "expected": [
      "\n                الإشعارات\n",
      "عرض جميع الإشعارات",
      "{unreadCount} غير مقروءة"
    ]
  },
  {
    "path": "frontend/src/components/agent/NotificationDropdown.tsx",
    "expected": [
      "ستظهر الإشعارات هنا",
      "لا توجد إشعارات بعد",
      "تحديد الكل كمقروء"
    ]
  },
  {
    "path": "frontend/src/components/collector/CollectorNotificationBell.tsx",
    "expected": [
      "تظهر هنا تأكيدات الإيداعات ونتائج مراجعة إثباتات التحويل والتذاكر المخصصة لك.",
      "`الإشعارات، ${unread} غير مقروءة`",
      "aria-label=\"إغلاق الإشعارات\""
    ]
  },
  {
    "path": "frontend/src/components/push/SidebarPushToggle.tsx",
    "expected": [
      "على iPhone أو iPad، أضف البوابة إلى الشاشة الرئيسية أولاً (مشاركة، ثم إضافة إلى الشاشة الرئيسية)، ثم افتحها من أيقونتها.",
      "تعمل الإشعارات الفورية عبر HTTPS فقط. افتح البوابة باستخدام عنوان HTTPS.",
      "لا يدعم هذا المتصفح الإشعارات الفورية. جرّب أحدث إصدار من Chrome أو Edge."
    ]
  },
  {
    "path": "frontend/src/components/collector/CollectorPush.tsx",
    "expected": [
      "على iPhone أو iPad، أضف البوابة إلى الشاشة الرئيسية أولاً (مشاركة، ثم إضافة إلى الشاشة الرئيسية)، ثم افتحها من أيقونتها.",
      "تصلك تأكيدات الإيداعات ورفض إثباتات التحويل والتذاكر الجديدة فورًا حتى عندما تكون البوابة مغلقة.",
      "تعمل الإشعارات الفورية عبر HTTPS فقط. افتح البوابة باستخدام عنوان HTTPS."
    ]
  },
  {
    "path": "frontend/src/components/pwa-install-prompt.tsx",
    "expected": [
      "إضافة التطبيق إلى الشاشة الرئيسية لهاتفك",
      "aria-label=\"إغلاق\"",
      "\n        تثبيت\n"
    ]
  },
  {
    "path": "frontend/src/hooks/usePushNotification.ts",
    "expected": [
      "`لم يتم العثور على ${config.sessionLabel}. يرجى تسجيل الدخول مجددًا.`",
      "تعذر تهيئة خدمة الإشعارات الفورية.",
      "لا يدعم هذا المتصفح الإشعارات الفورية."
    ]
  }
]) {
    const source = read(path);
    for (const label of expected) assert.ok(source.includes(label), path + ': ' + label);
  }
});


test('Arabic shared dialogs, pagination and error states retain display copy', () => {
  for (const { path, expected } of [
  {
    "path": "frontend/src/components/admin/ServerUpdatePanel.tsx",
    "expected": [
      "salehbinamrat/Hadramout-RadiusPlus · main",
      "تظهر الترقية بعد اعتماد إصدار موقّع متوافق مع نسختك.",
      "متطلبات التحديث من اللوحة",
      "مفتاح التحقق العام للناشر",
      "يمكنك إغلاق الصفحة والعودة إليها لمتابعة الحالة.",
      "سيجري فحص الحزمة والنسخ والاستعادة قبل التبديل؛ قد تتوقف الخدمات مؤقتًا.",
      "لم يؤكد الخادم قبول الطلب. تحقق من الحالة وأعد الفحص قبل المحاولة."
    ]
  },
  {
    "path": "frontend/src/components/cyberpunk/SimpleModal.tsx",
    "expected": [
      "aria-label=\"إغلاق\""
    ]
  },
  {
    "path": "frontend/src/components/ui/dialog.tsx",
    "expected": [
      ">إغلاق</span>"
    ]
  },
  {
    "path": "frontend/src/components/cyberpunk/CyberToast.tsx",
    "expected": [
      "confirmText = 'تأكيد'",
      "cancelText = 'إلغاء'",
      "aria-label=\"إغلاق\""
    ]
  },
  {
    "path": "frontend/src/lib/sweetalert.ts",
    "expected": [
      "title = 'تأكيد'",
      "cancelText = 'إلغاء'",
      "confirmText = 'نعم'"
    ]
  },
  {
    "path": "frontend/src/components/Pagination.tsx",
    "expected": [
      "title=\"الأولى\"",
      "title=\"السابقة\"",
      "title=\"التالية\""
    ]
  },
  {
    "path": "frontend/src/components/kepegawaian/LoadError.tsx",
    "expected": [
      "'تعذر تحميل البيانات.'",
      ">إعادة المحاولة</button>"
    ]
  },
  {
    "path": "frontend/src/components/kepegawaian/ui.tsx",
    "expected": [
      "aria-label=\"جارٍ التحميل\"",
      "aria-label=\"إغلاق\""
    ]
  },
  {
    "path": "frontend/src/components/collector/ui.tsx",
    "expected": [
      "label = 'جارٍ تحميل البيانات...'",
      "تعذر تحميل البيانات</p>",
      "label: 'متوقف'"
    ]
  }
]) {
    const source = read(path);
    for (const label of expected) assert.ok(source.includes(label), path + ': ' + label);
  }
  const popup = read('frontend/src/components/admin/UpdateAvailableDialog.tsx');
  const system = read('frontend/src/app/admin/system/page.tsx');
  const panel = read('frontend/src/components/admin/ServerUpdatePanel.tsx');
  assert.ok(popup.includes('<ServerUpdatePanel'));
  assert.ok(system.includes('<ServerUpdatePanel'));
  assert.ok(panel.includes('targetCommit:confirmed.commit,archiveSha256:confirmed.archiveSha256'));
  // UP20 separates historical completion from the verified installed revision.
  assert.ok(panel.includes("status.phase==='done'?(completionConflict?'سجل تحديث سابق':'اكتمل التحديث وفحص الصحة')"));
  assert.ok(panel.includes("status.phase==='done'&&!completionConflict"));
  const browser = read('frontend/scripts/update-panel-browser.mjs');
  assert.ok(browser.includes("await visible('سجل تحديث سابق')"));
  assert.ok(browser.includes("await visible('اكتمل التحديث وفحص الصحة')"));
  assert.ok(!panel.includes('logTail'));
  assert.ok(!panel.includes('Prisma db push'));
});


test('Arabic recovery pages and first-time setup guide retain translated copy', () => {
  for (const { path, expected } of [
  {
    "path": "frontend/src/app/admin/error.tsx",
    "expected": [
      "حدث خطأ غير متوقع في صفحة الإدارة.",
      "معرف الخطأ: {error.digest}",
      "حدث خطأ"
    ]
  },
  {
    "path": "frontend/src/app/agent/error.tsx",
    "expected": [
      "حدث خطأ غير متوقع في صفحة الموزع.",
      "معرف الخطأ: {error.digest}",
      "حدث خطأ"
    ]
  },
  {
    "path": "frontend/src/app/customer/error.tsx",
    "expected": [
      "حدث خطأ في بوابة المشتركين.",
      "معرف الخطأ: {error.digest}",
      "حدث خطأ"
    ]
  },
  {
    "path": "frontend/src/app/technician/error.tsx",
    "expected": [
      "حدث خطأ في بوابة الفنيين.",
      "معرف الخطأ: {error.digest}",
      "حدث خطأ"
    ]
  },
  {
    "path": "frontend/src/app/error.tsx",
    "expected": [
      "حدث خطأ غير متوقع في التطبيق.",
      "معرف الخطأ: {error.digest}",
      "\n          الرئيسية\n"
    ]
  },
  {
    "path": "frontend/src/app/global-error.tsx",
    "expected": [
      "حدث خطأ غير متوقع في الصفحة.",
      "حدث خطأ",
      "إعادة المحاولة"
    ]
  },
  {
    "path": "frontend/src/app/not-found.tsx",
    "expected": [
      "الصفحة التي تبحث عنها غير موجودة أو نُقلت إلى مكان آخر.",
      "الصفحة غير موجودة",
      "العودة إلى الرئيسية"
    ]
  },
  {
    "path": "frontend/src/app/admin/loading.tsx",
    "expected": [
      "جارٍ التحميل..."
    ]
  },
  {
    "path": "frontend/src/app/agent/loading.tsx",
    "expected": [
      "جارٍ التحميل..."
    ]
  },
  {
    "path": "frontend/src/app/customer/loading.tsx",
    "expected": [
      "جارٍ التحميل..."
    ]
  },
  {
    "path": "frontend/src/app/loading.tsx",
    "expected": [
      "جارٍ التحميل..."
    ]
  },
  {
    "path": "frontend/src/app/technician/loading.tsx",
    "expected": [
      "جارٍ التحميل..."
    ]
  },
  {
    "path": "frontend/src/components/admin/PageGuide.tsx",
    "expected": [
      "لا يوجد دليل خاص بهذه الصفحة حتى الآن. تجد ترتيب خطوات الإعداد وأدلة الصفحات الأخرى في مركز الأدلة.",
      "aria-label=\"دليل هذه الصفحة\"",
      "خطوات الإعداد وجميع الأدلة"
    ]
  },
  {
    "path": "frontend/src/app/admin/panduan/page.tsx",
    "expected": [
      "خطوات إعداد حضرموت راديوس من البداية، وحلول المشكلات الشائعة، ومعاني المصطلحات، وطريقة استخدام كل صفحة. يمكنك فتح دليل الصفحة الحالية من زر الدليل في الشريط العلوي أيضًا.",
      "نفّذ الخطوات بالترتيب. تعتمد كل خطوة على سابقتها؛ فمثلًا لا يستطيع المشترك تسجيل الدخول إلا بعد توصيل الراوتر وFreeRADIUS.",
      "تحقق بالترتيب من الأعلى. اضغط على المشكلة لعرض خطوات معالجتها."
    ]
  },
  {
    "path": "frontend/src/lib/guides/admin-guides.ts",
    "expected": [
      "تسجيل الدخول الأول وتغيير كلمة المرور",
      "التحقق من الجدولة التلقائية",
      "يجب أن تكون الخدمة قيد التشغيل. بعد إضافة مشترك، اختبر تسجيل الدخول باسم مستخدم واحد في RadTest. إذا رُفض الراوتر، راجع السجلات المباشرة؛ تشير رسالة \"unknown client\" إلى عدم مطابقة عنوان IP للراوتر المسجل."
    ]
  }
]) {
    const source = read(path);
    for (const label of expected) assert.ok(source.includes(label), path + ': ' + label);
  }
  const source = read('frontend/src/lib/guides/admin-guides.ts');
  const setup = source.slice(source.indexOf('export const SETUP_STEPS:'), source.indexOf('\nconst S = {'));
  assert.equal((setup.match(/title:/g) || []).length, 14);
  assert.equal((setup.match(/detail:/g) || []).length, 14);
  assert.deepEqual(Array.from(setup.matchAll(/href: '([^']+)'/g), m => m[1]), ["/admin/management","/admin/system","/admin/settings/cron","/admin/settings/company","/admin/network/vpn-server","/admin/network/vpn-client","/admin/network/routers","/admin/freeradius/status","/admin/freeradius/radtest","/admin/pppoe/areas","/admin/pppoe/profiles","/admin/pppoe/users","/admin/settings/isolation","/admin/settings/isolation/mikrotik","/admin/payment-gateway","/admin/payment/bank-accounts","/admin/settings/whatsapp","/admin/settings/email","/admin/hotspot/profile","/admin/hotspot/voucher","/admin/hotspot/agent","/admin/management","/admin/technicians","/admin/collectors","/admin/settings/telegram","/admin/settings/database","/admin/freeradius/backup","/admin/settings/security","/admin/settings/cron"]);
});


test('Guide reference sections use Arabic and retain troubleshooting routes', () => {
  const source = read('frontend/src/lib/guides/admin-guides.ts');
  const glossary = source.slice(source.indexOf('export const GLOSSARY:'), source.indexOf('export interface AppGuide'));
  const apps = source.slice(source.indexOf('export const APPS:'), source.indexOf('export const APPS_NOTE'));
  const troubleshooting = source.slice(source.indexOf('export const TROUBLESHOOTING:'));
  assert.equal((glossary.match(/term:/g) || []).length, 17);
  assert.equal((apps.match(/forWho:/g) || []).length, 4);
  assert.equal((troubleshooting.match(/problem:/g) || []).length, 6);
  assert.deepEqual(Array.from(troubleshooting.matchAll(/href: '([^']+)'/g), m => m[1]), ["/admin/freeradius/status","/admin/settings/company","/admin/settings/cron","/admin/settings/cron","/admin/settings/isolation","/admin/olt/monitoring"]);
  for (const block of [glossary, apps, troubleshooting]) assert.ok(/[\u0600-\u06ff]/.test(block));
  assert.ok(troubleshooting.includes('unknown client'));
  assert.ok(troubleshooting.includes('salfanet-cron'));
});


test('Arabic dashboard and PPPoE page guides retain their structure and links', () => {
  const source = read('frontend/src/lib/guides/admin-guides.ts');
  for (const guide of [
  {
    "path": "/admin",
    "title": "لوحة التحكم",
    "steps": 5,
    "notes": 3,
    "labels": 0
  },
  {
    "path": "/admin/pppoe/users",
    "title": "مشتركو PPPoE",
    "steps": 14,
    "notes": 5,
    "labels": 5
  },
  {
    "path": "/admin/pppoe/profiles",
    "title": "باقات PPPoE",
    "steps": 4,
    "notes": 1,
    "labels": 2
  },
  {
    "path": "/admin/pppoe/areas",
    "title": "المناطق",
    "steps": 3,
    "notes": 1,
    "labels": 1
  },
  {
    "path": "/admin/pppoe/installers",
    "title": "مسؤولو التركيب",
    "steps": 6,
    "notes": 3,
    "labels": 4
  },
  {
    "path": "/admin/pppoe/addons",
    "title": "الخدمات الإضافية",
    "steps": 3,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/pppoe/approvals",
    "title": "الموافقة على تسجيلات الفنيين",
    "steps": 2,
    "notes": 0,
    "labels": 1
  }
]) {
    const start = source.indexOf("    path: '" + guide.path + "',", source.indexOf('export const GUIDES:'));
    assert.ok(start >= 0, guide.path);
    const block = source.slice(start, source.indexOf('\n  },', start));
    assert.ok(block.includes("title: '" + guide.title + "'"), guide.path);
    for (const key of ['steps', 'notes']) {
      const match = block.match(new RegExp(key + ':\\s*\\[([\\s\\S]*?)\\]'));
      const values = match ? Array.from(match[1].matchAll(/'([^']*)'/g), m => m[1]) : [];
      assert.equal(values.length, guide[key], guide.path + ' ' + key);
      for (const value of values) assert.ok(/[\u0600-\u06ff]/.test(value), guide.path + ' ' + key);
    }
    assert.equal((block.match(/label: /g) || []).length, guide.labels, guide.path);
  }
  assert.deepEqual(Array.from(source.matchAll(/(?:href|path): '([^']+)'/g), m => m[0]), ["href: '/admin/management'","href: '/admin/system'","href: '/admin/settings/cron'","href: '/admin/settings/company'","href: '/admin/network/vpn-server'","href: '/admin/network/vpn-client'","href: '/admin/network/routers'","href: '/admin/freeradius/status'","href: '/admin/freeradius/radtest'","href: '/admin/pppoe/areas'","href: '/admin/pppoe/profiles'","href: '/admin/pppoe/users'","href: '/admin/settings/isolation'","href: '/admin/settings/isolation/mikrotik'","href: '/admin/payment-gateway'","href: '/admin/payment/bank-accounts'","href: '/admin/settings/whatsapp'","href: '/admin/settings/email'","href: '/admin/hotspot/profile'","href: '/admin/hotspot/voucher'","href: '/admin/hotspot/agent'","href: '/admin/management'","href: '/admin/technicians'","href: '/admin/collectors'","href: '/admin/settings/telegram'","href: '/admin/settings/database'","href: '/admin/freeradius/backup'","href: '/admin/settings/security'","href: '/admin/settings/cron'","path: '/admin'","path: '/admin/pppoe/users'","href: '/admin/pppoe/installers'","href: '/admin/pppoe/stopped'","href: '/admin/pppoe/profiles'","href: '/admin/sessions/pppoe'","href: '/admin/invoices'","path: '/admin/pppoe/profiles'","href: '/admin/pppoe/users'","href: '/admin/ippool'","path: '/admin/pppoe/areas'","href: '/admin/collectors'","path: '/admin/pppoe/installers'","href: '/admin/pppoe/users'","href: '/admin/invoices'","href: '/admin/keuangan'","href: '/admin/laporan'","path: '/admin/pppoe/addons'","path: '/admin/pppoe/approvals'","href: '/admin/technicians'","path: '/admin/pppoe/registrations'","path: '/admin/suspend-requests'","href: '/admin/pppoe/stopped'","path: '/admin/pppoe/stopped'","href: '/admin/settings/cron'","href: '/admin/suspend-requests'","href: '/admin/logs/activity'","path: '/admin/hotspot/voucher'","href: '/admin/hotspot/profile'","href: '/admin/hotspot/template'","path: '/admin/hotspot/profile'","path: '/admin/hotspot/template'","path: '/admin/hotspot/evoucher'","href: '/admin/payment-gateway'","path: '/admin/hotspot/agent'","href: '/admin/hotspot/agent/deposits'","href: '/admin/hotspot/agent-report'","path: '/admin/hotspot/agent-report'","path: '/admin/topup-requests'","path: '/admin/isolated-users'","href: '/admin/settings/isolation'","path: '/admin/ont-removal-tasks'","path: '/admin/settings/isolation'","href: '/admin/settings/isolation/mikrotik'","href: '/admin/settings/isolation/templates'","path: '/admin/settings/isolation/mikrotik'","path: '/admin/referrals'","href: '/admin/settings/referral'","path: '/admin/settings/referral'","path: '/admin/invoices'","href: '/admin/settings/whatsapp?tab=notifications'","href: '/admin/settings/company'","path: '/admin/payment-gateway'","path: '/admin/manual-payments'","href: '/admin/payment/bank-accounts'","path: '/admin/payment/bank-accounts'","path: '/admin/keuangan'","href: '/admin/keuangan/pengeluaran'","href: '/admin/pppoe/installers'","path: '/admin/keuangan/pengeluaran'","path: '/admin/keuangan/kewajiban'","href: '/admin/laporan'","href: '/admin/keuangan'","path: '/admin/hotspot/agent/deposits'","href: '/admin/topup-requests'","path: '/admin/hotspot/rekap-voucher'","path: '/admin/collector-settlements'","href: '/admin/payment-proofs'","href: '/admin/invoices'","path: '/admin/payment-proofs'","path: '/admin/laporan'","path: '/admin/sessions/pppoe'","href: '/admin/freeradius/radtest'","path: '/admin/sessions/hotspot'","path: '/admin/network/routers'","href: '/admin/network/vpn-client'","href: '/admin/freeradius/logs'","path: '/admin/network/vpn-server'","href: '/admin/network/vpn-client'","path: '/admin/network/vpn-client'","path: '/admin/network/olts'","href: '/admin/olt/monitoring'","path: '/admin/olt/monitoring'","path: '/admin/olt/alerts'","href: '/admin/olt/monitoring'","path: '/admin/genieacs/devices'","href: '/admin/genieacs/settings'","href: '/admin/genieacs/guide'","path: '/admin/genieacs/tasks'","href: '/admin/genieacs/guide'","path: '/admin/genieacs/virtual-parameters'","href: '/admin/genieacs/guide'","path: '/admin/genieacs/parameter-config'","href: '/admin/genieacs/guide'","path: '/admin/genieacs/presets'","href: '/admin/genieacs/guide'","path: '/admin/genieacs/vp-scripts'","href: '/admin/genieacs/guide'","path: '/admin/genieacs/provisions'","href: '/admin/genieacs/guide'","path: '/admin/genieacs/faults'","href: '/admin/genieacs/guide'","path: '/admin/genieacs/config'","href: '/admin/genieacs/guide'","path: '/admin/genieacs/auto-provision'","href: '/admin/genieacs/guide'","path: '/admin/genieacs/settings'","href: '/admin/genieacs/guide'","path: '/admin/genieacs/guide'","href: '/admin/genieacs/devices'","path: '/admin/freeradius/status'","href: '/admin/freeradius/radtest'","href: '/admin/freeradius/logs'","path: '/admin/freeradius/config'","href: '/admin/freeradius/backup'","path: '/admin/freeradius/radtest'","href: '/admin/freeradius/logs'","href: '/admin/freeradius/auth-log'","href: '/admin/network/routers'","path: '/admin/freeradius/radcheck'","path: '/admin/freeradius/logs'","href: '/admin/network/routers'","path: '/admin/freeradius/auth-log'","path: '/admin/freeradius/backup'","path: '/admin/ippool'","path: '/admin/network/unified-map'","path: '/admin/network/infrastruktur'","path: '/admin/network/diagrams'","path: '/admin/network/trace'","path: '/admin/network/odcs'","path: '/admin/network/odps'","href: '/admin/network/customers'","path: '/admin/network/customers'","path: '/admin/network/fiber-cables'","path: '/admin/network/fiber-cores'","path: '/admin/network/splice-points'","path: '/admin/network/fiber-joint-closures'","path: '/admin/tickets'","href: '/admin/tickets/categories'","href: '/admin/technicians'","path: '/admin/tickets/categories'","path: '/admin/logs/activity'","path: '/admin/management'","href: '/admin/technicians'","href: '/admin/collectors'","path: '/admin/technicians'","path: '/admin/kepegawaian/karyawan'","href: '/admin/kepegawaian/shift'","path: '/admin/kepegawaian/shift'","href: '/admin/kepegawaian/karyawan'","path: '/admin/kepegawaian/absensi'","href: '/admin/kepegawaian/shift'","href: '/admin/kepegawaian/karyawan'","path: '/admin/kepegawaian/pelacakan'","href: '/admin/kepegawaian/absensi'","href: '/admin/kepegawaian/karyawan'","path: '/admin/kepegawaian/gaji'","href: '/admin/kepegawaian/absensi'","href: '/admin/kepegawaian/karyawan'","path: '/admin/kepegawaian/kasbon'","href: '/admin/kepegawaian/gaji'","path: '/admin/kepegawaian/laporan'","href: '/admin/kepegawaian/absensi'","href: '/admin/kepegawaian/gaji'","path: '/admin/collectors'","href: '/admin/collector-settlements'","path: '/admin/settings/company'","path: '/admin/settings/footer'","path: '/admin/settings/promo-banner'","path: '/admin/settings/database'","href: '/admin/settings/telegram'","path: '/admin/settings/security'","path: '/admin/settings/cron'","path: '/admin/system'","path: '/admin/settings/cloudflare-tunnel'","path: '/admin/download-apk'","path: '/admin/notifications/push'","path: '/admin/notifications'","path: '/admin/settings/whatsapp'","path: '/admin/settings/email'","path: '/admin/settings/telegram'","path: '/admin/settings/telegram-bot'","path: '/admin/settings/isolation/templates'","href: '/admin/freeradius/status'","href: '/admin/settings/company'","href: '/admin/settings/cron'","href: '/admin/settings/cron'","href: '/admin/settings/isolation'","href: '/admin/olt/monitoring'"]);
});


test('Arabic registration, hotspot, agent and isolation guides preserve structure', () => {
  const source = read('frontend/src/lib/guides/admin-guides.ts');
  for (const guide of [
  {
    "path": "/admin/pppoe/registrations",
    "title": "التسجيل الإلكتروني",
    "steps": 6,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/suspend-requests",
    "title": "طلبات تعليق الاشتراك",
    "steps": 3,
    "notes": 2,
    "labels": 1
  },
  {
    "path": "/admin/pppoe/stopped",
    "title": "المشتركون المتوقفون",
    "steps": 4,
    "notes": 3,
    "labels": 3
  },
  {
    "path": "/admin/hotspot/voucher",
    "title": "كروت Hotspot",
    "steps": 5,
    "notes": 1,
    "labels": 2
  },
  {
    "path": "/admin/hotspot/profile",
    "title": "باقات Hotspot",
    "steps": 3,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/hotspot/template",
    "title": "قوالب الكروت",
    "steps": 3,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/hotspot/evoucher",
    "title": "طلبات الكروت الإلكترونية",
    "steps": 3,
    "notes": 0,
    "labels": 1
  },
  {
    "path": "/admin/hotspot/agent",
    "title": "قائمة الموزعين",
    "steps": 4,
    "notes": 0,
    "labels": 2
  },
  {
    "path": "/admin/hotspot/agent-report",
    "title": "تقارير الموزعين",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/topup-requests",
    "title": "طلبات شحن رصيد الموزعين",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/isolated-users",
    "title": "المشتركون المعزولون",
    "steps": 3,
    "notes": 0,
    "labels": 1
  },
  {
    "path": "/admin/ont-removal-tasks",
    "title": "مهام إزالة ONT",
    "steps": 2,
    "notes": 2,
    "labels": 0
  },
  {
    "path": "/admin/settings/isolation",
    "title": "إعدادات العزل",
    "steps": 4,
    "notes": 1,
    "labels": 2
  },
  {
    "path": "/admin/settings/isolation/mikrotik",
    "title": "إعداد العزل في MikroTik",
    "steps": 3,
    "notes": 1,
    "labels": 0
  },
  {
    "path": "/admin/referrals",
    "title": "قائمة الإحالات",
    "steps": 2,
    "notes": 0,
    "labels": 1
  },
  {
    "path": "/admin/settings/referral",
    "title": "إعدادات الإحالات",
    "steps": 3,
    "notes": 0,
    "labels": 0
  }
]) {
    const start = source.indexOf("    path: '" + guide.path + "',", source.indexOf('export const GUIDES:'));
    assert.ok(start >= 0, guide.path);
    const block = source.slice(start, source.indexOf('\n  },', start));
    assert.ok(block.includes("title: '" + guide.title + "'"), guide.path);
    for (const key of ['steps', 'notes']) {
      const match = block.match(new RegExp(key + ':\\s*\\[([\\s\\S]*?)\\]'));
      const values = match ? Array.from(match[1].matchAll(/'([^']*)'/g), m => m[1]) : [];
      assert.equal(values.length, guide[key], guide.path + ' ' + key);
      for (const value of values) assert.ok(/[\u0600-\u06ff]/.test(value), guide.path + ' ' + key);
    }
    assert.equal((block.match(/label: /g) || []).length, guide.labels, guide.path);
  }
  assert.ok(source.includes('25,000'));
  assert.ok(source.includes('id.my.salfa.agent_app'));
  assert.ok(source.includes('google-services.json'));
});


test('Arabic billing and accounting guides preserve structure and financial terminology', () => {
  const source = read('frontend/src/lib/guides/admin-guides.ts');
  for (const guide of [
  {
    "path": "/admin/invoices",
    "title": "الفواتير",
    "steps": 6,
    "notes": 4,
    "labels": 2
  },
  {
    "path": "/admin/payment-gateway",
    "title": "بوابات الدفع",
    "steps": 4,
    "notes": 2,
    "labels": 0
  },
  {
    "path": "/admin/manual-payments",
    "title": "المدفوعات اليدوية",
    "steps": 3,
    "notes": 0,
    "labels": 1
  },
  {
    "path": "/admin/payment/bank-accounts",
    "title": "الحسابات المصرفية",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/keuangan",
    "title": "سجل المعاملات",
    "steps": 5,
    "notes": 2,
    "labels": 2
  },
  {
    "path": "/admin/keuangan/pengeluaran",
    "title": "المصروفات التشغيلية",
    "steps": 3,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/keuangan/kewajiban",
    "title": "التزامات BHP وUSO",
    "steps": 4,
    "notes": 5,
    "labels": 2
  },
  {
    "path": "/admin/hotspot/agent/deposits",
    "title": "إيداعات الموزعين",
    "steps": 2,
    "notes": 1,
    "labels": 1
  },
  {
    "path": "/admin/hotspot/rekap-voucher",
    "title": "ملخص الكروت",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/collector-settlements",
    "title": "إيداعات المحصلين",
    "steps": 5,
    "notes": 1,
    "labels": 2
  },
  {
    "path": "/admin/payment-proofs",
    "title": "التحقق من إثباتات التحويل",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/laporan",
    "title": "التقارير والتصدير",
    "steps": 4,
    "notes": 0,
    "labels": 0
  }
]) {
    const start = source.indexOf("    path: '" + guide.path + "',", source.indexOf('export const GUIDES:'));
    assert.ok(start >= 0, guide.path);
    const block = source.slice(start, source.indexOf('\n  },', start));
    assert.ok(block.includes("title: '" + guide.title + "'"), guide.path);
    for (const key of ['steps', 'notes']) {
      const match = block.match(new RegExp(key + ':\\s*\\[([\\s\\S]*?)\\]'));
      const values = match ? Array.from(match[1].matchAll(/'([^']*)'/g), m => m[1]) : [];
      assert.equal(values.length, guide[key], guide.path + ' ' + key);
      for (const value of values) assert.ok(/[\u0600-\u06ff]/.test(value), guide.path + ' ' + key);
    }
    assert.equal((block.match(/label: /g) || []).length, guide.labels, guide.path);
  }
  const start = source.indexOf("    path: '/admin/keuangan/kewajiban',");
  const taxGuide = source.slice(start, source.indexOf('\n  },', start));
  for (const term of ['BHP', 'USO', '0.5%', '1.25%', 'NPWP', 'DPP', 'PPN', 'Komdigi']) assert.ok(taxGuide.includes(term), term);
});


test('Arabic network, OLT and FreeRADIUS guides preserve structure and diagnostic identifiers', () => {
  const source = read('frontend/src/lib/guides/admin-guides.ts');
  for (const guide of [
  {
    "path": "/admin/sessions/pppoe",
    "title": "جلسات PPPoE",
    "steps": 2,
    "notes": 1,
    "labels": 1
  },
  {
    "path": "/admin/sessions/hotspot",
    "title": "جلسات Hotspot",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/network/routers",
    "title": "الراوتر / NAS",
    "steps": 5,
    "notes": 2,
    "labels": 2
  },
  {
    "path": "/admin/network/vpn-server",
    "title": "خادم VPN",
    "steps": 3,
    "notes": 1,
    "labels": 1
  },
  {
    "path": "/admin/network/vpn-client",
    "title": "عميل VPN",
    "steps": 4,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/network/olts",
    "title": "بيانات OLT",
    "steps": 7,
    "notes": 7,
    "labels": 1
  },
  {
    "path": "/admin/olt/monitoring",
    "title": "مراقبة OLT",
    "steps": 5,
    "notes": 3,
    "labels": 0
  },
  {
    "path": "/admin/olt/alerts",
    "title": "تنبيهات OLT",
    "steps": 3,
    "notes": 1,
    "labels": 1
  },
  {
    "path": "/admin/freeradius/status",
    "title": "حالة FreeRADIUS",
    "steps": 2,
    "notes": 2,
    "labels": 2
  },
  {
    "path": "/admin/freeradius/config",
    "title": "محرر تهيئة FreeRADIUS",
    "steps": 2,
    "notes": 1,
    "labels": 1
  },
  {
    "path": "/admin/freeradius/radtest",
    "title": "RadTest",
    "steps": 2,
    "notes": 1,
    "labels": 3
  },
  {
    "path": "/admin/freeradius/radcheck",
    "title": "RadCheck",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/freeradius/logs",
    "title": "سجل FreeRADIUS",
    "steps": 2,
    "notes": 0,
    "labels": 1
  },
  {
    "path": "/admin/freeradius/auth-log",
    "title": "سجل المصادقة",
    "steps": 2,
    "notes": 2,
    "labels": 0
  },
  {
    "path": "/admin/freeradius/backup",
    "title": "النسخ الاحتياطي لـ FreeRADIUS",
    "steps": 3,
    "notes": 1,
    "labels": 0
  },
  {
    "path": "/admin/ippool",
    "title": "مجموعات عناوين IP",
    "steps": 2,
    "notes": 1,
    "labels": 0
  }
]) {
    const start = source.indexOf("    path: '" + guide.path + "',", source.indexOf('export const GUIDES:'));
    assert.ok(start >= 0, guide.path);
    const block = source.slice(start, source.indexOf('\n  },', start));
    assert.ok(block.includes("title: '" + guide.title + "'"), guide.path);
    for (const key of ['steps', 'notes']) {
      const match = block.match(new RegExp(key + ':\\s*\\[([\\s\\S]*?)\\]'));
      const values = match ? Array.from(match[1].matchAll(/'([^']*)'/g), m => m[1]) : [];
      assert.equal(values.length, guide[key], guide.path + ' ' + key);
      for (const value of values) assert.ok(/[\u0600-\u06ff]/.test(value), guide.path + ' ' + key);
    }
    assert.equal((block.match(/label: /g) || []).length, guide.labels, guide.path);
  }
  for (const term of ['unknown client', 'RouterOS 6', 'WireGuard', 'SSTP', 'SNMP SET', 'OLT Poll', 'Access-Accept', 'Access-Reject', 'RADIUS Auth Log Cleanup']) assert.ok(source.includes(term), term);
});


test('Arabic GenieACS page guides retain structure and protocol identifiers', () => {
  const source = read('frontend/src/lib/guides/admin-guides.ts');
  for (const guide of [
  {
    "path": "/admin/genieacs/devices",
    "title": "أجهزة GenieACS",
    "steps": 2,
    "notes": 1,
    "labels": 2
  },
  {
    "path": "/admin/genieacs/tasks",
    "title": "مهام GenieACS",
    "steps": 2,
    "notes": 0,
    "labels": 1
  },
  {
    "path": "/admin/genieacs/virtual-parameters",
    "title": "المعلمات الافتراضية (Virtual Parameters)",
    "steps": 2,
    "notes": 1,
    "labels": 1
  },
  {
    "path": "/admin/genieacs/parameter-config",
    "title": "تهيئة عرض المعلمات",
    "steps": 2,
    "notes": 0,
    "labels": 1
  },
  {
    "path": "/admin/genieacs/presets",
    "title": "قواعد GenieACS المسبقة (Presets)",
    "steps": 2,
    "notes": 0,
    "labels": 1
  },
  {
    "path": "/admin/genieacs/vp-scripts",
    "title": "برامج المعلمات الافتراضية (VP Scripts)",
    "steps": 2,
    "notes": 0,
    "labels": 1
  },
  {
    "path": "/admin/genieacs/provisions",
    "title": "برامج تهيئة GenieACS (Provisions)",
    "steps": 2,
    "notes": 0,
    "labels": 1
  },
  {
    "path": "/admin/genieacs/faults",
    "title": "أعطال GenieACS (Faults)",
    "steps": 2,
    "notes": 0,
    "labels": 1
  },
  {
    "path": "/admin/genieacs/config",
    "title": "تهيئة GenieACS (Config)",
    "steps": 2,
    "notes": 0,
    "labels": 1
  },
  {
    "path": "/admin/genieacs/auto-provision",
    "title": "التهيئة التلقائية (Auto-Provision)",
    "steps": 2,
    "notes": 0,
    "labels": 1
  },
  {
    "path": "/admin/genieacs/settings",
    "title": "إعدادات GenieACS",
    "steps": 3,
    "notes": 1,
    "labels": 1
  },
  {
    "path": "/admin/genieacs/guide",
    "title": "دليل GenieACS",
    "steps": 2,
    "notes": 0,
    "labels": 1
  }
]) {
    const start = source.indexOf("    path: '" + guide.path + "',", source.indexOf('export const GUIDES:'));
    assert.ok(start >= 0, guide.path);
    const block = source.slice(start, source.indexOf('\n  },', start));
    assert.ok(block.includes("title: '" + guide.title + "'"), guide.path);
    for (const key of ['steps', 'notes']) {
      const match = block.match(new RegExp(key + ':\\s*\\[([\\s\\S]*?)\\]'));
      const values = match ? Array.from(match[1].matchAll(/'([^']*)'/g), m => m[1]) : [];
      assert.equal(values.length, guide[key], guide.path + ' ' + key);
      for (const value of values) assert.ok(/[\u0600-\u06ff]/.test(value), guide.path + ' ' + key);
    }
    assert.equal((block.match(/label: /g) || []).length, guide.labels, guide.path);
  }
  const start = source.indexOf("    path: '/admin/genieacs/devices',");
  const end = source.indexOf("    path: '/admin/freeradius/status',", start);
  const block = source.slice(start, end);
  for (const term of ['TR-069', 'SSID', 'RX power', 'JSON', '_id', 'JavaScript', 'cwmp.realm', 'NBI API', '7557', 'Generate VP', 'Sync All']) assert.ok(block.includes(term), term);
  assert.ok(block.includes('لا تفتح منفذ NBI على الإنترنت دون تقييد الوصول'));
});


test('Arabic fiber infrastructure guides preserve structure and equipment identifiers', () => {
  const source = read('frontend/src/lib/guides/admin-guides.ts');
  for (const guide of [
  {
    "path": "/admin/network/unified-map",
    "title": "خريطة الشبكة",
    "steps": 4,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/network/infrastruktur",
    "title": "البنية التحتية للشبكة",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/network/diagrams",
    "title": "مخططات المقسمات الضوئية",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/network/trace",
    "title": "تتبع مسار الشبكة",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/network/odcs",
    "title": "خزائن التوزيع الضوئي (ODC)",
    "steps": 3,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/network/odps",
    "title": "نقاط التوزيع الضوئي (ODP)",
    "steps": 3,
    "notes": 1,
    "labels": 1
  },
  {
    "path": "/admin/network/customers",
    "title": "ربط المشتركين بمنافذ ODP",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/network/fiber-cables",
    "title": "كابلات الألياف الضوئية",
    "steps": 3,
    "notes": 1,
    "labels": 0
  },
  {
    "path": "/admin/network/fiber-cores",
    "title": "أنوية الألياف الضوئية",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/network/splice-points",
    "title": "نقاط لحام الألياف",
    "steps": 3,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/network/fiber-joint-closures",
    "title": "علب وصل الألياف (Joint Closure)",
    "steps": 1,
    "notes": 0,
    "labels": 0
  }
]) {
    const start = source.indexOf("    path: '" + guide.path + "',", source.indexOf('export const GUIDES:'));
    assert.ok(start >= 0, guide.path);
    const block = source.slice(start, source.indexOf('\n  },', start));
    assert.ok(block.includes("title: '" + guide.title + "'"), guide.path);
    for (const key of ['steps', 'notes']) {
      const match = block.match(new RegExp(key + ':\\s*\\[([\\s\\S]*?)\\]'));
      const values = match ? Array.from(match[1].matchAll(/'([^']*)'/g), m => m[1]) : [];
      assert.equal(values.length, guide[key], guide.path + ' ' + key);
      for (const value of values) assert.ok(/[\u0600-\u06ff]/.test(value), guide.path + ' ' + key);
    }
    assert.equal((block.match(/label: /g) || []).length, guide.labels, guide.path);
  }
  const start = source.indexOf("    path: '/admin/network/unified-map',");
  const end = source.indexOf("    path: '/admin/tickets',", start);
  const block = source.slice(start, end);
  for (const term of ['OLT', 'OTB', 'ODC', 'ODP', 'JC', 'PON', '12', '144', 'Assign', 'Release', 'Reserve', 'pigtail']) assert.ok(block.includes(term), term);
  assert.ok(block.includes('يؤدي حذف الكابل إلى حذف أنابيبه وأنويته أيضًا'));
  assert.ok(block.includes('لا يمكن حذف ODP'));
});


test('Arabic management and employee guides preserve structure and privacy warnings', () => {
  const source = read('frontend/src/lib/guides/admin-guides.ts');
  for (const guide of [
  {
    "path": "/admin/tickets",
    "title": "تذاكر الدعم",
    "steps": 8,
    "notes": 2,
    "labels": 2
  },
  {
    "path": "/admin/tickets/categories",
    "title": "فئات التذاكر",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/logs/activity",
    "title": "سجل العمليات",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/management",
    "title": "إدارة المستخدمين والأدوار",
    "steps": 3,
    "notes": 1,
    "labels": 2
  },
  {
    "path": "/admin/technicians",
    "title": "إدارة الفنيين",
    "steps": 4,
    "notes": 5,
    "labels": 0
  },
  {
    "path": "/admin/kepegawaian/karyawan",
    "title": "الموظفون",
    "steps": 5,
    "notes": 4,
    "labels": 1
  },
  {
    "path": "/admin/kepegawaian/shift",
    "title": "الورديات والجدولة",
    "steps": 6,
    "notes": 7,
    "labels": 1
  },
  {
    "path": "/admin/kepegawaian/absensi",
    "title": "الحضور والانصراف",
    "steps": 4,
    "notes": 4,
    "labels": 2
  },
  {
    "path": "/admin/kepegawaian/pelacakan",
    "title": "تتبع المواقع",
    "steps": 4,
    "notes": 6,
    "labels": 2
  },
  {
    "path": "/admin/kepegawaian/gaji",
    "title": "الرواتب",
    "steps": 4,
    "notes": 5,
    "labels": 2
  },
  {
    "path": "/admin/kepegawaian/kasbon",
    "title": "السلف",
    "steps": 4,
    "notes": 4,
    "labels": 1
  },
  {
    "path": "/admin/kepegawaian/laporan",
    "title": "تقارير الحضور",
    "steps": 3,
    "notes": 3,
    "labels": 2
  },
  {
    "path": "/admin/collectors",
    "title": "إدارة المحصلين",
    "steps": 6,
    "notes": 2,
    "labels": 1
  }
]) {
    const start = source.indexOf("    path: '" + guide.path + "',", source.indexOf('export const GUIDES:'));
    assert.ok(start >= 0, guide.path);
    const block = source.slice(start, source.indexOf('\n  },', start));
    assert.ok(block.includes("title: '" + guide.title + "'"), guide.path);
    for (const key of ['steps', 'notes']) {
      const match = block.match(new RegExp(key + ':\\s*\\[([\\s\\S]*?)\\]'));
      const values = match ? Array.from(match[1].matchAll(/'([^']*)'/g), m => m[1]) : [];
      assert.equal(values.length, guide[key], guide.path + ' ' + key);
      for (const value of values) assert.ok(/[\u0600-\u06ff]/.test(value), guide.path + ' ' + key);
    }
    assert.equal((block.match(/label: /g) || []).length, guide.labels, guide.path);
  }
  const start = source.indexOf("    path: '/admin/tickets',");
  const end = source.indexOf("    path: '/admin/settings/company',", start);
  const block = source.slice(start, end);
  for (const term of ['10 MB', 'attendance.view', 'attendance.manage', '5000', '62', '90', 'BPJS', 'mock location']) assert.ok(block.includes(term), term);
  assert.ok(block.includes('يمكن للموظف سحب موافقته في أي وقت'));
  assert.ok(block.includes('لا توجد عقوبات تلقائية'));
  assert.ok(block.includes('لا يُنفذ أي تحويل مالي من هنا'));
});


test('Arabic settings and notification guides preserve structure and technical identifiers', () => {
  const source = read('frontend/src/lib/guides/admin-guides.ts');
  for (const guide of [
  {
    "path": "/admin/settings/company",
    "title": "بيانات الشركة",
    "steps": 5,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/settings/footer",
    "title": "تذييل تسجيل الدخول",
    "steps": 1,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/settings/promo-banner",
    "title": "اللافتات الترويجية",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/settings/database",
    "title": "قاعدة البيانات",
    "steps": 3,
    "notes": 1,
    "labels": 1
  },
  {
    "path": "/admin/settings/security",
    "title": "الأمان (2FA)",
    "steps": 3,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/settings/cron",
    "title": "المهام المجدولة",
    "steps": 3,
    "notes": 2,
    "labels": 0
  },
  {
    "path": "/admin/system",
    "title": "النظام والتحديثات",
    "steps": 5,
    "notes": 4,
    "labels": 0
  },
  {
    "path": "/admin/settings/cloudflare-tunnel",
    "title": "نفق Cloudflare",
    "steps": 3,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/download-apk",
    "title": "تطبيقات Android",
    "steps": 4,
    "notes": 4,
    "labels": 0
  },
  {
    "path": "/admin/notifications/push",
    "title": "الإشعارات الفورية",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/notifications",
    "title": "الإشعارات",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/settings/whatsapp",
    "title": "واتساب",
    "steps": 4,
    "notes": 2,
    "labels": 0
  },
  {
    "path": "/admin/settings/email",
    "title": "البريد الإلكتروني",
    "steps": 2,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/settings/telegram",
    "title": "النسخ الاحتياطي عبر Telegram",
    "steps": 4,
    "notes": 4,
    "labels": 0
  },
  {
    "path": "/admin/settings/telegram-bot",
    "title": "بوت Telegram",
    "steps": 3,
    "notes": 0,
    "labels": 0
  },
  {
    "path": "/admin/settings/isolation/templates",
    "title": "قوالب العزل",
    "steps": 2,
    "notes": 0,
    "labels": 0
  }
]) {
    const start = source.indexOf("    path: '" + guide.path + "',", source.indexOf('export const GUIDES:'));
    assert.ok(start >= 0, guide.path);
    const block = source.slice(start, source.indexOf('\n  },', start));
    assert.ok(block.includes("title: '" + guide.title + "'"), guide.path);
    for (const key of ['steps', 'notes']) {
      const match = block.match(new RegExp(key + ':\\s*\\[([\\s\\S]*?)\\]'));
      const values = match ? Array.from(match[1].matchAll(/'([^']*)'/g), m => m[1]) : [];
      assert.equal(values.length, guide[key], guide.path + ' ' + key);
      for (const value of values) assert.ok(/[\u0600-\u06ff]/.test(value), guide.path + ' ' + key);
    }
    assert.equal((block.match(/label: /g) || []).length, guide.labels, guide.path);
  }
  const start = source.indexOf("    path: '/admin/settings/company',");
  const end = source.indexOf('\n];', start);
  const block = source.slice(start, end);
  for (const term of ['3 GB', 'Prisma db push', 'apk-latest', 'google-services.json', 'salfanet-cron', 'H-7', 'H+1', 'SMTP', '50 MB', '/redaman', '/cekpelanggan', '/start', '@BotFather']) assert.ok(block.includes(term), term);
  assert.ok(block.includes('لا يمكن التراجع عن الاستعادة'));
  assert.ok(block.includes('قد تُطبق تغييرات جزئية قبل الفشل'));
  const guidesStart = source.indexOf('export const GUIDES:');
  const allGuides = source.slice(guidesStart, source.indexOf('\n];', guidesStart));
  assert.equal((allGuides.match(/path: '[^']+',\s*title:/g) || []).length, 103);
  for (const match of allGuides.matchAll(/summary: '([^']*)'/g)) assert.ok(/[\u0600-\u06ff]/.test(match[1]), match[1]);
});


test('Arabic customer account, speed test, suspend and ticket pages retain user-facing copy', () => {
  for (const { path, expected } of [
  {
    "path": "frontend/src/app/customer/speedtest/page.tsx",
    "expected": [
      "بدعم من OpenSpeedTest — قد تختلف النتائج حسب شبكتك المحلية.",
      "تحقق من سرعة اتصالك بالإنترنت الآن",
      "\n            اختبار السرعة\n"
    ]
  },
  {
    "path": "frontend/src/app/customer/profile/page.tsx",
    "expected": [
      "تواصل مع الإدارة لتعديل البيانات",
      "{({ ACTIVE: 'نشط', SUSPENDED: 'معلق', EXPIRED: 'منتهي الصلاحية' } as Record<string, string>)[customer.status] ?? customer.status}\n",
      "الاسم الكامل"
    ]
  },
  {
    "path": "frontend/src/app/customer/suspend/page.tsx",
    "expected": [
      "يوقف التعليق المؤقت خدمة الإنترنت لمدة محددة (90 يومًا كحد أقصى).",
      "تم إرسال طلب تعليق الاشتراك بنجاح! بانتظار موافقة الإدارة.",
      "• تُفعّل الخدمة تلقائيًا بعد انتهاء الفترة وفق حالة الاشتراك."
    ]
  },
  {
    "path": "frontend/src/app/customer/tickets/page.tsx",
    "expected": [
      "هل لديك عطل في الإنترنت أو استفسار عن الفاتورة؟ أرسل بلاغًا عبر التذاكر.",
      "تحقق من اتصال الإنترنت ثم حاول مجددًا.",
      "لا توجد تذاكر بهذه الحالة."
    ]
  },
  {
    "path": "frontend/src/app/customer/tickets/[id]/page.tsx",
    "expected": [
      "ينتظر الموظف المختص ردك. أرسل ردًا أدناه لمتابعة المعالجة.",
      "حدد الموظف المختص المشكلة كمحلولة. أرسل ردًا إذا استمرت المشكلة.",
      "أُغلقت هذه التذكرة. أنشئ تذكرة جديدة إذا ظهرت مشكلة أخرى."
    ]
  }
]) {
    const source = read(path);
    for (const label of expected) assert.ok(source.includes(label), path + ': ' + label);
  }
  const suspension = read('frontend/src/app/customer/suspend/page.tsx');
  assert.ok(suspension.includes('if (diff > 90)'));
  assert.ok(suspension.includes('تستمر الفوترة أثناء التعليق'));
  const details = read('frontend/src/app/customer/tickets/[id]/page.tsx');
  assert.ok(details.includes('includeInternal=false'));
  assert.ok(details.includes("senderType: 'CUSTOMER'"));
  assert.ok(details.includes('isInternal: false'));
});


test('Arabic ticket composer and attachments preserve upload and internal-note semantics', () => {
  for (const { path, expected } of [
  {
    "path": "frontend/src/app/customer/tickets/create/page.tsx",
    "expected": [
      "اختياري — يساعد الفني على العثور على منزلك. يمكنك إدخال الموقع يدويًا أو تحديده عبر GPS أو استخدام بيانات المشترك.",
      "اختياري — أرفق صور العطل أو لقطة شاشة للخطأ أو مستندات داعمة أخرى.",
      "تعذر تحديد موقع GPS. تأكد من السماح بالوصول إلى الموقع."
    ]
  },
  {
    "path": "frontend/src/components/tickets/ticket-ui.tsx",
    "expected": [
      "الحد الأقصى ${MAX_REPLY_FILES} مرفقات لكل رد.",
      "لا توجد ردود بعد. ستظهر الرسالة الأولى هنا.",
      "'جارٍ الإرسال' : internal ? 'حفظ الملاحظة' : 'إرسال'"
    ]
  },
  {
    "path": "frontend/src/components/tickets/MessageAttachments.tsx",
    "expected": [
      "alt={`صورة ${index + 1}`}",
      "فتح الصورة ${index + 1}",
      "فتح PDF ${index + 1}"
    ]
  },
  {
    "path": "frontend/src/components/tickets/TicketAttachments.tsx",
    "expected": [
      "alt={`مرفق ${idx + 1}`}",
      "المرفقات ({files.length})"
    ]
  }
]) {
    const source = read(path);
    for (const label of expected) assert.ok(source.includes(label), path + ': ' + label);
  }
  const ui = read('frontend/src/components/tickets/ticket-ui.tsx');
  assert.ok(ui.includes('MAX_REPLY_FILES = 5'));
  assert.ok(ui.includes('maxBytes = 10 * 1024 * 1024'));
  assert.ok(ui.includes('await onSend({ text: text.trim(), files, internal })'));
  assert.ok(ui.includes('لا يرى هذه الملاحظة إلا مسؤولو الإدارة والفنيون'));
  assert.ok(read('frontend/src/components/tickets/MessageAttachments.tsx').includes('تم إرسال صورة|أُرسلت صورة|تم إرسال الصورة'));
  const create = read('frontend/src/app/customer/tickets/create/page.tsx');
  assert.ok(create.includes('description.trim().length < 10'));
  assert.ok(create.includes('timeout: 10000'));
  assert.ok(create.includes('image/jpeg,image/png,image/webp,application/pdf'));
});


test('Arabic customer WiFi and referrals preserve validation and financial identifiers', () => {
  for (const { path, expected } of [
  {
    "path": "frontend/src/app/customer/wifi/page.tsx",
    "expected": [
      "تأكيد تغيير إعدادات WiFi:\\nSSID: ${ssid}\\nكلمة المرور: ${password ? '*'.repeat(password.length) : '(دون تغيير)'}\\n\\nسيُعاد تشغيل الجهاز لفترة وجيزة بعد تطبيق التغييرات.",
      "لم تُقرأ بيانات WiFi بتردد 5 GHz بعد. يجري طلبها من الجهاز؛ أعد تحميل الصفحة خلال 1-2 دقيقة.",
      "إدارة الشبكة اللاسلكية"
    ]
  },
  {
    "path": "frontend/src/app/customer/referral/page.tsx",
    "expected": [
      "مرحبًا، أود صرف مكافآت الإحالة الخاصة بي بقيمة ${formatCurrency(referral.stats.totalRewardsCredited)}. يرجى مساعدتي. شكرًا.",
      "تواصل مع الإدارة لصرف مكافأة الإحالة. ستعالج الإدارة عملية الدفع يدويًا.",
      "اشترك في الإنترنت باستخدام رمز الإحالة الخاص بي: ${referral.code}\\nاحصل على مكافأة في الرصيد!"
    ]
  }
]) {
    const source = read(path);
    for (const label of expected) assert.ok(source.includes(label), path + ': ' + label);
  }
  const wifi = read('frontend/src/app/customer/wifi/page.tsx');
  assert.ok(!wifi.includes('/api/customer/ont/reboot'));
  for (const term of ['ssid.length < 1', 'ssid.length > 32', 'password.length < 8', 'password.length > 63', "'*'.repeat(password.length)", 'password: password || undefined', 'useDeviceAccess()', 'access?.available', '/api/customer/wifi']) assert.ok(wifi.includes(term), term);
  const referral = read('frontend/src/app/customer/referral/page.tsx');
  for (const term of ["toLocaleString('en-US')} ر.ي", "rewardType === 'FIRST_PAYMENT'", "reward.status === 'CREDITED'", "reward.status === 'PENDING'", '/api/customer/referral', "yemenMobile(config.adminPhone)"]) assert.ok(referral.includes(term), term);
});


test('Arabic customer billing pages preserve payment states, forms and print actions', () => {
  for (const { path, expected } of [
  {
    "path": "frontend/src/app/customer/renewal/page.tsx",
    "expected": [
      "ستُنشأ الفاتورة، وبعد ذلك يمكنك اختيار طريقة الدفع",
      "`الفاتورة ${createdInvoice.invoiceNumber}` : 'فاتورة التجديد'",
      "سيُجدد اشتراكك بعد تأكيد الدفع."
    ]
  },
  {
    "path": "frontend/src/app/customer/topup-direct/page.tsx",
    "expected": [
      "مرحبًا، أود شحن رصيدي بمبلغ ${parseInt(amount).toLocaleString('en-US')} لكن بوابة الدفع غير مفعّلة. يرجى المساعدة.",
      "تعذر تحميل طرق الدفع. حاول مجددًا أو تواصل مع الإدارة.",
      "الرسوم: ${ch.totalFee.toLocaleString('en-US')}"
    ]
  },
  {
    "path": "frontend/src/app/customer/upgrade/page.tsx",
    "expected": [
      "اختر باقة جديدة من القائمة على الجانب الأيمن",
      "ستُنشأ الفاتورة وتُرسل إلى حسابك",
      "تُفعّل الباقة بعد تأكيد الدفع"
    ]
  },
  {
    "path": "frontend/src/app/customer/invoices/page.tsx",
    "expected": [
      "ستؤكد الإدارة دفعتك خلال 24 ساعة",
      "رفضت الإدارة دفع الفاتورة ${inv?.invoiceNumber}",
      "تم سداد الفاتورة ${inv.invoiceNumber}"
    ]
  }
]) {
    const source = read(path);
    for (const label of expected) assert.ok(source.includes(label), path + ': ' + label);
  }
  const renewal = read('frontend/src/app/customer/renewal/page.tsx');
  for (const term of ['if (!proofFile)', 'renewData.canRenew === true', 'quote.newExpiredDate', 'quote.validityLabel',
    'formatCurrency(quote.amount)', 'quoteVersion: quote.quoteVersion', 'blocking.invoiceNumber', '5 MB']) {
    assert.ok(renewal.includes(term), term);
  }
  assert.doesNotMatch(renewal, /30 \* 86400000|\+30 يوم/);
  const invoices = read('frontend/src/app/customer/invoices/page.tsx');
  for (const term of ["inv.status === 'PAID'", "inv.manualPaymentStatus === 'pending'", "if (manualForm.file) body.append('file', manualForm.file)", 'handlePrintStandard(invoiceId)', 'handlePrintThermal(invoiceId)']) assert.ok(invoices.includes(term), term);
  const topup = read('frontend/src/app/customer/topup-direct/page.tsx');
  assert.ok(topup.includes('/api/customer/topup-direct'));
  assert.ok(topup.includes('paymentChannel: selectedChannel || undefined'));
});


// Generated in memory only. No stored contact or provider connection.
const testLocal = '7' + '1'.repeat(8);
const testYE = '967' + testLocal;
const testForeign = '1' + testLocal;
const [aYE, bYE, cYE] = testLocal.match(/.{3}/g);
const spacedYE = `967 ${aYE} ${bYE} ${cYE}`;
const bracketYE = `967 (${aYE}) ${bYE}-${cYE}`;
test('company WhatsApp contact requires explicit international format and rejects the inherited placeholder', () => {
  assert.equal(normalizeCompanyWhatsApp(`+${spacedYE}`), `${testYE}`);
  assert.equal(normalizeCompanyWhatsApp(`00${bracketYE}`), `${testYE}`);
  for (const bad of [null, undefined, Number(testYE), '', `${testLocal}`, `0${testLocal}`, `${testYE}`,
    '+' + '0'.repeat(10), '+123', '+' + '1'.repeat(16),
    `+${testYE}?text=foo`, `+${testYE} ext 2`, `https://wa.me/${testYE}`]) {
    assert.equal(normalizeCompanyWhatsApp(bad), null, String(bad));
  }
});
test('direct topup uses configured company contact and preserves manual fallback', () => {
  const page = read('frontend/src/app/customer/topup-direct/page.tsx');
  assert.ok(page.includes("fetch('/api/public/company', { cache: 'no-store' })"));
  assert.ok(page.includes('normalizeCompanyWhatsApp(data?.company?.phone)'));
  assert.ok(page.includes('disabled={!supportNumber}'));
  assert.ok(page.includes('if (!supportNumber) return;'));
  assert.ok(page.includes('https://wa.me/${supportNumber}?text=${encodeURIComponent(message)}'));
  assert.ok(page.includes("'noopener,noreferrer'"));
  assert.ok(page.includes("router.push('/customer/topup-request')"));
  assert.ok(!/\b628[0-9]{7,}/.test(page));
  assert.ok(page.includes('Number.isFinite(parsedAmount) && parsedAmount >= 10000'));
});


test('Arabic customer dashboard and navigation preserve route and payment identifiers', () => {
  const page = read('frontend/src/app/customer/page.tsx');
  for (const term of ['مرحبًا بك،', 'الفواتير غير المسددة', 'إرسال إثبات التحويل', 'الأجهزة المتصلة:', 'كلمة المرور من 8 إلى 63 حرفًا', "user.status === 'active'", "user.status === 'isolated'", "invoice.status === 'PAID'", "invoice.status === 'PENDING'", "invoice.status === 'OVERDUE'", "invoice.status === 'CANCELLED'", "invoice.manualPaymentStatus === 'pending'", "wifiForm.password.length < 8 || wifiForm.password.length > 63", "body.append('bankName', finalBankName)", "body.append('file', manualForm.file)", "!manualForm.file", "/api/customer/invoice/regenerate-payment", "/api/customer/wifi", "wlanIndex: editingWifi ?? 1", "ontDevice.status === 'Online'", "formatCurrency(invoice.amount)"]) assert.ok(page.includes(term), term);
  const layout = read('frontend/src/app/customer/CustomerClientLayout.tsx');
  const items = layout.match(/const menuItems: MenuItem\[\] = \[([\s\S]*?)\n\];/)[1];
  assert.deepEqual(Array.from(items.matchAll(/href: '([^']+)'/g), m => m[1]), ['/customer','/customer/history','/customer/invoices','/customer/renewal','/customer/wifi','/customer/speedtest','/customer/tickets','/customer/referral','/customer/suspend','/customer/profile']);
  assert.ok(items.includes("name: 'سجل المدفوعات'"));
  assert.ok(!items.includes("Berhenti Langganan"));
  const manual = read('frontend/src/app/customer/topup-request/page.tsx');
  assert.ok(!manual.includes('â€¢'));
  assert.ok(manual.includes("formData.paymentMethod !== 'CASH'"));
  assert.ok(manual.includes('5 * 1024 * 1024'));
  const direct = read('frontend/src/app/customer/topup-direct/page.tsx');
  assert.ok(!direct.includes("?? {t('customer.enterAmountAbove')}"));
  const promo = read('frontend/src/components/customer/PromoBannerSlider.tsx');
  assert.ok(promo.includes('الإعلان ${index + 1}'));
  assert.ok(promo.includes('AUTO_ROTATE_MS = 5000'));
});


test('Arabic agent dashboard preserves voucher generation and deposit contracts', () => {
  const dashboard = read('frontend/src/app/agent/dashboard/page.tsx');
  for (const term of ['تعذر تحميل لوحة التحكم', 'أحرف كبيرة وصغيرة وأرقام', 'تم إرسال طلب الإيداع اليدوي إلى الإدارة', 'اختر قناة الدفع', 'رفع إثبات التحويل', 'quote.costPrice', 'quote.totalCost', 'quote.margin', 'quote.remaining', 'quote.minBalance', 'quote.deficit', '!quote?.eligible', 'quantity: quote.quantity, quote', "cache: 'no-store'", "value=\"alpha-mixed\"", "value=\"alphanumeric-lower\"", "value=\"alphanumeric-mixed\"", 'min="1"', 'max="500"', 'Math.min(12, Math.max(4,', '/api/agent/generate-voucher', 'prefix: voucherPrefix', '/api/agent/deposit/create', '/api/agent/deposit/manual-request', '/api/upload/payment-proof', "uploadForm.append('file', proofFile)", "senderAccountNumber: senderAccountNumber.trim() || undefined", "receiptImage: uploadData.url", 'amount < 10000', "toLocaleString('en-US')} ر.ي"]) assert.ok(dashboard.includes(term), term);
  const vouchers = read('frontend/src/app/agent/vouchers/page.tsx');
  assert.ok(vouchers.includes("v.status === 'WAITING'") && vouchers.includes("v.status !== 'WAITING'"));
  assert.ok(!dashboard.includes('/api/hotspot/voucher/send-whatsapp'));
  const layout = read('frontend/src/app/agent/AgentLayoutClient.tsx');
  assert.ok(layout.includes('/api/agent/logout') && layout.includes('/api/agent/dashboard?view=identity'));
  for (const file of ['page.tsx','AgentLayoutClient.tsx','dashboard/page.tsx','sessions/page.tsx','tickets/page.tsx','vouchers/page.tsx']) {
    assert.doesNotMatch(read('frontend/src/app/agent/' + file), /(?:localStorage|sessionStorage)\.(?:getItem|setItem)\(['"]agent(?:Token|Data)/);
  }
  for (const term of ['التنقل الرئيسي', 'فتح القائمة', '/agent/dashboard', '/agent/vouchers', '/agent/sessions', '/agent/tickets', "localStorage.removeItem('agentToken')"]) assert.ok(layout.includes(term), term);
  const login = read('frontend/src/app/agent/page.tsx');
  for (const term of ['رجوع', '/api/agent/login', '/api/agent/verify-otp', 'otpCode: otp', 'otp.length !== 6']) assert.ok(login.includes(term), term);
  assert.ok(read('frontend/src/app/agent/sessions/page.tsx').includes('البدء:'));
});


test('agent company contact never assumes country or accepts a placeholder', () => {
  const login = read('frontend/src/app/agent/page.tsx');
  for (const term of ["fetch('/api/public/company', { cache: 'no-store' })", "normalizeCompanyWhatsApp(data.company.phone)", "step === 'phone' && companyPhone &&", 'https://wa.me/${companyPhone}', 'rel="noopener noreferrer"', '/api/agent/login', 'body: JSON.stringify({ phone, password })', 'autoComplete="current-password"', '/api/agent/verify-otp', 'otpCode: otp, challengeId', 'otp.length !== 6']) assert.ok(login.includes(term), term);
  assert.ok(!login.includes("formattedPhone"));
  assert.ok(!login.includes("startsWith('62')"));
});
test('voucher WhatsApp recipient preserves international entry and blocks malformed URL components', () => {
  for (const value of [`${testYE}`, `+${spacedYE}`, `00${bracketYE}`]) assert.equal(normalizeVoucherWhatsAppRecipient(value), `${testYE}`);
  assert.equal(normalizeVoucherWhatsAppRecipient(`${testForeign}`), null);
  for (const bad of [null, undefined, Number(testYE), '', `0${testLocal}`, '+' + '0'.repeat(10), `000${testYE}`, '+123', '+' + '1'.repeat(16), `${testYE}?text=x`, `${testYE}/abc`, `${testYE}#x`, `${testYE}%2F`, `https://wa.me/${testYE}`, `${testYE} ext 2`]) assert.equal(normalizeVoucherWhatsAppRecipient(bad), null, String(bad));
  const page = read('frontend/src/app/agent/vouchers/page.tsx');
  for (const term of ['normalizeVoucherWhatsAppRecipient(whatsappPhone)', 'if (!recipient)', 'https://wa.me/${recipient}?text=${encodedMessage}', "window.open(waUrl, '_blank', 'noopener,noreferrer')", 'encodeURIComponent(message)', 'selectedVouchers.includes(v.id)', 'printVouchersThermal(', 'code: v.code', "v.status === 'WAITING'"]) assert.ok(page.includes(term), term);
  assert.ok(!page.includes('https://wa.me/${whatsappPhone}'));
});


test('Arabic agent voucher labels preserve operational identifiers and selected voucher contents', () => {
  const page = read('frontend/src/app/agent/vouchers/page.tsx');
  for (const term of ['طباعة حرارية', 'أول استخدام:', 'إجمالي الكروت:', 'voucherStatusLabel(v.status)', 'voucherStatusLabel(voucher.status)', "case 'WAITING':", "case 'ACTIVE':", "case 'EXPIRED':", "case 'SOLD':", 'default: return status', 'dir="ltr">{voucher.code}', 'selectedVouchers.includes(v.id)', "v.status === 'WAITING'", '/api/agent/dashboard?', 'params.append(\'status\', status)', 'printVouchersThermal(', 'code: v.code', 'sellingPrice: v.sellingPrice', 'encodeURIComponent(message)']) assert.ok(page.includes(term), term);
});
test('thermal voucher print supports Arabic RTL, both widths, literal codes and escaped customer data', () => {
  const previousWindow = globalThis.window;
  try {
    let html = '';
    let closed = 0;
    let opened = 0;
    globalThis.window = { open: () => {
      opened++;
      return { document: { write: value => { html = value; }, close: () => { closed++; } } };
    } };
    const vouchers = [{ code: 'AB-12<>&"', profileName: '<script>alert(1)</script>', sellingPrice: 12000 }, { code: 'CD34', profileName: 'باقة تجريبية', sellingPrice: 0 }];
    assert.equal(printVouchersThermal([]), false);
    assert.equal(opened, 0);
    assert.equal(printVouchersThermal(vouchers, { agentName: 'A & B', title: '<عنوان>' }), true);
    assert.ok(html.includes('<html lang="ar" dir="rtl">'));
    assert.ok(html.includes('@page { size: 58mm auto;'));
    assert.ok(html.includes('class="code" dir="ltr">AB-12&lt;&gt;&amp;&quot;'));
    assert.ok(html.includes('class="code" dir="ltr">CD34'));
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.ok(html.includes('A &amp; B'));
    assert.ok(html.includes('&lt;عنوان&gt;'));
    assert.ok(html.includes('12,000 ر.ي'));
    assert.equal((html.match(/class="ticket"/g) || []).length, 2);
    assert.equal((html.match(/<span>السعر<\/span>/g) || []).length, 1);
    assert.ok(html.includes('window.print()'));
    assert.equal(printVouchersThermal(vouchers, { width: '80mm' }), true);
    assert.ok(html.includes('@page { size: 80mm auto;'));
    assert.ok(html.includes('كرت إنترنت'));
    assert.equal(closed, 2);
    globalThis.window = { open: () => null };
    assert.equal(printVouchersThermal(vouchers), false);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});


test('Arabic agent support preserves ticket contracts, GPS consent and closed reply protection', () => {
  const page = read('frontend/src/app/agent/tickets/page.tsx');
  for (const term of ['تذاكر الشكاوى والأعطال', 'الموضوع والوصف مطلوبان.', 'بانتظار المشترك', 'إرسال التذكرة', 'إرسال الرد', 'statusLabel[ticket.status]', "priority: 'MEDIUM'", "params.append('status', status)", '/api/agent/tickets', '/api/tickets/categories', 'body: JSON.stringify({ ...form, description: finalDescription })', 'body: JSON.stringify({ message: msg })', 'navigator.geolocation.getCurrentPosition(', 'onClick={handleGetGPS}', 'pos.coords.latitude.toFixed(6)', 'pos.coords.longitude.toFixed(6)', 'enableHighAccuracy: true, timeout: 10000', 'https://maps.google.com/?q=${latitude},${longitude}', "ticket.status !== 'CLOSED'", "msg.senderType === 'CUSTOMER'", "msg.senderType === 'ADMIN'", "msg.senderType === 'TECHNICIAN'", 'dir="ltr">{latitude}, {longitude}', "OPEN: 'مفتوحة'", "URGENT: 'عاجلة'"]) assert.ok(page.includes(term), term);
});
test('agent tickets distinguishes fetch failure from empty results and ignores stale fetches', () => {
  const page = read('frontend/src/app/agent/tickets/page.tsx');
  for (const term of ['const request = ++ticketRequestRef.current', 'setLoadError(false)', 'request !== ticketRequestRef.current', 'data.success && Array.isArray(data.tickets)', 'setTickets(data.tickets)', 'if (request === ticketRequestRef.current) setLoadError(true)', 'if (request === ticketRequestRef.current) setLoading(false)', 'role="alert"', 'تعذر تحميل التذاكر', 'إعادة المحاولة', 'loadError && tickets.length === 0 ? null']) assert.ok(page.includes(term), term);
  assert.ok(!page.includes('// silently ignore'));
});


test('backend voucher WhatsApp validates recipient and payload without guessing country', () => {
  const item = { code: 'ABC123', profileName: 'باقة', price: 12000, validity: '1 day' };
  for (const value of [`+${spacedYE}`, `00${bracketYE}`, `${testYE}`]) {
    assert.equal(normalizeVoucherRecipient(value), `${testYE}`);
    assert.deepEqual(parseVoucherWhatsAppInput({ phone: value, vouchers: [item] }), { phone: `${testYE}`, vouchers: [item] });
  }
  assert.equal(normalizeVoucherRecipient(`${testForeign}`), null);
  for (const bad of [null, {}, Number(testYE), '', `0${testLocal}`, '+123', '+' + '1'.repeat(16), `${testYE}?text=x`, `${testYE},${testForeign}`, `${testYE}@x`, `${testYE}/abc`]) assert.equal(normalizeVoucherRecipient(bad), null, String(bad));
  for (const bad of [null, {}, { phone: `+${testYE}`, vouchers: [] }, { phone: `+${testYE}`, vouchers: [null] }, { phone: `+${testYE}`, vouchers: [{ ...item, price: '12000' }] }, { phone: `+${testYE}`, vouchers: [{ ...item, price: NaN }] }, { phone: `+${testYE}`, vouchers: [{ ...item, price: -1 }] }, { phone: `+${testYE}`, vouchers: [{ ...item, code: '' }] }, { phone: `+${testYE}`, vouchers: Array(1001).fill(item) }]) assert.equal(parseVoucherWhatsAppInput(bad), null);
  assert.equal(parseVoucherWhatsAppInput({ phone: `+${testYE}`, vouchers: Array(1000).fill(item) }).vouchers.length, 1000);
});
test('voucher backend keeps admin permission and uses explicit international delivery across adapters', () => {
  const route = read('backend/src/app/api/hotspot/voucher/send-whatsapp/route.ts');
  assert.ok(route.indexOf("requirePermission('whatsapp.send')") < route.indexOf('await request.json()'));
  for (const term of ['if (!authCheck.authorized) return authCheck.response', 'parseVoucherWhatsAppInput(body)', '{ status: 400 }', 'international: true', 'await WhatsAppService.sendMessage', 'v.price.toLocaleString', 'كروت إنترنت Hotspot']) assert.ok(route.includes(term), term);
  const svc = read('backend/src/server/services/notifications/whatsapp.service.ts');
  for (const term of ['international ? phone : this.cleanPhone(phone)', 'Invalid international recipient', 'this.sendViaProvider(provider, cleanPhone, message, international)', 'this.sendViaFonnte(provider, phone, message, international)', 'this.sendViaBaileys(provider, phone, message, international)', "countryCode: international ? '0' : '967'", 'JSON.stringify({ phone, message, international })']) assert.ok(svc.includes(term), term);
  const wa = read('backend/wa-service.js');
  for (const term of ['if (international === true)', 'Invalid international recipient', 'jid = phone;', "jid = jid + '@s.whatsapp.net'", 'sock.onWhatsApp(jid)', 'sock.sendMessage(jid, { text: message })']) assert.ok(wa.includes(term), term);
});


test('manual WhatsApp send validates a single international recipient and preserves message text', () => {
  assert.deepEqual(parseManualWhatsAppInput({ phone: `+${spacedYE}`, message: '  رسالة\nاختبار  ' }), { phone: `${testYE}`, message: '  رسالة\nاختبار  ' });
  assert.deepEqual(parseManualWhatsAppInput({ phone: `00${spacedYE}`, message: 'Test' }), { phone: `${testYE}`, message: 'Test' });
  for (const body of [null, {}, { phone: `0${testLocal}`, message: 'Test' }, { phone: `+${testYE}`, message: '   ' }, { phone: `+${testYE}`, message: 123 }, { phone: `+${testYE},${testForeign}`, message: 'Test' }]) assert.equal(parseManualWhatsAppInput(body), null);
});
test('manual WhatsApp and provider test preserve permissions, rate limit and explicit international delivery', () => {
  const send = read('backend/src/app/api/whatsapp/send/route.ts');
  for (const term of ["requirePermission('whatsapp.send')", 'if (!authCheck.authorized) return authCheck.response', 'max: 20, windowMs: 60 * 1000', 'status: 429', 'parseManualWhatsAppInput(await request.json().catch(() => null))', 'status: 400', 'sendMessage({ phone, message, international: true })', 'sendError.attempts']) assert.ok(send.includes(term), term);
  const provider = read('backend/src/app/api/whatsapp/providers/[id]/test/route.ts');
  for (const term of ["requirePermission('whatsapp.providers')", 'normalizeVoucherRecipient(body?.phone)', "countryCode: '0'", "case 'baileys':", 'http://127.0.0.1:${port}/send', 'message: testMessage, international: true', 'success = baileysRes.data.status === true', 'timeout: 30000', 'prisma.whatsapp_history.create', 'رسالة اختبار من حضرموت رايدوس']) assert.ok(provider.includes(term), term);
  assert.ok(!provider.includes("countryCode: '62'"));
});


test('stored broadcast phones require explicit country code, never infer from ambiguous digits', () => {
  assert.equal(normalizeStoredBroadcastRecipient(`+${spacedYE}`), `${testYE}`);
  assert.equal(normalizeStoredBroadcastRecipient(`00${spacedYE}`), `${testYE}`);
  assert.equal(normalizeStoredBroadcastRecipient(`+${testForeign}`), null);
  for (const bad of [null, undefined, '', `${testLocal}`, `${testYE}`, `${testForeign}`, `0${testLocal}`, '+' + '0'.repeat(10), `+${testYE},${testForeign}`, '+123']) assert.equal(normalizeStoredBroadcastRecipient(bad), null, String(bad));
});
test('rate limiter correlates duplicate phone results with distinct invoice identities', async () => {
  const messages = [{ phone: `${testYE}`, message: 'first', data: { invoiceId: 'A' } }, { phone: `${testYE}`, message: 'second', data: { invoiceId: 'B' } }];
  const log = console.log, report = console.error;
  const lines = [];
  const capture = (...args) => lines.push(args.join(' '));
  let result;
  try {
    console.log = console.error = capture;
    result = await sendWithRateLimit(messages, async m => {
      if (m.data.invoiceId === 'A') throw new Error('test failure ' + m.phone);
    }, { messagesPerBatch: 2, delayBetweenMessages: 0, delayBetweenBatches: 0 });
  } finally {
    console.log = log;
    console.error = report;
  }
  assert.equal(lines.some(line => line.includes(testYE)), false, 'delivery logs must omit recipients');
  assert.equal(result.sent, 1);
  assert.equal(result.failed, 1);
  assert.deepEqual(result.results.map(r => [r.data.invoiceId, r.success]), [['A', false], ['B', true]]);
});
test('broadcast routes retain permission and record invalid recipients and per-record results', () => {
  const general = read('backend/src/app/api/whatsapp/broadcast/route.ts');
  const invoice = read('backend/src/app/api/whatsapp/broadcast-invoice/route.ts');
  for (const page of [general, invoice]) {
    assert.ok(page.includes("requirePermission('whatsapp.broadcast')"));
    assert.ok(page.includes('normalizeStoredBroadcastRecipient('));
    assert.ok(page.includes('results.whatsapp.failed++'));
    assert.ok(page.includes('results.whatsapp.failed += waResult.failed'));
    assert.ok(page.includes('results.whatsapp.details.push('));
    assert.ok(!page.includes('messagesToSend.find(m => m.phone === r.phone)'));
    assert.ok(page.includes("channel === 'email' || channel === 'both'"));
  }
  for (const term of ['sendBroadcast(messagesToSend, true)', 'reference: user.id', "detailsById.get(r.reference ?? '')"]) assert.ok(general.includes(term), term);
  for (const term of ['international: true', 'invoiceId: r.data?.invoiceId', 'sendWithRateLimit(', 'data: { invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber }']) assert.ok(invoice.includes(term), term);
  const svc = read('backend/src/server/services/notifications/whatsapp.service.ts');
  for (const term of ['this.sendBroadcastViaKirimi(provider, messages, international)', 'international ? msg.phone : this.cleanPhone(msg.phone)', 'reference: msg.reference', 'reference: g.reference', 'international && group.length === 1', 'this.sendMessage({ phone: msg.phone, message: msg.message, international })']) assert.ok(svc.includes(term), term);
});


test('technician customer WhatsApp requires an explicit international prefix', () => {
  assert.equal(normalizeStoredCustomerWhatsApp(`+${spacedYE}`), `${testYE}`);
  assert.equal(normalizeStoredCustomerWhatsApp(`00${testYE}`), `${testYE}`);
  for (const bad of [null, undefined, `0${testLocal}`, `${testYE}`, `+${testYE}?text=x`, '+123']) assert.equal(normalizeStoredCustomerWhatsApp(bad), null);
});
test('technician ticket UI keeps latest list and isolates active ticket thread and claim result', () => {
  const page = read('frontend/src/app/technician/(portal)/tickets/page.tsx');
  for (const term of ['++listRequestRef.current', 'request !== listRequestRef.current', 'activeTicketRef.current !== ticketId', 'activeTicketRef.current === ticketId && request === threadRequestRef.current', 'if (!isCurrent()) return', 'activeTicketRef.current = ticket.id', 'activeTicketRef.current = null', '++threadRequestRef.current', 'if (isCurrent()) setMessagesLoading(false)', "if (e.key === 'Escape') closeDetail()", 'result.ticket?.id === ticketId', 'prev?.id === ticketId', 'assignedToId: updated.assignedToId', 'normalizeStoredCustomerWhatsApp(detailTicket?.customerPhone)', 'https://wa.me/${whatsappNumber}', 'role="alert"', 'إعادة المحاولة', "action: 'reply'", "detailTicket.status !== 'CLOSED'", 'allowInternal', 'allowPdf={false}', 'maxBytes={5 * 1024 * 1024}', 'navigator.geolocation.getCurrentPosition(', 'encodeURIComponent(ticketId)']) assert.ok(page.includes(term), term);
  assert.ok(!page.includes("assignedToId: action === 'claim' ? ticketId"));
  assert.ok(!page.includes('function waLink('));
  const dash = read('frontend/src/app/technician/(portal)/dashboard/page.tsx');
  for (const term of ['++requestRef.current', 'request !== requestRef.current', 'Array.isArray(data.tickets)', 'getPriorityLabel(ticket.priority)', 'تعذر تحميل المهام', "handleAction(ticket.id, 'claim')", 'JSON.stringify({ ticketId, action, status })']) assert.ok(dash.includes(term), term);
});


test('technician claim denies terminal, foreign assignment and invalid dispatch and is idempotent for owner', () => {
  const initial = { id: 'T1', status: 'OPEN', assignedToId: null, assignedToType: null, targetTechnicianIds: null };
  assert.deepEqual(planTechnicianClaim(initial, 'A'), { kind: 'claim', where: initial });
  for (const status of ['CLOSED', 'RESOLVED', 'UNKNOWN']) assert.equal(planTechnicianClaim({ ...initial, status }, 'A').status, 409);
  assert.equal(planTechnicianClaim({ ...initial, assignedToId: 'B', assignedToType: 'TECHNICIAN' }, 'A').status, 409);
  assert.equal(planTechnicianClaim({ ...initial, assignedToId: 'A', assignedToType: 'ADMIN' }, 'A').status, 409);
  assert.equal(planTechnicianClaim({ ...initial, assignedToId: 'A', assignedToType: 'TECHNICIAN', status: 'WAITING_CUSTOMER' }, 'A').kind, 'already');
  for (const targets of ['[]', '["B"]', '{', 'null', '["A",1]']) assert.equal(planTechnicianClaim({ ...initial, targetTechnicianIds: targets }, 'A').status, 403);
  assert.equal(planTechnicianClaim({ ...initial, targetTechnicianIds: '["A"]' }, 'A').kind, 'claim');
});
test('conditional claim permits a single winner and a single history message even with concurrent snapshots', async () => {
  const initial = { id: 'T1', status: 'OPEN', assignedToId: null, assignedToType: null, targetTechnicianIds: null };
  let row = { ...initial };
  const history = [];
  const run = async (id) => {
    const decision = planTechnicianClaim(initial, id);
    assert.equal(decision.kind, 'claim');
    return executeTechnicianClaim(decision.where, async where => {
      if (!Object.keys(where).every(k => row[k] === where[k])) return { count: 0 };
      row = { ...row, assignedToId: id, assignedToType: 'TECHNICIAN', status: 'IN_PROGRESS' };
      return { count: 1 };
    }, async () => { history.push(id); }, async () => ({ ...row }));
  };
  const results = await Promise.all([run('A'), run('B')]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(history.length, 1);
  assert.equal(row.assignedToId, history[0]);
  assert.equal(planTechnicianClaim(row, history[0]).kind, 'already');
  row = { ...initial, targetTechnicianIds: '["B"]' };
  assert.equal(await run('A'), null);
  row = { ...initial, status: 'CLOSED' };
  assert.equal(await run('B'), null);
  assert.equal(history.length, 1);
});
test('technician API keeps transaction boundaries and authorization for claims and replies', () => {
  const route = read('backend/src/app/api/technician/tickets/route.ts');
  for (const term of ['verifyTechnician(req)', 'planTechnicianClaim(ticket, tech.id)', "decision.kind === 'already'", 'prisma.$transaction(tx => executeTechnicianClaim(', 'where => tx.ticket.updateMany(', 'await tx.ticketMessage.create(', 'tx.ticket.findUniqueOrThrow(', 'if (!updated)', 'status: 409', "assignedToType: 'TECHNICIAN'", "status: { not: 'CLOSED' }", 'if (changed.count !== 1) return null', 'parseAttachmentInput(attachments)', 'customerId && !internal', "action === 'update_status'", 'status: 403', 'typeof message !== \'string\'']) assert.ok(route.includes(term), term);
  assert.ok(route.indexOf('if (!updated)') < route.indexOf('type: \'ticket_claimed\''));
});


test('technician read scope rejects malformed dispatch and foreign or admin assignments', () => {
  const unassigned = { assignedToId: null, assignedToType: null, targetTechnicianIds: null };
  assert.equal(canReadTechnicianTicket(unassigned, 'A'), true);
  assert.equal(canReadTechnicianTicket(unassigned, 'A', true), false);
  assert.equal(canReadTechnicianTicket({ ...unassigned, targetTechnicianIds: '["A"]' }, 'A'), true);
  for (const targets of ['', '[]', '["AA"]', '["B"]', '{"A":true}', 'null', '["A",1]', '["A"']) {
    assert.equal(canReadTechnicianTicket({ ...unassigned, targetTechnicianIds: targets }, 'A'), false);
  }
  assert.equal(canReadTechnicianTicket({ ...unassigned, assignedToId: 'A', assignedToType: 'TECHNICIAN' }, 'A', true), true);
  assert.equal(canReadTechnicianTicket({ ...unassigned, assignedToId: 'A', assignedToType: 'ADMIN' }, 'A'), false);
  assert.equal(canReadTechnicianTicket({ ...unassigned, assignedToId: 'B', assignedToType: 'TECHNICIAN', targetTechnicianIds: '["A"]' }, 'A'), false);
});
test('denied technician thread never invokes message reader; allowed empty thread is distinct from denial', async () => {
  let reads = 0;
  const read = async () => { reads++; return []; };
  assert.equal(await readTechnicianThread('A', async () => null, read), null);
  assert.equal(await readTechnicianThread('A', async () => ({ assignedToId: 'B', assignedToType: 'TECHNICIAN', targetTechnicianIds: null }), read), null);
  assert.equal(await readTechnicianThread('A', async () => ({ assignedToId: null, assignedToType: null, targetTechnicianIds: '{' }), read), null);
  assert.equal(reads, 0);
  assert.deepEqual(await readTechnicianThread('A', async () => ({ assignedToId: 'A', assignedToType: 'TECHNICIAN', targetTechnicianIds: null }), read), []);
  assert.equal(reads, 1);
});
test('technician read API uses a consistent snapshot and UI clears revoked threads', () => {
  const route = read('backend/src/app/api/technician/tickets/route.ts');
  for (const term of ['verifyTechnician(req)', 'prisma.$transaction(tx => readTechnicianThread(', 'tx.ticket.findUnique(', 'tx.ticketMessage.findMany(', "isolationLevel: 'RepeatableRead'", 'messages === null', 'status: 404, headers', 'tickets.filter(ticket => canReadTechnicianTicket(ticket, tech.id, mine))', "'Cache-Control': 'private, no-store'"]) assert.ok(route.includes(term), term);
  assert.ok(!route.includes('ticketTargetsTechnician('));
  const page = read('frontend/src/app/technician/(portal)/tickets/page.tsx');
  for (const term of ['if (!isCurrent()) return', 'error instanceof ApiError && [401, 403, 404].includes(error.status)', 'closeDetail();', '++listRequestRef.current', 'error.status === 401 ? [] : prev.filter(ticket => ticket.id !== ticketId)', 'لم تعد لديك صلاحية الوصول إلى هذه التذكرة.']) assert.ok(page.includes(term), term);
});


test('monitor request gate prevents overlapping polls and stale foreground results', () => {
  const gate = createMonitorRequestGate();
  const first = gate.begin();
  assert.equal(gate.begin(true), null);
  const next = gate.begin();
  assert.equal(gate.current(first), false);
  assert.equal(gate.finish(first), false);
  assert.equal(gate.begin(true), null);
  assert.equal(gate.current(next), true);
  assert.equal(gate.finish(next), true);
  const poll = gate.begin(true);
  assert.notEqual(poll, null);
  gate.invalidate();
  assert.equal(gate.current(poll), false);
  assert.equal(gate.finish(poll), false);
  assert.notEqual(gate.begin(true), null);
});
test('technician monitoring preserves polling intervals and displays failed refresh separately', () => {
  for (const [name, route, delay] of [['online','sessions','5000'], ['offline','offline','30000'], ['isolated','isolated','30000']]) {
    const page = read('frontend/src/app/technician/(portal)/' + name + '/page.tsx');
    for (const term of ['createMonitorRequestGate', 'requestGate.begin(isPoll)', 'if (request === null) return', 'requestGate.current(request)', 'requestGate.finish(request)', 'requestGate.invalidate()', 'setLoadError(true)', 'setLoadError(false)', 'role="alert"', 'إعادة المحاولة', '/api/technician/' + route, delay, 'UnreachableNotice']) assert.ok(page.includes(term), name + ': ' + term);
  }
  const badge = read('frontend/src/components/field/ConnectionBadge.tsx');
  for (const term of ["label: 'متصل'", "label: 'غير متصل'", "label: 'غير معروف'", 'STATE_STYLE[state] || STATE_STYLE.unknown', 'بدل اعتبارهم غير متصلين', "'RADIUS'", "'محلي'"]) assert.ok(badge.includes(term), term);
});


test('customer map rejects nonfinite and out-of-range coordinates without losing valid zero', () => {
  for (const pair of [[0,0],[16,49],[-90,180],[90,-180]]) assert.equal(validCustomerCoordinates(...pair), true);
  for (const pair of [[null,49],[16,null],['16',49],[NaN,49],[16,Infinity],[90.01,49],[16,-180.01],[false,0]]) assert.equal(validCustomerCoordinates(...pair), false);
});
test('technician customer list and map use current requests, valid coordinates and explicit truncation', () => {
  const page = read('frontend/src/app/technician/(portal)/customers/page.tsx');
  for (const term of ['listGate.current(request)', 'mapGate.current(request)', 'listGate.finish(request)', 'mapGate.finish(request)', 'listGate.invalidate()', 'mapGate.invalidate()', 'validCustomerCoordinates(c.latitude, c.longitude)', 'mapTruncated', '5000 موقع', 'setListError(true)', 'تعذر تحميل قائمة المشتركين', 'setPage(1); setSearch(', 'setPage(1); setFilterStatus(', 'STATUS_CONFIG[c.status] ?? STATUS_CONFIG.stopped', "map: '1'", 'const LIMIT = 30']) assert.ok(page.includes(term), term);
  const route = read('backend/src/app/api/technician/customers/route.ts');
  for (const term of ['verifyTechnician(req)', "'blocked', 'expired'", 'Number.isSafeInteger(rawPage)', 'Number.isSafeInteger(rawLimit)', 'latitude: { gte: -90, lte: 90 }', 'longitude: { gte: -180, lte: 180 }', "orderBy: { id: 'asc' }", 'take: 5001', 'points.slice(0, 5000)', 'truncated: points.length > 5000', "'Cache-Control': 'private, no-store'", "paymentMap.get(u.id) ?? 'paid'"]) assert.ok(route.includes(term), term);
});


test('detail coordinates support legacy decimals without unsafe coercion', () => {
  assert.deepEqual(parseCustomerCoordinates(' 16.1 ', '+49.2'), { lat: 16.1, lng: 49.2 });
  assert.deepEqual(parseCustomerCoordinates(0, '0'), { lat: 0, lng: 0 });
  for (const pair of [[' ',49],[true,0],['0x10',49],['1e2',49],[91,49],[16,181],[null,0],[NaN,0],[16,Infinity]]) assert.equal(parseCustomerCoordinates(...pair), null);
});
test('field customer chat link preserves international number and encodes draft', () => {
  assert.equal(storedCustomerWhatsAppLink(`+${spacedYE}`, 'أهلًا &؟'), `https://wa.me/${testYE}?text=` + encodeURIComponent('أهلًا &؟'));
  assert.equal(storedCustomerWhatsAppLink(`00${testYE}`), `https://wa.me/${testYE}`);
  for (const phone of [`${testLocal}`,`${testYE}`,`0${testLocal}`,`+${testYE}?text=x`,null]) assert.equal(storedCustomerWhatsAppLink(phone), null);
});
test('customer detail isolates pending location and validates GPS and manual saves', () => {
  const page = read('frontend/src/components/field/CustomerDetailSheet.tsx');
  for (const term of ['key={props.customer.id}', '++gpsGeneration.current', 'request === gpsGeneration.current', 'if (!isCurrent()) return', 'parseCustomerCoordinates(customer.latitude, customer.longitude)', 'validCustomerCoordinates(pos.coords.latitude, pos.coords.longitude)', 'validCustomerCoordinates(pLat, pLng)', 'validCustomerCoordinates(pending.lat, pending.lng)', 'saveLock.current = true', 'await onSaveLocation(pending.lat, pending.lng)', 'if (mounted.current) setPending(null)', 'storedCustomerWhatsAppLink(customer.phone', 'href={whatsappHref}', 'referrerPolicy="no-referrer"', 'enableHighAccuracy: true, timeout: 15000, maximumAge: 0', 'disabled={saving}', 'حفظ الموقع']) assert.ok(page.includes(term), term);
  assert.ok(!page.includes('waLink(customer.phone'));
});


test('monitor counters reject missing, nonfinite, negative and noninteger values without confusing zero with failure', () => {
  const empty = { online: 0, offline: 0, unknown: 0, isolated: 0, active: 0, stopped: 0, total: 0 };
  assert.equal(validMonitorStats(empty), true);
  assert.equal(validMonitorStats({ ...empty, online: 300, total: 400 }), true);
  for (const value of [null, {}, { ...empty, unknown: undefined }, { ...empty, online: -1 }, { ...empty, offline: NaN }, { ...empty, total: Infinity }, { ...empty, active: 1.5 }, { ...empty, online: '0' }]) assert.equal(validMonitorStats(value), false);
});
test('technician monitor keeps freshness and requests searchable pages across all results', () => {
  const page = read('frontend/src/app/technician/(portal)/monitor/page.tsx');
  for (const term of ['requestGate.begin(isPoll)', 'requestGate.current(request)', 'requestGate.finish(request)', 'requestGate.invalidate()', 'validMonitorStats(data.stats)', 'setLoadError(true)', 'setLoadError(false)', 'lastRefresh ? s.value', 'lastRefresh && !loadError', 'setInterval(() => loadData(true), 30000)', "params.set('search', search.trim())", "setPage(1); setSearch", "validMonitorPage(info", "<Pagination", 'آخر تحديث ناجح', 'إعادة المحاولة', 'UnreachableNotice', '[401, 403].includes(error.status)', 'setLastRefresh(null)']) assert.ok(page.includes(term), term);
  const route = read('backend/src/app/api/technician/monitor/route.ts');
  for (const term of ['monitorAccess(req)', 'onlineWhere(q)', "offlineWhere(snap, 'offline')", "offlineWhere(snap, 'unknown')", 'skip: (pagination.page - 1) * q.limit', 'take: q.limit', 'isolatedPagination', "'Cache-Control': 'private, no-store'"]) assert.ok(route.includes(term), term);
});


// These two former GenieACS runtime contracts no longer apply to the no-fiber build.
// Test the actual removal rather than silently ignoring a missing import.
test('removed GenieACS device client and technician screens stay absent', () => {
  for (const path of ['frontend/src/lib/genieacs-field-response.ts', 'frontend/src/app/technician/(portal)/genieacs/page.tsx', 'backend/src/app/api/technician/genieacs/devices/[deviceId]/route.ts']) {
    assert.equal(existsSync(new URL('../../' + path, import.meta.url)), false, path);
  }
});

test('ONT task action input preserves collector cancellation reason and rejects malformed types', () => {
  assert.deepEqual(parseOntTaskAction({ action: 'complete', notes: '  done  ' }), { action: 'complete', notes: 'done' });
  assert.deepEqual(parseOntTaskAction({ action: 'cancel' }), { action: 'cancel', notes: '' });
  assert.equal(parseOntTaskAction({ action: 'cancel', notes: '   ' }, true), null);
  assert.deepEqual(parseOntTaskAction({ action: 'cancel', notes: 'reason' }, true), { action: 'cancel', notes: 'reason' });
  for (const invalid of [null, [], {}, { action: 'remove' }, { action: 'complete', notes: {} }]) assert.equal(parseOntTaskAction(invalid), null);
});
test('ONT conditional transition permits a single winner and rejects a changed assignment', async () => {
  const initial = { id: 'T', username: 'U', status: 'PENDING', assignedTechnicianId: 'A', assignedCollectorId: 'B', updatedAt: new Date(0) };
  let row = { ...initial };
  const run = (status) => finishPendingOntTask(initial, async where => {
    if (!Object.keys(where).every(key => row[key] === where[key])) return { count: 0 };
    row = { ...row, status, updatedAt: new Date(1) };
    return { count: 1 };
  }, async () => row);
  const results = await Promise.all([run('COMPLETED'), run('CANCELLED'), run('COMPLETED')]);
  assert.equal(results.filter(Boolean).length, 1);
  row = { ...initial, assignedTechnicianId: 'C' };
  assert.equal(await run('COMPLETED'), null);
  assert.equal(pendingOntScope(initial).status, 'PENDING');
  assert.equal(await finishPendingOntTask({ ...initial, status: 'COMPLETED' }, async () => { throw Error('unexpected update'); }, async () => row), null);
});
test('removed ONT task routes are not exposed in no-fiber build', () => {
  for (const path of ['technician/ont-removal-tasks/[id]', 'collector/ont-removals/[id]', 'admin/ont-removal-tasks/[id]']) {
    assert.equal(existsSync(new URL('../../backend/src/app/api/' + path + '/route.ts', import.meta.url)), false, path);
  }
  assert.equal(existsSync(new URL('../../frontend/src/app/technician/(portal)/ont-tasks/page.tsx',import.meta.url)),false);
});


test('hotspot three modes use existing same and different voucher credentials without bypass', () => {
  const resolve = runInNewContext(HOTSPOT_CREDENTIAL_SCRIPT + ';resolveHotspotPassword');
  assert.equal(resolve('username-only', '123456', 'ignored').password, '123456');
  assert.equal(resolve('same', '123456', '123456').password, '123456');
  assert.equal(resolve('different', '123456', '987654').password, '987654');
  for (const args of [['same','123456','987654'],['different','123456','123456'],['different','123456',''],['username-only','',''],['invalid','123456','123456']]) assert.ok(resolve(...args).error);
});
test('RouterOS hotspot export includes selected mode, CHAP and safe transport, two themes and no external assets', () => {
  for (const mode of HOTSPOT_LOGIN_MODES) {
    const html = createHotspotLoginHtml(mode, false);
    assert.equal((html.match(/<option /g) || []).length, 1);
    assert.ok(html.includes('value="' + mode + '" selected'));
    for (const term of ['$(link-login-only)', '$(link-orig)', '$(if chap-id)', '/md5.js', "hexMD5('$(chap-id)'+password+'$(chap-challenge)')", "window.location.protocol!=='https:'", "router.action.indexOf('https:')!==0", 'router.submit()', 'data-theme=dark', '#ffffff', '#780c2b', 'dir="rtl"', 'hadramout-hotspot-theme', 'id="login" type="submit" class="glass submit" disabled']) {
      // Pure white is represented by #fff in the compact template.
      assert.ok(term === '#ffffff' ? html.includes('#fff') : html.includes(term), term);
    }
    assert.ok(!/<script[^>]+src="https?:/.test(html));
  }
  assert.equal((createHotspotLoginHtml('same', true).match(/<option /g) || []).length, 3);
  assert.throws(() => createHotspotLoginHtml('invalid'));
  const page = read('frontend/src/app/admin/hotspot/template/page.tsx');
  assert.ok(page.includes('<HotspotLoginExport />'));
  const styles = read('frontend/src/app/globals.css');
  for (const term of ['--color-brand-500: #941538;', '--background: #ffffff;', '--background: #180e13;', '#780c2b', ':root:not(.dark)', '.dark {', '--success: #059669;']) assert.ok(styles.includes(term), term);
});


test('display branding replaces only upstream defaults and preserves customer company identity', () => {
  for (const input of [null, '', ' SALFANET RADIUS ', 'Salfanet-Radius', 'حضرموت رايدوس']) assert.equal(displayCompanyName(input), 'حضرموت راديوس');
  assert.equal(displayCompanyName('شبكة النجم'), 'شبكة النجم');
  assert.equal(displayCompanyName('SALFANET RADIUS East'), 'SALFANET RADIUS East');
  assert.equal(displayCompanyFooter('Powered by SALFANET RADIUS'), 'بدعم من حضرموت راديوس');
  assert.equal(displayCompanyFooter('SALFANET RADIUS بدعم من'), 'بدعم من حضرموت راديوس');
  assert.equal(displayCompanyFooter('حقوق الشبكة محفوظة'), 'حقوق الشبكة محفوظة');
  const date = new Date('2026-12-06T22:30:00Z');
  assert.match(arabicDashboardDate(date, 'Asia/Aden'), /7.*ديسمبر/);
  assert.match(arabicDashboardDate(date, 'UTC'), /6.*ديسمبر/);
});
test('admin screen regression: Arabic branding and theme while preserving authentication and dashboard permissions', () => {
  const login = read('frontend/src/app/admin/login/page.tsx');
  for (const term of ['displayCompanyName(data.company.name)', 'displayCompanyFooter(data.company.footerAdmin)', '<ThemeSwitcher />', 'dir="rtl"', 'lg:hidden ao-gradient-primary', '/api/admin/auth/pre-login', "signIn('credentials'", 'tfaToken', 'tfaCode: cleanCode', 'handleTwoFactorSubmit', 'role="alert"']) assert.ok(login.includes(term), term);
  assert.ok(!login.includes("localStorage.setItem('theme', 'dark')"));
  const page = read('frontend/src/app/admin/page.tsx');
  for (const term of ['إجمالي المشتركين', 'الاتجاهات المالية', 'ملخص الشبكة', 'إجراءات سريعة', 'arabicDashboardDate(now, getCurrentTimezone())', 'quickActions.filter((a) => can(a.perm))', "enabled: can('settings.view')", "toLocaleString('en-US')} ر.ي", 'dailyTrendQuery.refetch()', 'dashboardQuery.isError', 'refetchInterval: 30000']) assert.ok(page.includes(term), term);
  const theme = read('frontend/src/components/ao/index.tsx');
  for (const term of ["mode: 'light', label: 'الوضع النهاري'", "mode: 'dark', label: 'الوضع الليلي'", "mode: 'system', label: 'حسب النظام'", 'setMode(m.mode)']) assert.ok(theme.includes(term), term);
  const root = read('frontend/src/app/layout.tsx');
  assert.ok(root.includes('lang="ar"'));
  assert.ok(root.includes('themeColor: "#941538"'));
});


test('APK center has five unique roles and blocks unsafe build attempts', () => {
  assert.equal(APK_ROLES.length, 5);
  assert.equal(new Set(APK_ROLES).size, 5);
  assert.equal(Object.keys(APK_ROLE_LABELS).length, 5);
  for (const status of ['idle','done','failed','stale']) assert.equal(apkBuildActionAllowed(true, status, false, false), true);
  for (const status of ['building', undefined, 'unknown']) assert.equal(apkBuildActionAllowed(true, status, false, false), false);
  assert.equal(apkBuildActionAllowed(false, 'idle', false, false), false);
  assert.equal(apkBuildActionAllowed(true, 'idle', true, false), false);
  assert.equal(apkBuildActionAllowed(true, 'idle', false, true), false);
  assert.equal(isApkBuildStatus({ status: 'building' }), true);
  for (const bad of [null, {}, { status: 'unknown' }]) assert.equal(isApkBuildStatus(bad), false);
});
test('APK center resumes server builds, distinguishes errors and retains all original endpoints', () => {
  const page = read('frontend/src/app/admin/download-apk/page.tsx');
  assert.equal((page.match(/key: 'collector'/g) || []).length, 1);
  for (const term of ['APK_ROLES.forEach', 'checking.current.has(role)', 'triggering.current.has(role)', "if (data.status === 'building') next.add(role)", 'isApkBuildStatus(data)', 'apkBuildActionAllowed(', 'envQuery.isError ? null', 'تعذر فحص بيئة البناء', 'تعذر التحقق من الحالة الحالية', 'await fetchStatus(role)', 'id="apk-build"', 'id="apk-release"', 'id="apk-push"', '/api/admin/apk/trigger', '/api/admin/apk/status', '/api/admin/apk/file', '/api/admin/apk/release', '/api/admin/apk/source', '/api/admin/push-config', '/api/admin/download-apk']) assert.ok(page.includes(term), term);
});


test('collector dashboard validates requested period and scope before rendering financial figures', async () => {
  const { validCollectorSummary, collectorSummaryKey, collectorPaidPercent } = await import('../src/lib/collector-dashboard-summary.ts');
  const summary = { period: '2026-12', invoice_count: 1, today_count: 0, isolir_count: 0, bill_count: 1, bill_paid_count: 1, unpaid_count: 0, total_amount: 10, cash_amount: 10, transfer_amount: 0, discount_amount: 0, today_amount: 0, bill_amount: 10, bill_paid_amount: 10, unpaid_amount: 0 };
  assert.equal(validCollectorSummary(summary, '2026-12'), true);
  assert.equal(validCollectorSummary(summary, '2026-11'), false);
  for (const bad of [null, {}, {...summary, invoice_count: -1}, {...summary, bill_amount: NaN}, {...summary, cash_amount: '10'}, {...summary, today_count: 1.5}]) assert.equal(validCollectorSummary(bad, '2026-12'), false);
  assert.notEqual(collectorSummaryKey('2026-12','A','B'), collectorSummaryKey('2026-12','B','A'));
  assert.equal(collectorPaidPercent(5,10), 50);
  assert.equal(collectorPaidPercent(11,10), 100);
  assert.equal(collectorPaidPercent(-1,10), 0);
  const page = read('frontend/src/app/collector/(portal)/dashboard/page.tsx');
  for (const term of ['gate.current(request)', 'gate.finish(request)', 'gate.invalidate()', 'result?.key === key', 'failure?.key === key', 'validCollectorSummary(res.summary, period)', 'ملخص التحصيل', 'ar-YE-u-nu-latn-ca-gregory', 'fmtRp(s.total_amount)', 'scopeQuery(scope)', '/api/collector/dashboard?period=']) assert.ok(page.includes(term), term);
  const filter = read('frontend/src/components/collector/ScopeFilter.tsx');
  for (const term of ['جميع المناطق','جميع الراوترات/NAS','إعادة المحاولة','/api/collector/auth/session','onChange({ ...value, areaId: e.target.value })','onChange({ ...value, routerId: e.target.value })']) assert.ok(filter.includes(term), term);
});


test('explicit open speed removes rate attributes and clears RouterOS limit without changing other replies', () => {
  assert.equal(parseHotspotSpeed('open', ''), '');
  assert.equal(parseHotspotSpeed('open', undefined), '');
  assert.equal(parseHotspotSpeed('open', '50M/20M'), null);
  assert.equal(parseHotspotSpeed(undefined, ''), null);
  assert.equal(parseHotspotSpeed('limited', ''), null);
  assert.equal(parseHotspotSpeed('limited', '0M/20M'), null);
  assert.equal(parseHotspotSpeed('limited', '50M/20M 100M/40M 40M/10M 8'), '50M/20M 100M/40M 40M/10M 8');
  assert.equal(parseHotspotSpeed(undefined, '50M/20M'), '50M/20M');
  assert.deepEqual(hotspotRateReply('group', ''), []);
  assert.deepEqual(hotspotRateReply('group', '50M/20M'), [{ groupname: 'group', attribute: 'Mikrotik-Rate-Limit', op: ':=', value: '50M/20M' }]);
  assert.equal(hotspotRateCommand(''), '=rate-limit=');
  assert.equal(hotspotRateCommand('50M/20M'), '=rate-limit=50M/20M');
  assert.equal(hotspotVoucherGroup('Plan 1', 'abc'), 'hotspot-plan1-abc');
});
test('hotspot rate policy is wired through profile save, existing vouchers, bulk creation and router updates', () => {
  const api = read('backend/src/app/api/hotspot/profiles/route.ts');
  for (const term of ['parseHotspotSpeed(speedMode, requestedSpeed)', 'speed === null', 'syncExistingHotspotVoucherRates(profile.id, previous.name)', 'syncWarnings', "requirePermission('hotspot.manage')"]) assert.ok(api.includes(term), term);
  const radius = read('backend/src/server/services/radius/hotspot-sync.service.ts');
  for (const term of ['hotspotRateReply(groupName, profile.speed)', 'hotspotRateReply(uniqueGroupName, voucher.profile.speed)', 'if (otherHotspot || otherPppoe)', "attribute: 'Mikrotik-Rate-Limit'", 'foreign.has(group)', 'current.speed !== profile.speed', 'hotspotRateReply(group, current.speed)', 'Session-Timeout', 'Cleartext-Password']) assert.ok(radius.includes(term), term);
  assert.ok(read('backend/src/server/services/hotspot.service.ts').includes('...hotspotRateReply(uniqueGroup, profile.speed)'));
  assert.equal((read('backend/src/server/services/mikrotik/hotspot-profile.service.ts').match(/hotspotRateCommand\(params.speed\)/g) || []).length, 3);
  const page = read('frontend/src/app/admin/hotspot/profile/page.tsx');
  for (const term of ["if (speedMode === 'open') return ''", "speedMode === 'limited' &&", 'سرعة مفتوحة', 'سرعة محددة', 'speed: buildHotspotSpeed()', 'usageQuota: usageQuotaBytes', 'usageDuration: usageDurationMinutes', 'syncWarnings', "profile.speed.trim() || 'مفتوحة'"]) assert.ok(page.includes(term), term);
});

test('collector history and proofs retain API meanings and reject stale or malformed data', async () => {
 const {formatCollectionMonth,collectionPaymentMethod,proofStatusDisplay,validCollectionHistory,validCollectorProofs}=await import('../src/lib/collector-history-display.ts');
 assert.equal(formatCollectionMonth('2026-12'),'ديسمبر 2026');
 for(const bad of ['2026-00','2026-13','unknown','garbage'])assert.equal(formatCollectionMonth(bad),'—');
 assert.equal(collectionPaymentMethod(null).label,'نقدًا');
 assert.equal(collectionPaymentMethod('online').label,'تحويل');
 assert.equal(collectionPaymentMethod('discount').label,'خصم');
 assert.equal(collectionPaymentMethod('__proto__').label,'طريقة أخرى');
 assert.equal(proofStatusDisplay('other').tone,'slate');
 const monthly={month:'2026-12',total_count:1,total_amount:100,cash_amount:100,transfer_amount:0};
 const row={id:'r',invoiceNumber:'INV',amount:100,paymentMethod:null,paidAt:null,customerName:null,customerUsername:'u',customerId:'',phone:'',profileName:'',areaName:'',address:''};
 const history={total_count:1,total_amount:100,monthly:[monthly],recent:[row]};
 assert.equal(validCollectionHistory(history),true);
 for(const bad of [null,{...history,total_amount:'100'},{...history,monthly:[{...monthly,cash_amount:NaN}]},{...history,recent:[{...row,amount:'100'}]}])assert.equal(validCollectionHistory(bad),false);
 const proof={id:'p',invoice_id:'r',invoice_number:'INV',amount:100,status:'pending',reject_reason:null,reviewed_at:null,proof_image:'/uploads/example.png',submitted_at:'2026-12-07',fullname:'Fixture',username:'u',phone:'',customerId:'',profileName:'',profilePrice:0,areaName:'',address:'',is_my_upload:true};
 assert.equal(validCollectorProofs([proof],'pending'),true);
 assert.equal(validCollectorProofs([proof],'approved'),false);
 assert.equal(validCollectorProofs([{...proof,proof_image:null}],'pending'),false);
 for(const path of ['my-collections','proofs']){
   const page=read('frontend/src/app/collector/(portal)/'+path+'/page.tsx');
   for(const term of ['gate.current(request)','gate.finish(request)','gate.invalidate()', "cache: 'no-store'",'dir="rtl"'])assert.ok(page.includes(term),term);
 }
 const page=read('frontend/src/app/collector/(portal)/proofs/page.tsx');
 for(const term of ['result?.filter === filter','failure?.filter === filter','setViewImage(null)','validCollectorProofs(data.proofs, filter)','/api/collector/proofs?filter='])assert.ok(page.includes(term),term);
 const payment=read('frontend/src/components/collector/PaymentList.tsx');
 assert.ok(payment.includes('collectionPaymentMethod(m)'));
});

test('collector settlements validate exact date and period without recalculating amounts', async () => {
 const {validCalendarDay,validSettlementDay,validSettlementRange,formatSettlementDay,formatSettlementInstant}=await import('../src/lib/collector-settlements-display.ts');
 assert.equal(validCalendarDay('2024-02-29'),true);
 for(const d of ['2026-02-29','2026-13-01','2026-12-32','','2026-1-1'])assert.equal(validCalendarDay(d),false);
 const summary={invoice_count:1,total_amount:100,cash_amount:0,transfer_amount:0,discount_amount:100};
 const invoice={id:'i',invoiceNumber:'INV',amount:100,paymentMethod:'discount',customerName:null,customerUsername:'u',paidAt:'2026-12-07T21:01:00Z'};
 const daily={date:'2026-12-08',summary,invoices:[invoice],confirmation:null};
 assert.equal(validSettlementDay(daily,'2026-12-08'),true);
 assert.equal(validSettlementDay(daily,'2026-12-07'),false);
 assert.equal(validSettlementDay({...daily,summary:{...summary,total_amount:'100'}},daily.date),false);
 assert.equal(validSettlementDay({...daily,invoices:[{...invoice,amount:NaN}]},daily.date),false);
 const row={date:daily.date,invoice_count:1,total_amount:100,cash_amount:0,transfer_amount:0,confirmed_by:null,confirmed_at:null};
 assert.equal(validSettlementRange({rows:[row]},'2026-12-01','2026-12-08'),true);
 assert.equal(validSettlementRange({rows:[row,row]},'2026-12-01','2026-12-08'),false);
 assert.equal(validSettlementRange({rows:[row]},'2026-12-01','2026-12-07'),false);
 assert.equal(validSettlementRange({rows:[]},'2026-12-08','2026-12-01'),false);
 assert.match(formatSettlementDay('2026-12-08'),/8/);
 assert.match(formatSettlementInstant(invoice.paidAt,'Asia/Aden'),/8/);
 const page=read('frontend/src/app/collector/(portal)/settlements/page.tsx');
 for(const term of ['dailyGate.current(request)','rangeGate.current(request)','detailGate.current(request)','daily?.key === date','range?.key === rangeKey','detail?.key === detailKey','resetDetail()','todayWIBStr()',"cache: 'no-store'",'validSettlementDay(res, d)','validSettlementRange(res, dateFrom, dateTo)','dir="rtl"'])assert.ok(page.includes(term),term);
 assert.ok(!page.includes('detailCache'));
});

test('collector settlement API rejects malformed, repeated and reversed dates before querying', async () => {
  const {validSettlementCalendarDay,readSettlementDay,readSettlementRange}=await import('../../backend/src/server/collector-settlement-dates.ts');
  const {validCalendarDay}=await import('../src/lib/collector-settlements-display.ts');
  for (const value of ['2024-02-29','2026-02-29','2026-12-07','2026-12-32','2026-1-1','2026-12-07T00:00:00Z','',null,42]) {
    assert.equal(validSettlementCalendarDay(value),validCalendarDay(value));
  }
  const q=s=>new URLSearchParams(s);
  assert.deepEqual(readSettlementDay(q('')),{ok:true,day:null});
  assert.deepEqual(readSettlementDay(q('date=2026-12-07')),{ok:true,day:'2026-12-07'});
  for (const bad of ['date=','date=2026-02-29','date=2026-12-07&date=2026-12-08','date=2026-12-07T00%3A00%3A00Z']) assert.deepEqual(readSettlementDay(q(bad)),{ok:false});
  assert.deepEqual(readSettlementRange(q('date_from=2026-12-07&date_to=2026-12-07')),{dateFrom:'2026-12-07',dateTo:'2026-12-07'});
  for (const bad of ['','date_from=2026-12-07','date_from=2026-12-08&date_to=2026-12-07','date_from=2026-12-07&date_from=2026-12-08&date_to=2026-12-09','date_from=2026-02-29&date_to=2026-03-01']) assert.equal(readSettlementRange(q(bad)),null);
  const day=read('backend/src/app/api/collector/my-settlements/route.ts');
  const range=read('backend/src/app/api/collector/my-settlements/range/route.ts');
  for(const route of [day,range]) {
    assert.ok(route.indexOf('await verifyCollector(req)')<route.indexOf('await prisma.invoice.findMany'));
    assert.ok(route.includes('paidById: collector.id'));
    assert.ok(route.includes("'Cache-Control': 'private, no-store'"));
  }
  assert.ok(day.indexOf('if (!requested.ok)')<day.indexOf('await prisma.invoice.findMany'));
  assert.ok(day.indexOf('await refreshTimezoneFromDB()')<day.indexOf('requested.day ?? todayWIBStr()'));
  assert.ok(range.indexOf('if (!period)')<range.indexOf('await prisma.invoice.findMany'));
});


test('Suwayri default tracking location, Arabic admin labels and compatible voucher generation mode', async () => {
 const {SUWAYRI_CENTER,SUWAYRI_ZOOM}=await import('../src/lib/tracking-default-map.ts');
 assert.deepEqual(SUWAYRI_CENTER,[15.979722,49.02]); assert.equal(SUWAYRI_ZOOM,15);
 const {normalizeVoucherCreationMode}=await import('../../backend/src/lib/voucher-creation-mode.ts');
 assert.equal(normalizeVoucherCreationMode('same'),'same');
 assert.equal(normalizeVoucherCreationMode('username-only'),'username_only');
 assert.equal(normalizeVoucherCreationMode('different'),'different');
 for(const bad of [null,'',{},'none','__proto__'])assert.equal(normalizeVoucherCreationMode(bad),null);
 const map=read('frontend/src/components/kepegawaian/TrackingMap.tsx');
 assert.ok(map.includes('center={SUWAYRI_CENTER} zoom={SUWAYRI_ZOOM}'));
 assert.ok(map.includes('<Fit points={fitPoints} />'));
 const track=read('frontend/src/app/admin/kepegawaian/pelacakan/page.tsx');
 assert.ok(track.includes('!window.isSecureContext')); assert.ok(track.includes('تتبع الموظفين'));
 const voucher=read('frontend/src/app/admin/hotspot/voucher/page.tsx');
 for(const mode of ['username-only','same','different'])assert.ok(voucher.includes('value="'+mode+'"'));
 const service=read('backend/src/server/services/hotspot.service.ts');
 assert.ok(service.includes('normalizeVoucherCreationMode(requestedVoucherType)'));
 assert.ok(service.includes("const pwd = v.password || v.code;"));
 const summary=read('frontend/src/app/admin/hotspot/rekap-voucher/page.tsx');
 assert.ok(summary.includes('بحث بالدفعة أو الموزع أو الباقة'));assert.ok(summary.includes('if (!res.ok)'));
 const radius=read('frontend/src/app/admin/freeradius/status/page.tsx');
 assert.ok(radius.includes('if (statusError || !status)'));
});

test('visual voucher editor physical geometry and bounded local image preview', async()=>{
 const {normalizeCardSize,constrainElement,moveCardElement,sampleCardElement,acceptableCardImage,cardImageDimensionsAllowed}=await import('../src/lib/voucher-visual-layout.ts');
 const size={width:60,height:35};
 assert.deepEqual(normalizeCardSize({width:NaN,height:999}),{width:60,height:297});
 const e=sampleCardElement('username','fixture',size);
 assert.equal(e.text,'USER1234');
 const moved=moveCardElement(e,size,100,50,600,350);
 assert.equal(moved.x,13);assert.equal(moved.y,8);
 const outside=moveCardElement(e,size,10000,10000,600,350);
 assert.equal(outside.x+outside.width,60);assert.equal(outside.y+outside.height,35);
 assert.equal(constrainElement({...e,color:'url(x)',fontPt:NaN,x:-5},size).color,'#000000');
 assert.equal(acceptableCardImage({type:'image/png',size:1024}),true);
 assert.equal(acceptableCardImage({type:'image/svg+xml',size:1024}),false);
 assert.equal(acceptableCardImage({type:'image/png',size:5242881}),false);
 assert.equal(cardImageDimensionsAllowed(4000,4000),true);
 assert.equal(cardImageDimensionsAllowed(8192,8192),false);
 const page=read('frontend/src/app/admin/hotspot/template/page.tsx');
 assert.ok(page.includes('<VoucherVisualEditor onValidateDesign='));
 const editor=read('frontend/src/components/hotspot/VoucherVisualEditor.tsx');
 for(const term of ['URL.createObjectURL(file)','URL.revokeObjectURL','probe.decode()','imageGeneration.current','setPointerCapture','moveCardElement','onPointerCancel','onLostPointerCapture','dir="rtl"','واحفظها مركزيًا على الخادم'])assert.ok(editor.includes(term),term);
 assert.ok(!editor.includes('apiAdmin('));assert.ok(!editor.includes('dangerouslySetInnerHTML'));
});


test('visual voucher preview reflects three login modes without modifying existing templates',()=>{
 const editor=read('frontend/src/components/hotspot/VoucherVisualEditor.tsx');
 for(const term of ['value="username-only"','value="same"','value="different"',"previewMode !== 'username-only' || e.field !== 'password'","item.field === 'password' && previewMode === 'same' ? 'USER1234' : item.text"])assert.ok(editor.includes(term),term);
 const page=read('frontend/src/app/admin/hotspot/template/page.tsx');
 assert.ok(page.includes('القوالب الجاهزة'));assert.ok(page.includes('اختر نموذجًا جاهزًا'));
});


test('reference hotspot pages keep existing actions and expose mobile table/card views',()=>{
 const profile=read('frontend/src/app/admin/hotspot/profile/page.tsx');
 const voucher=read('frontend/src/app/admin/hotspot/voucher/page.tsx');
 for(const page of [profile,voucher])for(const term of ["useState<HotspotView>('table')","hidden={view!=='cards'}","hidden={view!=='table'}","<HotspotDisplayMode value={view} onChange={setView}","dir=\"rtl\""])assert.ok(page.includes(term),term);
 for(const term of ['إدارة الباقات ({profiles.length})','/admin/hotspot/template#voucher-visual-editor','handleSyncAll','handleEdit(profile)','formatDuration(profile.usageDuration, profile.usageDurationUnit)'])assert.ok(profile.includes(term),term);
 for(const term of ['إدارة المستخدمين والكروت','إضافة مستخدم واحد','إضافة مجموعة','handleGenerate','handleSelectAll','colSpan={13}','(currentPage-1)*pageSize+index+1',"v.voucherType === 'different'","/admin/sessions/hotspot"])assert.ok(voucher.includes(term),term);
 assert.equal((voucher.match(/<TableHead /g) || []).length,13);
 assert.doesNotMatch(voucher,/\bv\.router\.shortname|\bv\.batchCode/);
 assert.ok(voucher.includes('v.router.name') && voucher.includes('createdOn: filterCreatedOn'));
 const editor=read('frontend/src/components/hotspot/VoucherVisualEditor.tsx');assert.ok(editor.includes('id="voucher-visual-editor"'));assert.ok(editor.includes("window.location.hash === '#voucher-visual-editor'"));
 const mode=read('frontend/src/components/hotspot/HotspotDisplayMode.tsx');assert.ok(mode.includes('aria-pressed'));assert.ok(mode.includes('بطاقات'));assert.ok(mode.includes('جدول'));
 const agent=read('frontend/src/app/admin/hotspot/agent/page.tsx');assert.ok(agent.includes('إدارة الموزعين'));assert.ok(agent.includes('/admin/hotspot/agent-report'));
});


test('reference layout uses real card statistics and primary package columns in matching order',()=>{
 const v=read('frontend/src/app/admin/hotspot/voucher/page.tsx');
 assert.ok(v.includes('البحث والتصفية وإدارة كروت الهوتسبوت</p>'));
 assert.ok(v.indexOf('{/* Stats */}')<v.indexOf('إدارة المستخدمين والكروت'));
 assert.ok(v.includes('إجمالي كروت الهوتسبوت'));assert.ok(v.includes('استيراد CSV'));
 const p=read('frontend/src/app/admin/hotspot/profile/page.tsx');
 const header=p.slice(p.indexOf('<thead'),p.indexOf('</thead>'));
 const columns=['السعر',"t('hotspot.validity')",'الوقت الكلي المسموح','حصة البيانات',"t('hotspot.speed')"];
 assert.ok(columns.every((c,i)=>header.includes(c)&&(!i||header.indexOf(c)>header.indexOf(columns[i-1]))));
 const table=p.slice(p.indexOf('<tbody'),p.indexOf('</tbody>'));
 const fields=['formatCurrency(profile.sellingPrice)','formatValidity(profile.validityValue','formatDuration(profile.usageDuration','formatQuota(profile.usageQuota)','profile.speed.trim()'];
 assert.ok(fields.every((c,i)=>table.includes(c)&&(!i||table.indexOf(c)>table.indexOf(fields[i-1]))));
 assert.ok(read('.github/workflows/check-web.yml').includes('node frontend/scripts/check-source-syntax.mjs'));
});


test('admin payment proofs validate the exact filter and employee page retains roles', async()=>{
 const {validAdminPaymentProofs}=await import('../src/lib/admin-payment-proof-display.ts');
 const row={id:'p',invoice_id:'i',invoice_number:'INV',amount:500,status:'pending',reject_reason:null,reviewed_at:null,proof_image:'/uploads/p.png',submitted_at:'2026-12-08',fullname:'Fixture',username:'u',phone:'',collector_name:'',collector_username:''};
 assert.equal(validAdminPaymentProofs([row],'pending'),true);
 assert.equal(validAdminPaymentProofs([],'approved'),true);
 for(const bad of [null,[row,row],[{...row,amount:'500'}],[{...row,status:'approved'}],[{...row,collector_name:null}]])assert.equal(validAdminPaymentProofs(bad,'pending'),false);
 const page=read('frontend/src/app/admin/payment-proofs/page.tsx');
 for(const term of ['gate.current(request)','gate.invalidate()','result?.filter === filter','actionLock.current','response?.success !== true','await fetchProofs(filter)','مراجعة إثباتات التحويل','لا يمكن التأكد من حالة القائمة'])assert.ok(page.includes(term),term);
 const employees=read('frontend/src/app/admin/kepegawaian/karyawan/page.tsx');
 for(const term of ['إدارة الموظفين','PERMISSIONS.ATTENDANCE_MANAGE','TECHNICIAN','COLLECTOR','OFFICE','loadError ? null','خلال الوردية فقط'])assert.ok(employees.includes(term),term);
});


test('agent report preserves calendar key and removed OLT alerts stay absent', async()=>{
 const {formatSettlementDay}=await import('../src/lib/collector-settlements-display.ts');
 assert.match(formatSettlementDay('2026-12-08'),/8/);
 assert.equal(new Date('2026-12-08T00:00:00+03:00').getUTCDate(),7);
 const api=read('backend/src/app/api/hotspot/agent-report/route.ts');
 assert.ok(api.includes('periodKey = dateStr'));assert.ok(api.includes('periodKey = monthStr'));assert.ok(api.includes('await refreshTimezoneFromDB()'));assert.ok(api.includes('validSettlementCalendarDay(dateStr)'));assert.ok(!api.includes('parseDateAsWIB(dateStr)'));
 const page=read('frontend/src/app/admin/hotspot/agent-report/page.tsx');
 for(const term of ['reportData?.periodKey === periodKey','formatSettlementDay(dateValue)','تقارير الموزعين','loadError || (!isLoading && !matchesPeriod)'])assert.ok(page.includes(term),term);
 assert.equal(existsSync(new URL('../../frontend/src/app/admin/olt/alerts/page.tsx',import.meta.url)),false);
});


test('Arabic cron display covers every registered job and preserves technical schedule values', async()=>{
 const {cronJobName,cronJobDescription,cronScheduleLabel}=await import('../src/lib/cron-display-ar.ts');
 const source=read('backend/src/server/cron/jobs.ts');
 const definitions=[...source.matchAll(/\{ type: '([^']+)',\s*name: '([^']+)',\s*description: '([^']+)',\s*defaultSchedule: '([^']+)',\s*defaultScheduleLabel: '([^']+)'/g)];
 assert.ok(definitions.length>=28);
 for(const [,type,name,description,,label] of definitions){
   assert.notEqual(cronJobName(type,name),name,type);
   assert.match(cronJobDescription(type,description),/[\u0600-\u06ff]/,type);
   assert.match(cronJobName(type,name),/[\u0600-\u06ff]/);
   assert.match(cronScheduleLabel(label),/[\u0600-\u06ff]/,label);
 }
 assert.equal(cronScheduleLabel('*/5 * * * *'),'*/5 * * * *');
 assert.equal(cronJobName('__proto__','unknown'),'unknown');
 assert.equal(cronJobDescription('future_job','raw description'),'raw description');
 const page=read('frontend/src/app/admin/settings/cron/page.tsx');
 for(const term of ['الحالة والتشغيل','جدولة المهام','سجل التنفيذ','cronJobName(job.type, job.name)','cronJobDescription(job.type, job.description)','cronScheduleLabel(job.scheduleLabel)','dir="ltr"','JSON.stringify({ jobType, schedule, enabled })','type: jobType','duration !== null'])assert.ok(page.includes(term),term);
 const layout=read('frontend/src/app/admin/AdminClientLayout.tsx');
 for(const term of ['dir="rtl"','fixed top-0 right-0','translate-x-full lg:translate-x-0','lg:pr-[76px]','lg:pr-[264px]'])assert.ok(layout.includes(term),term);
});


test('Starlink inventory validates records and only allows operator-approved private endpoints',async()=>{
 const {parseTerminal,approvedStarlinkEndpoint}=await import('../../backend/src/lib/network/starlink-inventory.ts');
 const data={name:'صحن 1',site:'الموقع الأول',kitNumber:'KIT123',endpointKey:'wan1',latitude:15.8,longitude:48.8,notes:null};
 assert.deepEqual(parseTerminal(data),data);
 for(const bad of [{...data,name:''},{...data,latitude:91},{...data,longitude:null},{...data,endpointKey:'http://example.com'},{...data,password:'secret'},{...data,site:123}])assert.throws(()=>parseTerminal(bad));
 assert.equal(approvedStarlinkEndpoint('wan1','{"wan1":"192.168.100.1"}'),'192.168.100.1');
 for(const host of ['127.0.0.1','169.254.169.254','8.8.8.8','example.com','192.168.100.1:9200','::1'])assert.equal(approvedStarlinkEndpoint('wan1',JSON.stringify({wan1:host})),null);
 assert.equal(approvedStarlinkEndpoint('toString','{}'),null);
 assert.equal(approvedStarlinkEndpoint('wan2','{"wan1":"192.168.100.1"}'),null);
 assert.equal(approvedStarlinkEndpoint('wan1','{"wan1":"192.168.100.1","wan2":"192.168.100.1"}'),null);
 const api=read('backend/src/app/api/network/starlink/route.ts');
 for(const term of ["requirePermission('network.view')","requirePermission('network.edit')",'approvedStarlinkEndpoint(terminal.endpointKey)','connect({host,port:9200})','activeProbes.size >= 4',"'port-reachable'","'port-unreachable'"])assert.ok(api.includes(term),term);
 const layout=read('frontend/src/app/admin/AdminClientLayout.tsx');
 assert.ok(layout.includes("href: '/admin/network/starlink'"));
 assert.ok(!layout.includes("titleKey: 'nav.fiberManagement'"));
 const schema=read('backend/prisma/schema.prisma');
 assert.ok(schema.includes('model starlinkTerminal {'));assert.ok(schema.includes('model fiber_cables {'));
 const page=read('frontend/src/app/admin/network/starlink/page.tsx');
 assert.ok(page.includes("الموقع المسجل يدوي وليس تتبع GPS حياً"));
 assert.ok(page.includes('https://www.starlink.com/account'));
});


test('Starlink diagnostics stays read-only and identity-gated',()=>{
 const api=read('backend/src/app/api/network/starlink/route.ts');
 const helper=read('backend/src/lib/network/starlink-diagnostics.ts');
 const ui=read('frontend/src/app/admin/network/starlink/page.tsx');
 for(const term of ["requirePermission('network.edit')",'approvedStarlinkEndpoint(terminal.endpointKey)','expectedStarlinkIdentity(terminal.endpointKey)','readStarlinkDiagnostics(host,expected)','activeProbes.size >= 4'])assert.ok(api.includes(term),term);
 for(const term of ["dish.id!==expected","'identity-mismatch'","'getDiagnostics'".replaceAll("'",""),"timeout:5000","maxBuffer:64*1024","'/usr/local/bin/grpcurl'"])assert.ok(helper.includes(term),term);
 assert.ok(ui.includes('قراءة التشخيص'));assert.ok(ui.includes("state==='diagnostics-verified'"));
});


test('Arabic locale covers every original dictionary key and guards translated settings and update states',()=>{
 const ar=JSON.parse(read('frontend/src/locales/ar.json'));
 const id=JSON.parse(read('frontend/src/locales/id.json'));
 function visit(a,b,path=''){
   for(const [key,value] of Object.entries(b)){
     const next=path+key;
     assert.ok(Object.hasOwn(a,key),next);
     if(typeof value==='string')assert.equal(typeof a[key],'string',next);
     else if(value&&typeof value==='object'&&!Array.isArray(value))visit(a[key],value,next+'.');
   }
 }
 visit(ar,id);
 // The saved templates and API identifiers stay independent of translated display labels.
 const isolation=read('frontend/src/app/admin/settings/isolation/templates/page.tsx');
 const wa=read('frontend/src/app/admin/whatsapp/templates/page.tsx');
 assert.match(isolation,/key: 'companyName', desc: 'اسم الشركة'/);
 assert.match(isolation,/message: editingTemplate.message/);
 assert.match(wa,/title: 'تأكيد التسجيل'/);
 assert.match(wa,/title: 'الترحيب بالمشترك الجديد'/);
 assert.doesNotMatch(wa,/description: 'Dikirim/);
 const panel=read('frontend/src/components/admin/ServerUpdatePanel.tsx');
 assert.ok(panel.includes('أحدث تعديل في main'));
 assert.ok(panel.includes('archiveSha256:confirmed.archiveSha256'));
 assert.ok(panel.includes('disabled={busy||!allowed}'));
 const apps=read('frontend/src/app/admin/download-apk/page.tsx');
 for(const term of ['sourceQuery.data?.success === true','result.source !== next','refreshed.data?.source !== next','source === null','لم يتم التحقق من مصدر التحديث'])assert.ok(apps.includes(term),term);
});


test('voucher list errors cannot masquerade as empty inventory; daylight styling stays admin-only',()=>{
 const service=read('backend/src/server/services/hotspot.service.ts');
 const list=service.slice(service.indexOf('export async function listVouchers'),service.indexOf('// ─── Generate'));
 assert.ok(list.includes('voucherRows(tx, selection, limit,'));
 const filters=read('backend/src/server/services/voucher-list-filters.ts');
 assert.ok(filters.includes('return rows.map(mapVoucherListRow);'));
 assert.ok(filters.includes('v.snapshot_selling_price as'));
 const page=read('frontend/src/app/admin/hotspot/voucher/page.tsx');
 for(const term of ['تعذر تحميل قائمة الكروت','هذا لا يعني عدم وجود كروت','عرض جميع الكروت','setFilterBatch(lastBatchCode)','voucherData?.stats','refetchVouchers()'])assert.ok(page.includes(term),term);
 assert.ok(!page.includes('setStats(data.stats'));
 const css=read('frontend/src/app/globals.css');
 assert.ok(css.includes(':root:not(.dark) .hadramout-admin .ao-card'));
 assert.ok(css.includes(':root:not(.dark) .hadramout-admin .ao-stat'));
 const db=read('frontend/src/app/admin/settings/database/page.tsx');
 assert.ok(db.includes('href="/admin/system"'));
 assert.ok(db.includes('رفع حزمة إصدار من الجهاز لم يُفعّل بعد'));
 const charts=read('frontend/src/components/charts/RechartsComponents.tsx');
 for(const term of ['لا توجد بيانات متاحة','الإيرادات','المصروفات'])assert.ok(charts.includes(term),term);
});


test('RadCheck never invents records or acknowledges mock writes',()=>{
 const api=read('backend/src/app/api/freeradius/radcheck/route.ts');
 for(const term of ["requirePermission('settings.view')","requirePermission('settings.edit')",'prisma.radcheck.findMany','prisma.radcheck.count','prisma.radcheck.create','prisma.radcheck.delete','status:503'])assert.ok(api.includes(term),term);
 assert.doesNotMatch(api,/mock_user|Mock Created|Mock Deleted|returning mock data/);
 const page=read('frontend/src/app/admin/freeradius/radcheck/page.tsx');
 for(const term of ['تعذر تحميل سجلات المصادقة','إعادة المحاولة','result?.success !== true','>السمة<','>المعرّف<','<bdi dir="ltr">{item.attribute}</bdi>','setPage(1)'])assert.ok(page.includes(term),term);
});


test('image design contract is identical in browser and server; validation is not storage',()=>{
 assert.equal(read('backend/src/lib/voucher-design-file.ts'),read('frontend/src/lib/voucher-design-file.ts'));
 const route=read('backend/src/app/api/voucher-designs/validate/route.ts');
 for(const term of ["requirePermission('hotspot.manage')",'MAX_DESIGN_BYTES','active>=2','readBoundedDesign(request)','validateVoucherDesign(raw)'])assert.ok(route.includes(term),term);
 assert.doesNotMatch(route,/prisma\.|writeFile|createWriteStream/);
 const page=read('frontend/src/app/admin/hotspot/template/page.tsx');
 assert.ok(page.includes('/api/voucher-designs/validate'));
 assert.ok(page.includes("useAdminPermissions().includes('hotspot.manage')"));
 const editor=read('frontend/src/components/hotspot/VoucherVisualEditor.tsx');
 assert.ok(editor.includes('تم حفظ القالب على الخادم وربطه بالباقات بنجاح.'));
 assert.ok(editor.includes('/api/voucher-templates')); 
});


test('Fixed bilingual product brand is independent of optional tenant identity', () => {
  assert.equal(HADRAMOUT_NAME, 'حضرموت راديوس');
  for (const input of [undefined, null, '', '  ', 'SALFANET RADIUS', 'حضرموت رايدوس', 'حضرموت راديوس', 'Hadramout Radius']) assert.equal(displayTenantName(input), '');
  for (const input of ['نجم نت', 'شركة الإنترنت', 'Najm Network', 'شبكة '.repeat(40).trim()]) assert.equal(displayTenantName(input), input);
  const component = read('frontend/src/components/HadramoutBrand.tsx');
  assert.match(component, /data-system-brand="hadramout"/);
  assert.match(component, /Hadramout Radius/);
  assert.match(component, /data-tenant-brand/);
  assert.match(component, /truncate/);
  assert.match(component, /title=\{tenant\}/);
  const surfaces = ["frontend/src/app/admin/AdminClientLayout.tsx","frontend/src/app/admin/settings/company/page.tsx","frontend/src/app/admin/login/page.tsx","frontend/src/app/agent/page.tsx","frontend/src/app/customer/login/page.tsx","frontend/src/app/collector/login/page.tsx","frontend/src/app/technician/login/page.tsx","frontend/src/app/customer/CustomerClientLayout.tsx","frontend/src/app/agent/AgentLayoutClient.tsx","frontend/src/app/collector/CollectorPortalLayout.tsx","frontend/src/app/technician/TechnicianPortalLayout.tsx"];
  for (const path of surfaces) assert.ok(read(path).includes('<HadramoutBrand '), path);
  const company = read('frontend/src/app/admin/settings/company/page.tsx');
  assert.ok(company.includes('اسم الشبكة أو الشركة'));
  assert.ok(company.includes('value={settings.name}'));
});
