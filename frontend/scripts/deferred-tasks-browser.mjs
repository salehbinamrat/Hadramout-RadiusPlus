// Chromium only. Intercept every request, including the write to the fake queue.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({
  stdin: { loader: 'tsx', resolveDir: root, contents: `
    import { createRoot } from 'react-dom/client';
    import { usePermissions } from './src/hooks/usePermissions';
    import { AdminPermissionsContext, GlobalOperatorContext } from './src/app/admin/admin-context';
    import DeferredTasks from './src/app/admin/settings/cron/DeferredTasks';
    const root = createRoot(document.getElementById('root'));
    function Fixture() {
      const { loading, isSuperAdmin, permissions } = usePermissions();
      if (loading) return <p>Loading</p>;
      if (!isSuperAdmin) return <p>Denied</p>;
      return <AdminPermissionsContext.Provider value={permissions}>
        <GlobalOperatorContext.Provider value={isSuperAdmin}><DeferredTasks /></GlobalOperatorContext.Provider>
      </AdminPermissionsContext.Provider>;
    }
    window.show = (id) => {
      window.session={status:'authenticated',data:{user:{id, role:'SUPER_ADMIN'}}};
      root.render(<Fixture key={id}/>);
    };
  ` },
  bundle: true, write: false, jsx:'automatic', platform:'browser', format:'iife',
  tsconfig: root + 'tsconfig.json', define: { 'process.env.NEXT_PUBLIC_API_URL':'""', 'process.env.NODE_ENV':'"production"' },
  plugins: [{ name: 'auth-fixture', setup(b) {
    b.onResolve({filter:/^next-auth\/react$/},()=>({path:'session',namespace:'stub'}));
    b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:'export const useSession=()=>window.session'}));
  }}],
});
const browser = await chromium.launch({
  headless:true, ...(process.env.CHROMIUM_BIN ? { executablePath:process.env.CHROMIUM_BIN } : {}),
});
const sample = { id:'queue-id', updatedAt:'2026-12-20T12:00:00.000Z', status:'DEAD', retryCount:2, canRetry:true };
try {
  for (const width of [393,1440]) {
    const page = await browser.newPage({ viewport: { width, height:800 } });
    page.setDefaultTimeout(4000);
    const errors=[],writes=[];
    const hold = Promise.withResolvers(), requested = Promise.withResolvers();
    let account='', fetches=0;
    page.on('pageerror', error=>errors.push(error.message));
    page.on('dialog',d=>d.accept());
    await page.route('**/*',async route=>{
      const req = route.request(), { origin, pathname } = new URL(req.url());
      if (origin !== 'http://localhost' || req.headers().authorization) {
        errors.push('unexpected origin or credentials'); return route.abort();
      }
      const respond = (json,status=200)=>route.fulfill({json,status});
      if (pathname === '/') return route.fulfill({contentType:'text/html',body:'<div dir="rtl" id="root"></div>'});
      if (pathname.endsWith('/permissions')) {
        account=pathname.split('/').at(-2);
        return respond({success:true,userId:account==='wrong'?'previous':account,global:account!=='scoped',
          permissions:['customers.view','dashboard.view','settings.cron','settings.view','network.edit','customers.edit']});
      }
      if (req.method() === 'POST') {
        writes.push([pathname,req.postDataJSON()]);
        if (pathname.endsWith('/retry')) return respond({success:true,queued:true});
        return respond({success:false,error:'stale'},409);
      }
      fetches++;
      if (pathname.endsWith('/failed')) return respond({success:true,data:[
        {...sample,entityType:'local_cleanup',id:'review',routerId:'previous-router',entityId:'subscriber-id',canRetry:false},
        {...sample,entityType:'disconnect_review',id:'review-2',routerId:'original-nas',entityId:'subscriber-id'},
        {...sample,entityType:'device',entityId:'agent-1'}]});
      if (pathname.endsWith('/radius-sync')) {
        const owner=account;
        if (owner==='delayed') {requested.resolve(); await hold.promise;}
        return respond({failedSyncs:[{...sample,pppoeUserId:owner+'-private'}]}).catch(()=>{});
      }
      errors.push(pathname); return route.abort();
    });
    await page.goto('http://localhost/');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    assert.deepEqual(errors,[]);
    const show=id=>page.evaluate(key=>window.show(key),id);
    for (const key of ['wrong','scoped']) {
      await show(key);
      await page.getByText('Denied').waitFor();
      assert.equal(fetches,0);
    }
    await show('delayed');
    await requested.promise;
    await show('current');
    await page.getByText(/current-private/).waitFor();
    hold.resolve();
    await page.getByText(/previous-router/).waitFor();
    const held = page.getByText('original-nas').locator('xpath=ancestor::li');
    await held.waitFor();
    assert.equal(await held.getByRole('button').count(),0);
    assert.equal(await page.getByText(/delayed-private/).count(),0);
    const buttons=page.getByRole('button',{name:'إعادة الإدراج للمحاولة'});
    assert.equal(await buttons.count(),2);
    await page.getByText(/agent-1/).locator('xpath=ancestor::li').getByRole('button').click();
    await page.getByText(/لم يتأكد التنفيذ/).waitFor();
    await page.getByText(/current-private/).locator('xpath=ancestor::li').getByRole('button').click();
    await page.getByText(/لم تعد مؤهلة/).waitFor();
    assert.deepEqual(writes,[
      ['/api/admin/external-tasks/retry',{taskId:sample.id,updatedAt:sample.updatedAt}],
      ['/api/admin/pppoe/radius-sync',{queueId:sample.id,updatedAt:sample.updatedAt}],
    ]);
    await show('scoped');
    await page.getByText('Denied').waitFor();
    assert.equal(await buttons.count(),0);
    assert.doesNotMatch(await page.locator('body').innerText(),/original-nas|previous-router|current-private|delayed-private|subscriber-id/);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS', width, 'identity binding, late response, read-only local cleanup, versioned retry, conflict and revocation');
  }
} finally {
  await browser.close();
}
