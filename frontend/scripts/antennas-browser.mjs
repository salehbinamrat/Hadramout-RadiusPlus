import { build } from 'esbuild'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { readFileSync } from 'node:fs'
const frontend = path.join(process.argv[2], 'frontend')
const tmp = path.dirname(fileURLToPath(import.meta.url))
const shots = process.argv[3]
// Include the shared tap-target sizing. A desktop mouse at phone width
// otherwise misses the interaction between min-width: 44px and flex shrink.
const touchTargets = readFileSync(path.join(frontend, 'src/app/globals.css'), 'utf8')
  .match(/@media \(hover: none\) and \(pointer: coarse\)\s*\{[\s\S]*?\n\}/g)?.join('\n')
assert.ok(touchTargets, 'Missing touch target rules')
// Reduce the CSS viewport for reflow checks. This does not simulate a device
// or an assistive technology. Keep the guide's two screenshot sizes stable.
const matrix = process.env.ANTENNA_VIEWPORT_MATRIX === 'yes'
const layouts = matrix
  ? [360, 390, 768, 1280, 1440].flatMap((size) =>
      [false, true].flatMap((dark) => [1, 2].map((zoom) => ({ size, dark, zoom }))),
    )
  : [
      { size: 1280, dark: false, zoom: 1 },
      { size: 390, dark: true, zoom: 1 },
      { size: 360, dark: false, zoom: 2 },
    ]
const bundle = await build({
  stdin: {
    contents:
      "import React from 'react';import {createRoot} from 'react-dom/client';import Page from './src/app/admin/antennas/page';createRoot(document.getElementById('root')).render(<Page/>);",
    resolveDir: frontend,
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  jsx: 'automatic',
  platform: 'browser',
  format: 'iife',
  outdir: 'out',
  external: ['@/lib/report-export'],
  define: { 'process.env.NEXT_PUBLIC_API_URL': '""', 'process.env.NEXT_PUBLIC_ANTENNAS_ENABLED': 'undefined' },
  nodePaths: [path.join(tmp, 'node_modules')],
  plugins: [
    {
      name: 'api',
      setup(b) {
        b.onResolve({ filter: /^@\/lib\/api$/ }, () => ({
          path: path.join(frontend, 'src/lib/api/client.ts'),
        }))
        b.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, ({ path: p }) => ({
          path: fileURLToPath(import.meta.resolve(p)),
        }))
      },
    },
  ],
})
const file = (ext) => bundle.outputFiles.find((out) => out.path.endsWith(ext)).text
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
const now = Date.now(),
  sites = ['المكلا', 'سيئون', 'الشحر', 'تريم']
const points = sites.map((site, i) => ({
  id: String(i),
  name: 'محطة ' + site,
  site,
  tower: 'البرج ' + (i + 1),
  sector: 'الشمال',
  network: 'r',
  area: 'a',
  trafficGroup: 'link' + i,
  mac: '02:00:00:00:00:0' + i,
  signal: -58 - i * 6,
  weak: i === 3,
  tx: 5 + i * 0.5,
  rx: 15 - i,
  latency: 1 + i,
  state: 'ONLINE',
  count: 7 + i,
  score: i === 3 ? 70 : 100,
  latitude: 14 + i,
  longitude: 49 + i,
}))
const binding = { fieldSeries: 'a'.repeat(32), fieldLink: 'PtP', mode: 'AP' }
const history = Array.from({ length: 40 }, (_, i) => ({
  ...binding,
  at: now - (39 - i) * 60000,
  radioAt: now - (39 - i) * 60000 - 200,
  signal: -58 - Math.floor(Math.sin(i / 4) * 4),
  ssh: true,
}))
const d = {
  ...points[0],
  address: '10.200.1.6',
  revision: 1,
  routerId: 'r',
  areaId: 'a',
  latest: {
    at: now,
    ssh: true, verifiedWebPort: 443,
    signal: history.at(-1).signal,
    chain0: -59,
    chain1: -62,
    chainDiff: 3,
    ...binding,
    stations: [{ name: 'العميل', mac: points[1].mac, signal: -62 }],
  },
  identity: { model: 'LiteBeam 5AC', firmware: '8.7.22', build: 'fixture' },
  config: { https: true, httpsPort: 443, link: 'PtP', site: sites[0], limits: { weak: -75, recover: -70 }, poll: 60 },
  health: { score: 100, reasons: [] },
}
const grants = [
  'view',
  'monitor',
  'diagnostics',
  'backup',
  'view_stations',
  'schedule',
  'configure', 'firmware', 'reboot', 'restore',
  'update',
  'audit',
  'manage_credentials',
  'create',
  'delete',
]
const base = {
  nodes: [d],
  total: 1,
  overview: points,
  networks: [{ id: 'r', name: 'اختبار' }],
  locations: [{ id: 'a', name: 'مختبر' }],
  active: 1,
  unread: 1,
  failedBackups: 0,
  report: {
    start: new Date(now - 3600000).toISOString(),
    end: now,
    series: [{ at: now, rx: 12, tx: 24, valid: 1, attempts: 1, ambiguous: 0 }],
    outages: [],
  },
  log: [],
  alerts: [],
  heartbeat: new Date().toISOString(),
  fast: true,
}
try {
  for (const { size, dark, zoom } of layouts) {
    const width = size / zoom
    const page = await browser.newPage({
      viewport: { width, height: (size < 400 ? 860 : 980) / zoom },
      hasTouch: size < 768,
      colorScheme: dark ? 'dark' : 'light',
    })
    page.setDefaultTimeout(5000)
    const errors = [],
      sent = []
    let limited = false
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', async (route) => {
      const r = route.request(),
        url = new URL(r.url())
      assert.equal(url.origin, 'http://127.0.0.1')
      if (url.pathname === '/')
        return route.fulfill({
          contentType: 'text/html',
          body:
            '<!doctype html><html dir="rtl" lang="ar"><meta charset="utf-8"><style>@font-face{font-family:Cairo;src:url(/font)}body{margin:12px;font:14px Cairo,sans-serif;background:' +
            (dark ? '#14232f;color:#eef3fa' : '#fff;color:#182939') +
            '}' +
            touchTargets +
            file('.css') +
            '</style><body>بيانات مختبر · عينة مصطنعة لدليل الاستخدام<div id="root"></div><script src="/bundle"></script></body></html>',
        })
      if (url.pathname === '/font')
        return route.fulfill({
          contentType: 'font/ttf',
          body: readFileSync(path.join(frontend, 'public/fonts/Cairo-Regular.ttf')),
        })
      if (url.pathname === '/bundle')
        return route.fulfill({ contentType: 'text/javascript', body: file('.js') })
      if (url.pathname !== '/api/antennas') return route.abort()
      if (r.method() === 'POST') {
        sent.push(r.postDataJSON())
        if (sent.at(-1).action === 'native')
          return route.fulfill({ json: { id: d.id, url: 'https://' + d.address + '/' } })
        return route.fulfill({ json: { id: d.id } })
      }
      return route.fulfill({
        json: {
          ...base,
          grants: limited ? ['view'] : grants,
          ...(url.searchParams.get('notifications') === '1' ? { subscriptions: { external: false, networks: [] } } : {}),
          ...(!limited ? { management: { external: false, policies: [] } } : {}),
          ...(url.searchParams.has('id') ? {
            device: d, history, snapshots: [{ id: 'copy', at: new Date().toISOString() }], overview: []
          } : {}),
        },
      })
    })
    const button = (name) => page.getByRole('button', { name, exact: true }).first()
    const click = async (name) => button(name).click()
    await page.goto('http://127.0.0.1/')
    await button('محطة المكلا').waitFor()
    await page.evaluate(() => document.fonts.ready)
    const checkWidth = async () =>
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    // Page width alone misses labels overflowing shrunken flex items.
    // Check actual rendered text at both ends of each RTL strip.
    const checkNav = async (name) => {
      const bar = page.getByRole('navigation', { name, exact: true })
      await bar.waitFor()
      for (const scale of [1, 1.5]) {
        const overflow = await bar.evaluate((nav, scale) => {
          nav.style.fontSize = scale + 'em'
          const buttons = [...nav.querySelectorAll('button')]
          const failures = []
          for (const btn of buttons) {
            const range = document.createRange()
            range.selectNodeContents(btn)
            const box = btn.getBoundingClientRect()
            if (box.height < 44 || [...range.getClientRects()].some(r =>
              r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1
            )) failures.push(btn.textContent)
          }
          for (const btn of [buttons.at(-1), buttons[0]]) {
            btn.scrollIntoView({behavior:'instant', block:'nearest', inline:'nearest'})
            const parent = nav.getBoundingClientRect()
            const item = btn.getBoundingClientRect()
            if (item.left < parent.left - 1 || item.right > parent.right + 1) failures.push(btn.textContent)
          }
          nav.style.removeProperty('font-size')
          return failures
        }, scale)
        assert.deepEqual(overflow, [], 'Navigation labels must fit at ' + width + 'px / ' + scale + 'em')
      }
    }
    await checkNav('أقسام إدارة الأنتينات')
    await checkWidth()
    if (shots && width === 1280 && !dark)
      await page.screenshot({ path: path.join(shots, 'dashboard.png'), fullPage: true })
    await click('التقارير والإحصائيات')
    await page.locator('.ant-timeline').waitFor()
    await page.getByLabel('أيام التقرير').selectOption('7')
    await page.locator('.ant-timeline').waitFor()
    await click('محطة المكلا')
    await click('المحطات المتصلة')
    await button('محطة سيئون').waitFor()
    await checkNav('أقسام الأنتينا المحددة')
    await checkWidth()
    await click('الرسوم البيانية')
    await page.locator('.ant-chart svg').waitFor()
    const slider = page.getByRole('slider', { name: 'تكبير آخر القراءات' })
    await slider.press('End')
    assert.equal(await slider.inputValue(), '10')
    await slider.press('Home')
    assert.equal(await slider.inputValue(), '1')
    assert.ok(
      await slider.evaluate((el) => {
        const rect = el.getBoundingClientRect()
        const panel = el.closest('section').getBoundingClientRect()
        return (
          rect.left >= panel.left &&
          rect.right <= panel.right &&
          rect.height >= 44 &&
          el.matches(':focus-visible') &&
          getComputedStyle(el).outlineStyle !== 'none'
        )
      }),
    )
    await page.locator('.ant-check summary').click()
    await checkWidth()
    const download = async (button) => {
      const [file] = await Promise.all([page.waitForEvent('download'), click(button)])
      return JSON.parse(readFileSync(await file.path(), 'utf8'))
    }
    const template = await download('تنزيل نموذج القياسات')
    assert.equal(template.pairs.length, 30)
    assert.equal(template.pairs[0].actual.at, history[10].radioAt)
    assert.equal(template.pairs[0].reference.value, null)
    if (shots && width === 1280 && !dark)
      await page.locator('.ant-check').screenshot({ path: path.join(shots, 'field.png') })
    const verify = async () => {
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        click('اختيار ملف المقارنة المكتمل'),
      ])
      await chooser.setFiles({
        name: 'fixture.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(template)),
      })
    }
    for (const pair of template.pairs) pair.reference = { ...pair.actual }
    template.pairs[1].actual.value += 1
    await verify()
    await page.locator('.ant-check [role=alert]').waitFor()
    template.pairs[1].actual.value -= 1
    template.pairs[0].reference.value -= 3
    await verify()
    await page.locator('.ant-check [role=status]').waitFor()
    await page.locator('.ant-check [role=status] summary').click()
    await page.locator('.ant-check [role=status] li').waitFor()
    const report = await download('حفظ نتيجة المقارنة')
    assert.equal(report.matches, 29)
    assert.equal(report.outliers[0].index, 1)
    assert.equal(report.approval, false)
    assert.equal(sent.length, 0)
    await checkWidth()
    await page.getByLabel('الفترة', { exact: true }).selectOption('0')
    await page.locator('[name=from]').fill('2026-02-17T16:00')
    await checkWidth()
    await page.locator('[name=to]').fill('2026-02-16T16:00')
    await click('عرض')
    await page.getByText('اختر نهاية بعد البداية', { exact: false }).waitFor()
    await page.locator('[name=to]').fill('2026-02-17T17:00')
    await click('عرض')
    await page.locator('.ant-chart svg').waitFor()
    assert.equal(await page.locator('[role=alert]').count(), 0)
    await click('إعدادات المراقبة')
    assert.ok(await page.locator('[name=alerts]').isDisabled())
    assert.ok(await page.locator('[name=weak]').evaluate((x) => x.readOnly))
    await click('الفحص والمحاذاة')
    await page.getByText('وضع المحاذاة المباشرة').waitFor()
    await checkWidth()
    if (shots && width === 390 && dark)
      await page.screenshot({ path: path.join(shots, 'alignment.png'), fullPage: true })
    await click('قراءة كل ثانيتين لمدة 90 ثانية')
    await page.locator('[role=status]').waitFor()
    assert.equal(sent.at(-1).action, 'align')
    await click('إضافة أنتينا')
    await page.locator('input[name=name]').waitFor()
    await checkWidth()
    for (const [k, v] of Object.entries({
      name: 'محطة تجريبية',
      site: 'مختبر',
      host: '10.200.1.6',
      username: 'lab',
      password: 'local-only',
      fingerprint: 'SHA256:' + 'A'.repeat(43),
    }))
      await page.locator('[name=' + k + ']').fill(v)
    for (const k of ['routerId', 'areaId']) await page.locator('[name=' + k + ']').selectOption({ index: 1 })
    await click('اختبار الاتصال واكتشاف الإمكانيات')
    await button('الفحص والمحاذاة').waitFor()
    assert.equal(sent.at(-1).action, 'discover')
    assert.equal(sent.at(-1).data.config.snmp, 'off')
    assert.equal(sent.at(-1).data.config.port, 22)
    assert.ok(
      !(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes('local-only'))),
    )
    await click('التحديثات')
    await checkWidth()
    await page.locator('[name=operation]').selectOption('firmware')
    await page.locator('[name=recovery]').check()
    await click('فحص النسخة وتجهيز رابط الجهاز')
    const link = page.getByRole('link', { name: /فتح واجهة airOS/ })
    assert.equal(await link.getAttribute('href'), 'https://' + d.address + '/')
    assert.equal(await link.getAttribute('rel'), 'noopener noreferrer')
    assert.equal(sent.at(-1).action, 'native')
    assert.equal(sent.at(-1).data.operation, 'firmware')
    await page.locator('[name=recovery]').uncheck()
    assert.equal(await link.count(), 0)
    await click('لوحة المراقبة')
    await click('شبكة الإدارة')
    await page.locator('textarea[name=cidrs]').fill(d.address + '/32')
    await checkWidth()
    if (shots && width === 1280 && !dark)
      await page.screenshot({ path: path.join(shots, 'management.png'), fullPage: true })
    await click('حفظ شبكة الإدارة')
    await page.getByText('حُفظت العملية').waitFor()
    assert.deepEqual(sent.at(-1), { action: 'management', data: { routerId: 'r', revision: null, policy: {
      cidrs: [d.address + '/32'], ssh: [22], https: [443], snmp: [161], isolatedV2: false,
    } } })
    await click('الأعطال والتنبيهات')
    await click('الاشتراك بتنبيهات الشبكة')
    await page.getByText('حُفظت العملية').waitFor()
    assert.deepEqual(sent.at(-1), { action: 'subscribe', data: { routerId: 'r', subscribed: true } })
    limited = true
    await page.reload()
    await button('محطة المكلا').waitFor()
    assert.equal(await button('شبكة الإدارة').count(), 0)
    await click('محطة المكلا')
    await button('نظرة عامة').waitFor()
    for (const name of [
      'إضافة أنتينا',
      'إعدادات المراقبة',
      'أرشفة السجل',
      'إدارة الجهاز عبر airOS',
      'الفحص والمحاذاة',
      'النسخ الاحتياطية',
      'المحطات المتصلة',
    ])
      assert.equal(await button(name).count(), 0)
    await click('الرسوم البيانية')
    await page.locator('.ant-chart svg').waitFor()
    assert.equal(await page.locator('.ant-check').count(), 0)
    assert.deepEqual(errors, [])
    console.log(
      `PASS RTL, grants, stations, chart, field comparison, discovery, alignment, access policy and native handoff · ${size} / ${zoom}x / ${dark ? 'dark' : 'light'}`,
    )
    await page.close()
  }
} finally {
  await browser.close()
}
