// node frontend/scripts/subscriber-selection-browser.mjs after building the frontend.
// Real list, React Query, modals, API client and CSV download. Intercept every
// network request so no notification, deletion or network change can escape.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtures={
  'next/navigation': 'const params=new URLSearchParams();export const useSearchParams=()=>params,useRouter=()=>({push(){}})',
  '@/hooks/usePermissions': 'export const usePermissions=()=>({hasPermission:()=>true,loading:false})',
  '@/components/MapPicker': 'export default ()=>null',
  '@/components/UserDetailModal': 'export default ()=>null',
  './_components/AddPppoeUserModal': 'export const AddPppoeUserModal=()=>null',
};
const bundle=await build({
  stdin:{loader:'tsx',resolveDir:root,contents:`
    import {createRoot} from 'react-dom/client';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {registerGlobalToast} from '@/lib/sweetalert';
    import Page from './src/app/admin/pppoe/users/page';
    const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
    registerGlobalToast(toast=>window.toast=toast);
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><Page/></QueryClientProvider>);`},
  bundle:true, write:false, jsx:'automatic', platform:'browser',format:'iife', tsconfig:path.join(root,'tsconfig.json'),
  define:{'process.env':'{}','process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_API_URL':'""'},
  plugins:[{name:'isolated-list',setup(b){
    b.onResolve({filter:/.*/},({path})=>Object.hasOwn(fixtures,path)?{path,namespace:'mock'}:undefined);
    b.onLoad({filter:/.*/,namespace:'mock'},({path})=>({contents:fixtures[path],loader:'js'}));
  }}],
});
const chunks=process.env.SELECTION_CSS_DIR??path.join(root,'.next/static/chunks');
const css=(await readdir(chunks,{recursive:true})).filter(p=>p.endsWith('.css'));
assert.ok(css.length);
const style=(await Promise.all(css.map(file=>readFile(path.join(chunks,file),'utf8')))).join('\n');
const users=['علي','ليلى','زيد','منى'].map((name,i)=>({
  id:'user'+i,name,username:'test'+i,phone:'',status:i===3?'blocked':'active',
  address:'=TEST,"lab"',createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-01T00:00:00Z',
  customerId:'lab'+i,profile:{id:'1',name:'تجربة'},connectionType:'PPPOE',
}));
const ids=['user0','user2'];
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
try {
  for(const width of [393,1440]) {
    const page=await browser.newPage({viewport:{width,height:900}});
    page.setDefaultTimeout(4500);
    const errors=[], writes=[], previews=[];
    let mode='ok';
    page.on('pageerror',error=>{errors.push(error.message);console.error(error.stack);});
    await page.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url()), key=url.pathname, method=req.method();
      if(key==='/')return route.fulfill({contentType:'text/html',body:
        '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><body><div id="root"></div></body></html>'});
      if(req.resourceType()==='font') return route.fulfill({path:path.join(chunks,'../media',path.basename(key))});
      const list='/api/pppoe/users';
      if(key===list&&method==='GET') {
        const filter=url.searchParams.get('status')==='blocked';
        const rows=filter?[users[3]]:url.searchParams.get('page')==='2'?users.slice(2):users.slice(0,2);
        return route.fulfill({json:{users:rows,total:filter?1:52,totalPages:filter?1:2,summary:{active:3,blocked:1,isolated:0,total:4}}});
      }
      if(method==='GET'&&['/api/pppoe/installers','/api/pppoe/profiles','/api/pppoe/areas','/api/network/routers',
        '/api/invoices/counts',list+'/online-status'].includes(key))return route.fulfill({json:{}});
      if(method==='POST'&&key===list+'/send-notification'){
        const body=req.postDataJSON();
        if(body.preview) {
          previews.push(body);
          const recipients=body.userIds.map(id=>({
            userId:id,name:users.find(row=>row.id===id).name,reason:null,
            invoiceId:body.previewType==='outage'?null:'id-'+id,
            invoiceNumber:body.previewType==='outage'?null:'INV-'+id,
          })).reverse();
          if(mode==='skip') recipients[0].reason='لا توجد فاتورة مستحقة';
          if(mode==='mismatch') recipients[0].userId='foreign';
          return route.fulfill({json:{success:true,recipients}});
        }
        writes.push(body);
        if(mode==='lost') { mode='reserved';return route.abort(); }
        if(mode==='reserved') {
          mode='ok';
          return route.fulfill({status:409,json:{error:'قيد المعالجة'}});
        }
        const total=body.userIds.length, partial=mode==='partial'?1:0;
        return route.fulfill({json:{success:!partial,message:partial?'إرسال جزئي':'تم',
          details:{total,success:total-partial,failed:0,partial,errors:[]}}});
      }
      if(method==='PUT'&&[list+'/bulk-status',list+'/bulk-update'].includes(key)) {
        const body=req.postDataJSON();
        writes.push(body);
        return route.fulfill({json:{success:true,updated:body.userIds.length}});
      }
      if(method==='DELETE'&&key===list) {
        const id=url.searchParams.get('id');
        writes.push({id});
        return id==='user2'?route.fulfill({status:409,json:{error:'تعذّر الحذف'}}):route.fulfill({json:{success:true}});
      }
      errors.push(method+' '+url.pathname);
      await route.abort();
    });
    const click=name=>page.getByRole('button',{name,exact:true}).first().click();
    const checkbox=i=>page.getByRole('checkbox',{name:'اختيار '+users[i].name+' (test'+i+')',exact:true});
    const dialog=page.getByRole('dialog');
    const matches=async expected=>{
      const rows=dialog.getByRole('list',{name:'المجموعة قبل التنفيذ'}).getByRole('listitem');
      assert.deepEqual((await rows.allTextContents()).map(s=>s.split(' (')[0]),expected.map(i=>users[i].name));
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().bottom<=innerHeight+1));
    };
    const reset=async()=>{
      writes.length=0;previews.length=0;mode='ok';
      await page.goto('https://selection.invalid/');
      await page.addStyleTag({content:style});
      await page.addScriptTag({content:bundle.outputFiles[0].text});
      await checkbox(0).check();
      await page.getByTitle('التالية',{exact:true}).click();
      await checkbox(2).waitFor();
      if(width===1440) {
        const all=page.getByRole('checkbox',{name:'تحديد الصفحة الحالية'});
        await all.check();
        await all.uncheck();
        await page.getByText(/1 محدد.*1 خارج الصفحة/).waitFor();
      }
      await checkbox(2).check();
      await page.locator('select').filter({has:page.locator('option[value="blocked"]')}).selectOption('blocked');
      await page.getByText(/2 محدد.*2 خارج الصفحة/).waitFor();
    };
    const preview=async label=>{
      await page.getByRole('button',{name:/إرسال إشعار/}).click();
      await click(label);
      await matches([0,2]);
      if(label==='إشعار انقطاع الخدمة') await dialog.getByLabel('حالة الانقطاع').selectOption('resolved');
      await dialog.getByRole('textbox').fill('تجربة');
      await click('معاينة المستلمين');
    };
    await reset();
    await click('تصدير المحددين');
    await matches([0,2]);
    const download=page.waitForEvent('download');
    await click('تنزيل CSV');
    const csvText=await readFile(await (await download).path(),'utf8');
    assert.deepEqual(csvText.split('\r\n').slice(1).map(line=>line.split(',')[0]),ids.map(id=>'"'+id+'"'));
    assert.ok(csvText.includes(`"'=TEST,""lab"""`));
    assert.doesNotMatch(csvText,/password/i);
    await click('عزل');
    await matches([0,2]);
    await click('إلغاء');
    assert.deepEqual(writes,[]);
    mode='lost';
    await preview('إرسال فاتورة');
    await dialog.getByText('INV-user0').waitFor();
    await dialog.getByText('INV-user2').waitFor();
    await matches([0,2]);
    assert.equal(previews[0].notificationType,'preview');
    assert.deepEqual(previews[0].userIds,ids);
    await click('تأكيد الإرسال');
    await click('إعادة المحاولة');
    await dialog.getByText('قيد المعالجة').waitFor();
    await click('إعادة المحاولة');
    await dialog.waitFor({state:'hidden'});
    assert.equal(writes.length,3);
    assert.deepEqual(writes[0],writes[1]);
    assert.deepEqual(writes[0],writes[2]);
    assert.ok(writes[0].requestId);
    assert.deepEqual(writes[0].userIds,ids);
    assert.deepEqual(writes[0].invoiceIds,{user0:'id-user0',user2:'id-user2'});
    assert.equal(writes[0].additionalMessage,'تجربة');
    await reset();
    mode='mismatch';
    await preview('إيصال الدفع');
    await dialog.getByRole('alert').waitFor();
    await click('إلغاء');
    assert.deepEqual(writes,[]);
    mode='skip';
    await preview('إيصال الدفع');
    await dialog.getByText(/لا توجد فاتورة مستحقة/).waitFor();
    await matches([0]);
    await click('تأكيد الإرسال');
    await dialog.waitFor({state:'hidden'});
    assert.deepEqual(writes[0].userIds,[ids[0]]);
    assert.deepEqual(writes[0].invoiceIds,{user0:'id-user0'});
    await page.getByText(/1 محدد.*1 خارج الصفحة/).waitFor();
    await reset();
    mode='partial';
    await preview('إشعار انقطاع الخدمة');
    await click('تأكيد الإرسال');
    await dialog.waitFor({state:'hidden'});
    assert.deepEqual(writes[0].userIds,ids);
    assert.equal(writes[0].status,'resolved');
    assert.equal('invoiceIds' in writes[0],false);
    assert.equal(await page.evaluate(()=>window.toast.type),'warning');
    for(const [label,status] of [['عزل','isolated'],['نشط','active'],['حظر','blocked'],['تعديل المحددين',null]]) {
      await reset();
      await click(label);
      await matches([0,2]);
      if(!status)await dialog.getByLabel('يوم الفوترة للدفع الآجل').selectOption('15');
      await click('تأكيد التحديث');
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(writes,[{userIds:ids,...(status?{status}:{billingDay:15})}]);
    }
    await reset();
    await click('حذف المحددين');
    await matches([0,2]);
    await dialog.getByLabel(/كلمة مرور المدير العام/).fill('fixture-only');
    await click('تأكيد الحذف');
    await page.getByText(/1 محدد.*1 خارج الصفحة/).waitFor();
    assert.deepEqual(writes,ids.map(id=>({id})));
    await click('تصدير المحددين');
    await matches([2]);
    await click('إلغاء');
    await click('إلغاء التحديد');
    assert.deepEqual(errors,[]);
    console.log('PASS B06 RTL '+width+'px: two pages + filters, preview IDs, CSV, cancel, status ×3, edit, partial delete, invoice retry, receipt exclusions, outage.');
    await page.close();
  }
} finally {await browser.close();}
