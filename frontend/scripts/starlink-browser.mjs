// The actual page and React Query client run against a loopback fixture only.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const frontend=path.join(process.argv[2],'frontend');
const tmp=path.dirname(fileURLToPath(import.meta.url));
const bundle=await build({
  stdin:{contents:[
    "import {createRoot} from 'react-dom/client'",
    "import {QueryClient,QueryClientProvider} from '@tanstack/react-query'",
    "import {AdminPermissionsContext} from './src/app/admin/admin-context'",
    "import Page from './src/app/admin/network/starlink/page'",
    "const perms=location.search?['network.view']:['network.view','network.edit']",
    "createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><AdminPermissionsContext.Provider value={perms}><Page/></AdminPermissionsContext.Provider></QueryClientProvider>)",
  ].join(';'),resolveDir:frontend,loader:'tsx'},
  bundle:true,write:false,jsx:'automatic',platform:'browser',format:'iife',
  define:{'process.env.NEXT_PUBLIC_API_URL':'""'},nodePaths:[path.join(tmp,'node_modules')],
  plugins:[{name:'source',setup(b){
    b.onResolve({filter:/^@\/lib\/api(\/client|\/hooks)?$/},args=>({
      path:path.join(frontend,'src/lib/api',args.path.endsWith('/hooks')?'hooks.ts':'client.ts')
    }));
  }}],
});
const row={id:'test',name:'طبق المختبر',site:'الفرع',latitude:null,longitude:null,kitNumber:null,notes:null,
  updatedAt:'2026-01-20T21:00:00.000Z',endpointKey:'lab',identityConfigured:true,routeConfigured:true};
const tools={grpcurl:true,definition:true};
const calls=[],patches=[];
let saved,mode='ok';
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const send=(code,type,data)=>{res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store'});res.end(data)};
  const json=(obj,code=200)=>send(code,'application/json',JSON.stringify(obj));
  if(url.pathname==='/')return send(200,'text/html; charset=utf-8','<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><div id="root"></div><script src="/bundle.js"></script></html>');
  if(url.pathname==='/bundle.js')return send(200,'text/javascript',bundle.outputFiles[0].text);
  if(url.pathname!=='/api/network/starlink')return send(404,'text/plain','');
  const page=Number(url.searchParams.get('page'));
  const q=url.searchParams.get('q');
  calls.push([page,q,req.method]);
  if(req.method==='GET'){
    const terminals=q?[]:[page===1?row:{...row,id:'two',routeConfigured:false,name:'طبق بلا مسار'}];
    return json({success:true,terminals,tools,total:q?0:25,page,pageSize:24,hasMore:page===1&&!q});
  }
  let raw='';for await(const c of req)raw+=c;
  const data=JSON.parse(raw);
  if(req.method==='PUT'){saved=data;return json({success:true,terminal:row})}
  if(req.method!=='PATCH')return json({},405);
  patches.push(data);
  const common={success:true,checkedAt:row.updatedAt,updatedAt:row.updatedAt};
  if(data.action==='reachability')return json({...common,state:'port-reachable',latencyMs:17});
  if(mode==='mismatch')return json({...common,state:'identity-mismatch'});
  return json({...common,state:'diagnostics-verified',diagnostics:{id:'ut-test',activeAlerts:['obstructed'],softwareVersion:'lab',disablementCode:'NO_ACTIVE_ACCOUNT'}});
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
try {
  const page=await browser.newPage({viewport:{width:390,height:820}});
  page.setDefaultTimeout(6500);
  const base='http://127.0.0.1:'+server.address().port;
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const button=name=>page.getByRole('button',{name,exact:true});
  const show=text=>page.getByText(text).first().waitFor();
  await page.goto(base);
  await show('طبق المختبر');
  assert.equal(patches.length,0);
  await button('فحص الوصول').click();
  await show('زمن فتح المنفذ 17');
  await button('قراءة التشخيص').click();
  await show('عوائق أمام الصحن');
  await show('لا يوجد اشتراك نشط');
  await show('زمن فتح المنفذ 17');
  mode='mismatch';
  await button('قراءة التشخيص').click();
  await show('لا يطابق الإعداد');
  assert.equal(await page.getByText('ut-test').count(),0);
  assert.deepEqual(patches.map(p=>p.action),['reachability','diagnostics','diagnostics']);
  assert.ok(patches.every(p=>p.id===row.id&&p.updatedAt===row.updatedAt));
  await button('تعديل').click();
  await page.getByLabel('خط العرض (اختياري)').fill('١٥٫٩');
  await page.getByLabel('خط الطول (اختياري)').fill('٤٨');
  await button('حفظ').click();
  await show('تم حفظ الجهاز.');
  assert.equal(saved.updatedAt,row.updatedAt);
  assert.equal(saved.latitude,15.9);assert.equal(saved.longitude,48);
  await button('التالي').click();
  await show('طبق بلا مسار');
  assert.ok(await button('فحص الوصول').isDisabled());
  await page.getByRole('searchbox').fill('اسم تجريبي');
  await show('لا توجد أجهزة مطابقة.');
  assert.deepEqual(calls.at(-1),[1,'اسم تجريبي','GET']);
  await page.goto(base+'/?view');
  await show('طبق المختبر');
  assert.equal(await button('تعديل').count(),0);
  assert.equal(await button('قراءة التشخيص').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS Starlink UI: permissions, search, paging, Arabic coordinates, separate results and mismatched dish.');
} finally {
  await browser.close();
  server.close();
}
