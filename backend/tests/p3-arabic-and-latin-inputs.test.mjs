import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const repoRoot = path.resolve(process.cwd());

function read(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
}

test('Root layout sets Arabic lang="ar" and dir="rtl" by default', () => {
  const layout = read('frontend/src/app/layout.tsx');
  assert.match(layout, /<html\s+lang="ar"\s+dir="rtl"/);
});

test('ClientProviders dynamically syncs html lang and dir with locale', () => {
  const providers = read('frontend/src/components/client-providers.tsx');
  assert.match(providers, /html\.dir\s*=\s*isRtl\s*\?\s*'rtl'\s*:\s*'ltr'/);
  assert.match(providers, /html\.lang\s*=\s*locale/);
});

test('Global CSS forces LTR direction on technical and English input fields inside RTL pages', () => {
  const css = read('frontend/src/app/globals.css');
  assert.match(css, /\[dir="rtl"\]\s+input\[dir="ltr"\]/);
  assert.match(css, /direction:\s*ltr;/);
});

test('latin-input helper preserves English letters and digits while normalizing Arabic-Indic numerals', () => {
  const helper = read('frontend/src/lib/latin-input.ts');
  assert.match(helper, /export function normalizeLatinDigits/);
  assert.match(helper, /export function sanitizeVoucherPrefix/);
  assert.match(helper, /export function sanitizeBatchCode/);
  assert.match(helper, /export const LTR_ENGLISH_INPUT_PROPS/);
  assert.match(helper, /dir:\s*'ltr'/);
  assert.match(helper, /lang:\s*'en'/);
});

test('Admin voucher creation page uses LTR English inputs and Arabic labels with English examples', () => {
  const voucherPage = read('frontend/src/app/admin/hotspot/voucher/page.tsx');
  assert.match(voucherPage, /import\s+\{[^}]*LTR_ENGLISH_INPUT_PROPS[^}]*\}\s+from\s+'@\/lib\/latin-input'/);
  assert.match(voucherPage, /sanitizeVoucherPrefix\(e\.target\.value/);
  assert.match(voucherPage, /حروف إنجليزية كبيرة \(A-Z\)/);
  assert.match(voucherPage, /أرقام إنجليزية فقط \(1-9\)/);
  assert.doesNotMatch(voucherPage, /Termasuk prefix\. Misal:/);
});

test('Backend hotspot voucher service allows English ASCII prefix/batchCode and normalizes Arabic numerals', () => {
  const svc = read('backend/src/server/services/hotspot.service.ts');
  assert.match(svc, /normalizeArabicNumerals/);
  assert.match(svc, /\/\^\[A-Za-z0-9\._-\]\+\$\//);
  assert.match(svc, /البادئة يجب أن تحتوي على حروف إنجليزية وأرقام فقط/);
});

test('Flutter admin and agent voucher creation screens support Arabic labels and LTR English inputs', () => {
  const adminRes = read('mobile/admin_app/lib/features/resources/hotspot_resources.dart');
  const agentScreen = read('mobile/agent_app/lib/features/vouchers/vouchers_screen.dart');
  assert.match(adminRes, /حروف إنجليزية كبيرة \(ABCD\)/);
  assert.match(adminRes, /أرقام إنجليزية فقط \(1234\)/);
  assert.match(agentScreen, /textDirection:\s*TextDirection\.ltr/);
  assert.match(agentScreen, /البادئة \(اختياري — حروف إنجليزية وأرقام\)/);
});

test('No broken hybrid "لم ada" strings remain in frontend, backend API, or mobile apps', () => {
  const checkFiles = [
    'frontend/src/app/admin/collector-settlements/page.tsx',
    'frontend/src/app/admin/collectors/page.tsx',
    'frontend/src/app/admin/kepegawaian/absensi/page.tsx',
    'mobile/admin_app/lib/core/crud/crud_list_screen.dart',
  ];
  for (const rel of checkFiles) {
    const content = read(rel);
    assert.doesNotMatch(content, /لم ada/, `Hybrid "لم ada" still present in ${rel}`);
  }
});

test('Public PPPoE registration distinguishes unavailable catalog and empty catalog, and rejects nonpublic plans', () => {
  const page = read('frontend/src/app/daftar/page.tsx');
  const route = read('backend/src/app/api/registrations/route.ts');
  const catalog = read('backend/src/app/api/public/profiles/route.ts');
  assert.match(page, /!res\.ok \|\| data\.success !== true \|\| !Array\.isArray\(data\.profiles\)/);
  assert.match(page, /تعذر تحميل باقات الاشتراك/);
  assert.match(page, /لا توجد باقات PPPoE نشطة ومتاحة للتسجيل العام/);
  assert.match(page, /onClick=\{loadProfiles\}/);
  assert.match(page, /res\.ok && data\.success === true/);
  assert.match(route, /where: \{ id: profileId, isActive: true, hiddenFromPublic: false \}/);
  assert.match(catalog, /isActive: true,\s*hiddenFromPublic: false/);
});

test('Registration uses flexible bounded identity digits and Yemen timezone fallback without migrating data', () => {
  const page = read('frontend/src/app/daftar/page.tsx');
  const route = read('backend/src/app/api/registrations/route.ts');
  const company = read('backend/src/app/api/public/company/route.ts');
  assert.match(page, /sanitizeIntegerInput\(e\.target\.value\)\.slice\(0, 20\)/);
  assert.match(page, /maxLength=\{20\}/);
  assert.doesNotMatch(page, /Nomor KTP|16 digit|Pilih Paket|Lokasi GPS/);
  assert.match(route, /رقم الهوية غير صالح/);
  assert.match(company, /timezone: company\?\.timezone \|\| 'Asia\/Aden'/);
  assert.doesNotMatch(company, /Asia\/Jakarta/);
});

test('Registration preserves optional legacy identity values and validates coordinate pairs without dropping zero', () => {
  const route = read('backend/src/app/api/registrations/route.ts');
  const page = read('frontend/src/app/daftar/page.tsx');
  assert.match(route, /idCardNumber != null && idCardNumber !== ''/);
  assert.match(route, /latitude: parsedLatitude,\s*longitude: parsedLongitude/);
  assert.match(route, /Number\.isNaN\(parsedLatitude\)/);
  assert.match(page, /formData\.latitude !== null && formData\.longitude !== null/);
});
