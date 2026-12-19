// From frontend, after CSS has been built. No server or external network required.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = {
  'next-auth/react': "export const useSession=()=>({data:{user:{role:window.role}}})",
  '@/hooks/usePermissions': "export const usePermissions=()=>({loading:false,hasPermission:p=>window.role==='SUPER_ADMIN'||p==='customers.view'})",
  '@/hooks/useTranslation': "export const useTranslation=()=>({t:key=>({'common.cancel':'إلغاء','pppoe.permanentDelete':'حذف نهائي'}[key]??key)})",
};
const bundle = await build({
  stdin: {
    contents: `import {createRoot} from 'react-dom/client';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import {registerGlobalToast,registerGlobalConfirm} from '@/lib/sweetalert';
      import Page from './src/app/admin/pppoe/stopped/page';
      registerGlobalToast(toast=>window.toast=toast);
      registerGlobalConfirm(async()=>true);
      createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><Page/></QueryClientProvider>);`,
    resolveDir: root, loader:'tsx',
  },
  bundle:true, write:false, jsx:'automatic', platform:'browser', format:'iife',
  tsconfig:path.join(root,'tsconfig.json'),
  define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_API_URL':'""'},
  plugins:[{name:'fixture-session',setup(b) {
    b.onResolve({filter:/^(@\/|next-auth)/},({path})=>Object.hasOwn(fixtures,path)?{path,namespace:'mock'}:undefined);
    b.onLoad({filter:/.*/,namespace:'mock'},({path})=>({contents:fixtures[path],loader:'js',resolveDir:root}));
  }}],
});
const chunks = path.join(root,'.next/static/chunks');
const css = (await readdir(chunks,{recursive:true})).filter(p=>p.endsWith('.css'));
assert.ok(css.length);
const styles = (await Promise.all(css.map(file=>readFile(path.join(chunks,file),'utf8')))).join('\n');
const browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
const records = ['سليم','هاشم','حسن'].map((name,i)=>({
  id:'lab'+i,username:'customer-'+i,name,phone:'',status:'stop',updatedAt:'2026-11-02T15:00:00Z',
  profile:i===1?null:{name:'الباقة الأساسية'},
}));
try {
  for(const width of [393,1440]) {
    const page=await browser.newPage({viewport:{width,height:920}});
    const errors=[], writes=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(4500);
    let rows, role='SUPER_ADMIN', mode='delete';
    await page.route('**/*',async route=>{
      const request=route.request();
      const url=new URL(request.url()), method=request.method();
      if(request.isNavigationRequest()) return route.fulfill({contentType:'text/html',body:
        '<!doctype html><html lang="ar" dir="rtl" class="'+(width===393?'dark':'')+'"><meta charset="utf-8"><body class="bg-background text-foreground p-4"><div id="root"></div></body></html>'});
      if(url.pathname==='/api/admin/pppoe/repair-auto-stop'&&method==='GET') {
        const data=mode==='repair'?rows.map(row=>({...row,reasons:['مراجعة'],stoppedAt:row.updatedAt})):[];
        return route.fulfill({json:{success:true,data}});
      }
      if(url.pathname==='/api/admin/pppoe/repair-auto-stop'&&method==='POST') {
        const {userIds}=request.postDataJSON();
        writes.push([method,userIds]);
        const results=userIds.map(id=>({id,restored:id!=='lab1'}));
        rows=rows.filter(row=>row.id==='lab1');
        return route.fulfill({json:{success:true,restored:2,results}});
      }
      if(url.pathname==='/api/pppoe/users'&&method==='GET'&&url.searchParams.get('status')==='stop') {
        return route.fulfill({json:{users:rows,total:rows.length}});
      }
      if(method==='DELETE'&&url.pathname==='/api/pppoe/users') {
        const body=request.postDataJSON();
        assert.equal(body.confirmPassword,'fixture-only');
        writes.push([method,body.userIds]);
        const results=body.userIds.map(id=>id==='lab1'
          ?{id,deleted:false,error:'تعذّر الحذف لوجود سجل مالي مرتبط بالمشترك.'}:{id,deleted:true});
        rows=rows.filter(row=>row.id==='lab1');
        if(mode==='lost') return route.abort();
        return route.fulfill({json:{success:true,deleted:2,failed:1,results}});
      }
      if(method==='PUT'&&url.pathname==='/api/pppoe/users/status') {
        const body=request.postDataJSON();
        writes.push([method,body.userId]);
        assert.equal(body.expectedStatus,'stop');
        assert.equal(body.status,'active');
        if(body.userId==='lab1') return route.fulfill({status:409,json:{error:'تغيّرت الحالة'}});
        rows=rows.filter(row=>row.id!==body.userId);
        return route.fulfill({json:{success:true,user:{id:body.userId,status:'active'}}});
      }
      if(url.pathname.startsWith('/api/')) errors.push('Unexpected request '+method+' '+url.pathname);
      return route.abort();
    });
    const load=async()=>{
      if(page.url()==='about:blank') await page.goto('https://stopped.invalid/');
      else await page.reload();
      await page.addStyleTag({content:styles});
      await page.evaluate(value=>{window.role=value},role);
      await page.addScriptTag({content:bundle.outputFiles[0].text});
      await page.getByRole('link',{name:'هاشم'}).waitFor();
    };
    const click=async(label)=>page.getByRole('button',{name:label,exact:true}).click();
    const checkRemaining=async()=>{
      assert.deepEqual(await page.getByRole('link').allTextContents(),['هاشم']);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    };
    for(mode of ['delete','activate','lost','repair']) {
      writes.length=0;
      rows=[...records];
      await load();
      for(const row of records) await page.getByRole('checkbox',{name:'اختيار '+row.name}).check();
      if(mode==='repair') {
        await click('فحص');
        await click('تفعيل 3 مشترك');
      } else if(mode==='activate') await click('تفعيل');
      else {
        await click('حذف');
        const dialog=page.getByRole('dialog');
        await dialog.waitFor();
        assert.equal(await dialog.getByRole('button',{name:'حذف نهائي'}).isDisabled(),true);
        assert.equal(writes.length,0);
        await dialog.getByLabel('كلمة مرور المدير العام').fill('fixture-only');
        const confirm=dialog.getByRole('button',{name:'حذف نهائي'});
        await confirm.click({trial:true});
        const box=await confirm.boundingBox();
        assert.ok(box.height>=44 && box.width>=44);
        await click('حذف نهائي');
      }
      const report=page.getByRole('status');
      await report.waitFor();
      const message=await report.innerText();
      assert.match(message,mode==='lost'?/غير مؤكّد 3/:/نجح 2 من 3، تعذّر 1/);
      if(mode==='delete') assert.match(message,/مالي/);
      assert.equal(await page.evaluate(()=>window.toast.type),'warning');
      assert.deepEqual(writes,mode==='activate'?records.map(row=>['PUT',row.id]):[[mode==='repair'?'POST':'DELETE',records.map(row=>row.id)]]);
      await page.getByRole('link',{name:'سليم'}).waitFor({state:'detached'});
      await checkRemaining();
      if(process.env.STOPPED_SCREENSHOTS && mode==='delete') {
        await page.screenshot({path:path.join(process.env.STOPPED_SCREENSHOTS,'m20-'+width+'.png'),fullPage:true});
      }
      await load();
      await checkRemaining();
      console.log(width,mode,message,'After reload: 1 protected subscriber.');
    }
    role='VIEWER';
    await load();
    assert.equal(await page.getByRole('button',{name:/حذف|تفعيل/}).count(),0);
    assert.deepEqual(errors,[]);
    await page.close();
  }
} finally { await browser.close(); }
