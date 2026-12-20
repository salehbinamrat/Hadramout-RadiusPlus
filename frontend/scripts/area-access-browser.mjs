// Real React page and permissions hook. Serve every request inside the fixture.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'esbuild';

const frontend = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({
  stdin: { loader: 'tsx', resolveDir: frontend, contents: `
    import { createRoot } from 'react-dom/client';
    import AreasPage from './src/app/admin/pppoe/areas/page';
    const root = createRoot(document.querySelector('main'));
    window.show = id => {
      window.session = {status:'authenticated', data:{user:{id, role:id==='global'?'SUPER_ADMIN':'VIEWER'},expires:id}};
      root.render(<AreasPage />);
    };
  ` },
  write: false, bundle: true, jsx:'automatic', tsconfig: frontend+'tsconfig.json', platform:'browser',
  define: {'process.env.NEXT_PUBLIC_API_URL':'""', 'process.env.NODE_ENV':'"production"'},
  plugins: [{name:'session',setup(b) {
    b.onResolve({filter:/^next-auth\/react$/},()=>({path:'session',namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const useSession=()=>window.session;'}));
  }}],
});
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_BIN||undefined});
try {
  for (const width of [393,1440]) {
    const page = await browser.newPage({viewport:{width,height:900}});
    const errors=[], reads=[];
    page.setDefaultTimeout(5000);
    page.on('pageerror',error=>errors.push(error.message));
    let account;
    await page.route('**/*',async route=>{
      const r=route.request(), {origin,pathname}=new URL(r.url());
      if (origin!=='http://localhost' || r.method()!=='GET') {
        errors.push('unexpected request'); return route.abort();
      }
      if (pathname==='/') return route.fulfill({contentType:'text/html',body:'<main dir="rtl"></main>'});
      if (pathname.endsWith('/permissions')) {
        account = pathname.split('/').at(-2);
        return route.fulfill({json:{success:true,userId:account,global:account==='global',
          permissions:account==='denied'?[]:['customers.view','customers.create','customers.edit','customers.delete']}});
      }
      if (pathname!=='/api/pppoe/areas') return route.abort();
      reads.push(account);
      if (account==='revoked') return route.fulfill({status:403,json:{error:'Forbidden'}});
      return route.fulfill({json:{areas:[{id:'id', name:account+'-area',userCount:1,isActive:true}]}});
    });
    await page.goto('http://localhost/');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const show = id=>page.evaluate(key=>window.show(key),id);
    await show('global');
    const remove = page.locator('button:has(svg.lucide-trash-2)');
    await remove.first().click();
    await page.locator('h2').waitFor();
    await show('branch');
    await page.getByText('branch-area',{exact:true}).first().waitFor();
    assert.equal(await page.locator('button, h2').count(),0);
    assert.doesNotMatch(await page.locator('body').innerText(),/global-area/);
    await show('denied');
    await page.getByRole('heading').waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(),/branch-area/);
    await show('revoked');
    await page.getByRole('alert').waitFor();
    assert.deepEqual(reads,['global','branch','revoked']);
    assert.deepEqual(errors,[]);
    console.log('PASS',width,'area view, mutation controls, stale dialog and revocation');
    await page.close();
  }
} finally { await browser.close(); }
