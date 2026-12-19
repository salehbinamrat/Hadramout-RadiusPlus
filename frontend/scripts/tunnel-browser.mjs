// Real React page, query hooks and HTTP client. No cloudflared process or external service.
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
    "import Page from './src/app/admin/settings/cloudflare-tunnel/page'",
    "createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><Page/></QueryClientProvider>)",
  ].join(';'),resolveDir:frontend,loader:'tsx'},
  bundle:true,write:false,jsx:'automatic',platform:'browser',format:'iife',
  define:{'process.env.NEXT_PUBLIC_API_URL':'""'},nodePaths:[path.join(tmp,'node_modules')],
  plugins:[{name:'source',setup(b){
    b.onResolve({filter:/^@\/lib\/api(\/client|\/hooks)?$/},args=>({
      path:path.join(frontend,'src/lib/api',args.path.endsWith('/hooks')?'hooks.ts':'client.ts')
    }));
  }}],
});
const cf={installed:true,version:'lab',serviceStatus:'active',serviceEnabled:true,connections:null,tunnelConfig:{hasToken:false}};
const status={baseUrl:'https://initial.example.org',cloudflared:cf,nginx:{port:'80'}};
let offline=false,posts=0;
const server=createServer((req,res)=>{
  const send=(code,type,data)=>{res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store'});res.end(data)};
  if(req.url==='/')return send(200,'text/html; charset=utf-8','<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><div id="root"></div><script src="/bundle.js"></script></html>');
  if(req.url==='/bundle.js')return send(200,'text/javascript',bundle.outputFiles[0].text);
  if(req.url==='/api/admin/cloudflare-tunnel'){
    if(req.method!=='GET')posts++;
    return send(offline?503:200,'application/json',JSON.stringify(offline?{error:'offline'}:status));
  }
  send(404,'text/plain','');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
try {
  const page=await browser.newPage({viewport:{width:390,height:820}});
  page.setDefaultTimeout(9000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port);
  const shown=text=>page.getByText(text,{exact:true}).first().waitFor({state:'visible'});
  const reload=()=>page.getByRole('button',{name:'تحديث حالة النفق'}).click();
  const domain=page.getByPlaceholder('radius.example.com');
  await shown('القياس غير متاح');
  assert.equal(await domain.inputValue(),'initial.example.org');
  await domain.fill('draft.example.org');
  await page.locator('select').selectOption('8080');
  status.baseUrl='https://remote.example.org';
  cf.connections=0;
  await reload();
  await shown('الخدمة تعمل دون اتصال نشط بشبكة Cloudflare.');
  assert.equal(await domain.inputValue(),'draft.example.org');
  assert.equal(await page.locator('select').inputValue(),'8080');
  offline=true;
  await reload();
  await shown('تعذّر التحديث. تظهر آخر قراءة متاحة، أعد الفحص قبل التعديل.');
  assert.ok(await page.getByRole('button',{name:'حفظ الإعدادات'}).isDisabled());
  offline=false;
  cf.connections=4;
  await reload();
  await shown('4');
  assert.equal(await domain.inputValue(),'draft.example.org');
  assert.ok(await page.getByRole('button',{name:'حفظ الإعدادات'}).isEnabled());
  offline=true;
  await page.reload();
  await shown('إعادة المحاولة');
  offline=false;
  cf.serviceStatus='failed';
  cf.connections=null;
  status.nginx.port=null;
  await page.getByRole('button',{name:'إعادة المحاولة'}).click();
  await shown('فشلت');
  assert.equal(await domain.inputValue(),'remote.example.org');
  assert.equal(await page.locator('select').inputValue(),'');
  assert.equal(posts,0);
  assert.deepEqual(errors,[]);
  console.log('PASS Cloudflare UI: missing, zero, live, failure, retry, unknown port and preserved draft. No writes.');
} finally {
  await browser.close();
  server.close();
}
