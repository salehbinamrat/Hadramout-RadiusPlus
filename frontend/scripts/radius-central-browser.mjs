// Component test. No network clients or router credentials.
import { build } from 'esbuild';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import path from 'node:path';
const root = path.resolve(process.argv[2] || '.', 'frontend');
const { outputFiles } = await build({
  stdin: {
    contents: `
    import {createRoot} from 'react-dom/client'
    import Connections from './src/components/network/RadiusConnectionStatusPanel'
    import {VoucherAccess} from './src/app/admin/hotspot/voucher/_components/VoucherAccess'
    import {RadiusStockAudit} from './src/app/admin/hotspot/voucher/_components/RadiusStockAudit'
    createRoot(document.getElementById('root')).render(<><Connections/><RadiusStockAudit
      routers={[{id:'n',name:'المختبر'}]} globalAdmin={false}/>
      <section id="paused"><VoucherAccess card={{id:'a',code:'lab',status:'ACTIVE',
        pausedAt:new Date().toISOString(),disconnectState:'awaiting_stop'}}
        canManage={false} refresh={()=>{}}/></section></>)
  `,
    resolveDir: root,
    loader: 'tsx',
  },
  bundle: true,
  jsx: 'automatic',
  write: false,
  format: 'iife',
  platform: 'browser',
  tsconfig: path.join(root, 'tsconfig.json'),
  define: { 'process.env': '{}', 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'isolated-session',
      setup(builder) {
        builder.onResolve({ filter: /^next-auth\/react$/ }, () => ({ path: 'session', namespace: 'stub' }));
        builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
          contents: 'export const useSession=()=>({status:"authenticated",data:{user:{id:"test"}}})',
        }));
      },
    },
  ],
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  for (const width of [360, 1280]) {
    const p = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = [];
    p.setDefaultTimeout(6000);
    p.on('pageerror', (e) => errors.push(e.message));
    await p.setContent('<!doctype html><main id="root" lang="ar" dir="rtl"></main>');
    await p.evaluate(() => {
      window.calls = [];
      window.fetch = async (url, options) => {
        const plane = { labelAr: 'غير مؤكدة', status: 'unverified' };
        if (url === '/api/radius/connection-status')
          return Response.json({
            success: true,
            routers: [
              {
                routerId: 'n',
                routerName: 'مختبر',
                nasname: '192.0.2.10',
                authMode: 'radius',
                planes: {
                  radiusAuth: plane,
                  radiusAccounting: plane,
                  mikrotikApi: plane,
                  coaDisconnect: plane,
                },
                attempts: [
                  {
                    ref: '1234abcd',
                    accepted: true,
                    card: true,
                    label: 'قُبل الدخول',
                    time: new Date().toISOString(),
                    source: '192.0.2.10',
                    declared: '192.0.2.20',
                    elapsed: 12,
                    accounted: null,
                  },
                  ...[true, false].map((ack) => ({
                    ref: ack ? 'aaaabbbb' : 'ccccdddd',
                    accepted: true,
                    card: true,
                    label: 'قُبل الدخول',
                    time: new Date().toISOString(),
                    source: '192.0.2.10',
                    declared: '192.0.2.10',
                    elapsed: 9,
                    accounted: new Date().toISOString(),
                    stopped: ack ? null : new Date().toISOString(),
                    disconnectAck: ack,
                  })),
                ],
              },
            ],
          });
        if (url.startsWith('/api/radius/field-check?')) {
          const params = new URL(url, 'https://example.invalid').searchParams;
          if (params.get('routerId') !== 'n' || options.cache !== 'no-store') throw Error();
          const start = '2026-12-21T10:00:00.000Z';
          const since = params.get('since');
          if (since !== null && Number(since) !== Date.parse(start)) throw Error();
          return Response.json({
            start,
            checkedAt: start,
            truncated: false,
            samples: since
              ? [
                  {
                    ref: 'feed1234',
                    source: '192.0.2.10',
                    status: 'active',
                    decision: 'قُبل الدخول',
                    label: 'جلسة مفتوحة بقراءة حديثة',
                    differentAddress: true,
                    ack: null,
                    inputBytes: '9007199254740993',
                    outputBytes: '0',
                    lastReading: start,
                    time: start,
                    privateField: 'excluded',
                  },
                  {
                    ref: 'feed5678',
                    source: '192.0.2.10',
                    status: 'reboot',
                    decision: 'قُبل الدخول',
                    label: 'إغلاق مرتبط بإعادة تشغيل الراوتر دون وصول محاسبة النهاية',
                    differentAddress: false,
                    ack: null,
                    inputBytes: null,
                    outputBytes: null,
                    lastReading: null,
                    time: start,
                  },
                ]
              : [],
          });
        }
        const body = JSON.parse(options.body);
        window.calls.push({ url, ...body });
        return Response.json({
          scanned: 5,
          healthy: 3,
          conflicts: 1,
          checks: 1,
          replies: 0,
          memberships: 0,
          repairable: 1,
          next: 'next',
          snapshot: 'receipt',
          repaired: body.action === 'repair' ? 1 : 0,
        });
      };
    });
    await p.addScriptTag({ content: outputFiles[0].text });
    await p.locator('summary').filter({ hasText: 'تتبّع الدخول' }).click();
    await p.getByText(/لم تتأكد محاسبة/).waitFor();
    await p.getByText(/العنوانان مختلفان/).waitFor();
    await p
      .locator('details')
      .getByText(/بانتظار المحاسبة النهائية/)
      .waitFor();
    await p
      .locator('details')
      .getByText(/انتهت الجلسة دون تأكيد طلب الفصل/)
      .waitFor();
    await p
      .locator('#paused')
      .getByText(/بانتظار المحاسبة النهائية/)
      .waitFor();
    assert.equal(await p.locator('#paused button').count(), 0);
    await p.locator('summary').filter({ hasText: 'مطابقة الكروت' }).click();
    assert.equal(await p.locator('option[value="*"]').count(), 0);
    await p.locator('select').selectOption('n');
    await p.getByText('معاينة الصفحة').click();
    await p.getByText(/تأكيد استكمال/).click();
    await p.getByText(/استُكملت قواعد/).waitFor();
    await p.getByText('الصفحة التالية').click();
    await p.getByText(/الصفحة 2/).waitFor();
    const calls = await p.evaluate(() => window.calls);
    assert.ok(calls.every((c) => c.routerId === 'n' && c.url === '/api/hotspot/voucher/resync'));
    assert.deepEqual(
      calls.map((c) => [c.action, c.after, c.snapshot]),
      [
        ['preview', '', undefined],
        ['repair', '', 'receipt'],
        ['preview', 'next', undefined],
      ],
    );
    const field = p.locator('details').filter({ hasText: 'تجربة الربط الميدانية' });
    await field.locator('summary').click();
    await field.getByText('بدء جولة').click();
    await field.locator('select').selectOption('3');
    await p.getByText('تحديث الحالة').click();
    await field.getByText('قراءة نتائج الجولة').click();
    await field.getByText(/غياب المحاولة عن السجل/).waitFor();
    await field.getByText('9007199254740993').waitFor();
    await field.getByText(/راجع سجل إقلاع الراوتر/).waitFor();
    await field.getByText(/دون وصول محاسبة النهاية/).waitFor();
    const pending = p.waitForEvent('download');
    await field.getByText(/حفظ تقرير/).click();
    const raw = await (await import('node:fs/promises')).readFile(await (await pending).path(), 'utf8');
    assert.doesNotMatch(raw, /192\.0|excluded|privateField/);
    const downloaded = JSON.parse(raw);
    assert.equal(downloaded.manualCount, 3);
    assert.equal(downloaded.samples[1].status, 'reboot');
    assert.equal(downloaded.samples[1].inputBytes, null);
    assert.equal(downloaded.samples[1].outputBytes, null);
    assert.equal(downloaded.samples[0].inputBytes, '9007199254740993');
    await field.getByRole('button', { name: 'إنهاء الجولة' }).click();
    assert.equal(await field.getByText('feed1234').count(), 0);
    assert.deepEqual(errors, []);
    await p.close();
    console.log(
      'Diagnostics, disconnect evidence, private field export, scoped preview, repair and next page passed at',
      width,
    );
  }
} finally {
  await browser.close();
}
