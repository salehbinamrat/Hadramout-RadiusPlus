// Run with the repo root as argument and esbuild + Playwright available.
// Real portal forms, layout and API client. HTTP, routing and chrome are isolated fixtures.
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const frontend = path.resolve(process.argv[2] ?? '.', 'frontend');
const entry = `
  import {useState} from 'react';
  import {createRoot} from 'react-dom/client';
  import {apiAgent} from './src/lib/api/client';
  import Layout from './src/app/agent/AgentLayoutClient';
  import Sessions from './src/app/agent/sessions/page';
  import Login from './src/app/agent/page';
  function App() {
    const [route, set] = useState(location.pathname);
    window.route = route;
    window.navigate = set;
    return <Layout>{route === '/agent' ? <Login/> :
      <><Sessions/><button id="private" onClick={() => apiAgent('/api/agent/notifications').catch(() => {})}>خاص</button></>}</Layout>;
  }
  createRoot(document.getElementById('root')).render(<App/>);
`;
const {outputFiles} = await build({
  stdin: {contents:entry, resolveDir:frontend, loader:'tsx'},
  bundle:true, write:false, jsx:'automatic', platform:'browser', format:'iife',
  tsconfig:path.join(frontend,'tsconfig.json'),
  define:{'process.env':'{}','process.env.NODE_ENV':'"production"', 'process.env.NEXT_PUBLIC_API_URL':'"https://other.invalid"'},
  plugins:[{name:'fixture',setup(b) {
    b.onResolve({filter:/^@\/lib\/api$/},()=>({path:path.join(frontend,'src/lib/api/client.ts')}));
    b.onResolve({filter:/^@\/components\/agent\/NotificationDropdown$/},()=>({path:path.join(frontend,'src/components/agent/NotificationDropdown.tsx')}));
    b.onResolve({filter:/^@\/hooks\/useVisibleRead$/},()=>({path:path.join(frontend,'src/hooks/useVisibleRead.ts')}));
    b.onResolve({filter:/^(next\/|@tanstack\/|@\/components\/|@\/hooks\/|@\/lib\/(timezone|sweetalert|sanitize-html)$|date-fns)/},
      ()=>({path:'ui',namespace:'stub'}));
    b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:`
      const empty=()=>null, passthrough=({children})=>children;
      export default passthrough;
      const router={replace:route=>window.navigate(route)}, client={clear:()=>{}};
      export const usePathname=()=>window.route, useRouter=()=>router, useQueryClient=()=>client;
      export const HadramoutBrand=empty, LoginLogo=empty, ThemeSwitcher=empty, CyberToastProvider=passthrough;
      export const useTranslation=()=>({t:k=>k}), useToast=()=>({addToast:empty}), registerGlobalToast=empty, registerGlobalConfirm=empty;
      export const ar={}, formatWIB=empty, nowWIB=()=>new Date(), formatInTimeZone=empty, getCurrentTimezone=empty, showError=empty, sanitizeHtml=()=> '';
    `}));
  }}],
});
const server = createServer();
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined});
try {
  const context = await browser.newContext({viewport:{width:393,height:860}});
  context.setDefaultTimeout(6000);
  const errors = [], calls = [], pages = [];
  let marked=false, notices=0, finishOld;
  const delayed = new Promise(resolve=>{finishOld=resolve;});
  let otp = false, online = false, active = false, attempt = 0;
  const agent = { id:'fixture', name:'موزع المختبر', balance:120, phone:'967711111111' };
  const binding = '10000000-0000-4000-8000-000000000001';
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin = 'http://127.0.0.1:'+server.address().port;
  server.on('request',async (request,response) => {
    const url = new URL(request.url,origin), {headers} = request;
    const reply = ({status=200,json,headers={}}) => {
      response.writeHead(status,{'Content-Type':'application/json',...headers});
      response.end(JSON.stringify(json));
    };
    if (headers.host!==new URL(origin).host) return reply({status:403});
    if (headers['sec-fetch-dest']==='document') {
      response.writeHead(200,{'Content-Type':'text/html; charset=utf-8', 'Content-Security-Policy':"connect-src 'self'"});
      return response.end('<!doctype html><html dir="rtl"><body><div id="root"></div></body></html>');
    }
    if (url.pathname === '/api/public/company') return reply({json:{success:true,company:{}}});
    if (!url.pathname.startsWith('/api/agent/')) return reply({status:404});
    const op = url.pathname.split('/').pop();
    calls.push(op);
    if (headers.authorization || headers['sec-fetch-site'] !== 'same-origin') errors.push('unexpected authorization channel');
    const marker = headers['x-hadramout-agent'];
    if (marker !== (['login','verify-otp','dashboard'].includes(op)?'portal':binding)) errors.push('wrong binding');
    if (op==='login' || op==='verify-otp') {
      if (op==='login' && otp) return reply({json:{requireOTP:true,challengeId:'fixture',phone:agent.phone}});
      let body='';
      for await (const chunk of request) body+=chunk;
      if (op==='verify-otp' && JSON.parse(body).challengeId!=='fixture') errors.push('challenge missing');
      active=true;
      return reply({headers:{'set-cookie':'hadramout_agent_session=fixture; Path=/; Secure; HttpOnly; SameSite=Lax'},json:{success:true,agent}});
    }
    if (active && !headers.cookie?.includes('hadramout_agent_session=fixture')) errors.push('missing cookie');
    if (op==='dashboard' && active && url.search==='?view=identity') return reply({json:{agent,binding}});
    if (op==='sessions' && active) {
      if (request.method !== 'POST' || url.search) errors.push('invalid search transport');
      let body='';
      for await (const chunk of request) body+=chunk;
      const query=JSON.parse(body);
      pages.push(query);
      if (query.search==='older') await delayed;
      if (query.search==='outage') return reply({status:503,json:{error:'offline'}});
      const second=query.after==='9007199254740993';
      const username=query.search || (second ? 'second-card' : 'first-card');
      const sessions=[{id:second?'2':'9007199254740993', username, uploadFormatted:'0 B', downloadFormatted:'—',durationFormatted:'3m'}];
      return reply({json:{sessions, stats:{total:2400,upload:'0',download:null},partial:false,
        nextCursor:second || query.search ? null : sessions[0].id}});
    }
    if (op==='notifications' && active && request.method==='PUT') {
      let body='';
      for await (const chunk of request) body+=chunk;
      marked = JSON.parse(body)?.notificationIds?.[0] === 'previous';
      return reply({json:{success:marked}});
    }
    if (op==='notifications' && active && url.searchParams.get('limit')==='10') {
      notices++;
      const older = url.searchParams.get('after')==='latest';
      const id = older ? 'previous' : 'latest';
      return reply({json:{success:true,unreadCount:marked?0:1,nextCursor:older?null:'latest',notifications:[
        {id,type:'test',title:id,message:'notice',createdAt:'2026-01-01T00:00:00Z',isRead:!older||marked},
      ]}});
    }
    if (op==='logout') {
      attempt++;
      if (!online) return response.destroy();
      active=false;
      return reply({headers:{'set-cookie':'hadramout_agent_session=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax'},json:{success:true}});
    }
    return reply({status:401,json:{error:'expired'}});
  });
  async function tab(route) {
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+route);
    if (route==='/agent') await page.evaluate(()=>{
      localStorage.setItem('agentToken','obsolete');
      localStorage.setItem('agentData','invalid');
    });
    await page.addScriptTag({content:outputFiles[0].text});
    return page;
  }
  const page=await tab('/agent');
  const phone=page.locator('input[type=tel]');
  async function login() {
    await phone.fill('+967711111111');
    await page.locator('input[type=password]').fill('fixture-password');
    await page.locator('button[type=submit]').click();
    if (otp) {
      await page.locator('input[type=text]').fill('123456');
      await page.locator('button[type=submit]').click();
    }
    await page.locator('#private').waitFor();
    assert.equal(await page.evaluate(()=>document.cookie), '');
    assert.equal(await page.evaluate(()=>localStorage.length + sessionStorage.length),0);
  }
  await login();
  const bell=page.getByRole('button',{name:'الإشعارات',exact:true});
  await page.getByText('first-card',{exact:true}).first().waitFor();
  await page.getByText('صفحة 1 · 1 من 2400').waitFor();
  await bell.click();
  await page.getByText('latest',{exact:true}).waitFor();
  await page.setViewportSize({width:1440,height:900});
  await page.getByText('latest',{exact:true}).waitFor();
  assert.equal(await bell.count(),1);
  assert.equal(notices,1);
  await page.getByRole('button',{name:'الأقدم'}).click();
  await page.getByText('previous',{exact:true}).waitFor();
  const reread = page.waitForResponse(r=>r.url().includes('after=latest') && r.status()===200);
  await page.getByRole('button',{name:'تحديد كمقروء',exact:true}).click();
  await reread;
  assert.ok(marked);
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'التالية'}).click();
  await page.getByText('second-card',{exact:true}).first().waitFor();
  assert.equal(pages.at(-1).after,'9007199254740993');
  const search=page.getByRole('searchbox');
  const oldRequest=page.waitForRequest(req=>req.postData()?.includes('older'));
  await search.fill('older');
  await oldRequest;
  await search.fill('fresh');
  await page.getByText('fresh',{exact:true}).first().waitFor();
  finishOld();
  assert.equal(pages.at(-1).after,undefined);
  assert.equal(await page.getByText('older',{exact:true}).count(),0);
  // Simulate the visibility API without relying on a window manager.
  const visibility = hidden => page.evaluate(value => {
    Object.defineProperty(document,'hidden',{configurable:true,value});
    document.dispatchEvent(new Event('visibilitychange'));
  },hidden);
  await visibility(true);
  const beforePause = pages.length;
  await search.fill('paused');
  await page.waitForTimeout(450);
  assert.equal(pages.length,beforePause);
  await visibility(false);
  await page.getByText('paused',{exact:true}).first().waitFor();
  assert.equal(pages.length,beforePause+1);
  await search.fill('outage');
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByText('fresh',{exact:true}).count(),0);
  await search.fill('');
  await page.getByText('first-card',{exact:true}).first().waitFor();
  await page.setViewportSize({width:393,height:860});
  const second=await tab('/agent/dashboard');
  await second.locator('#private').waitFor();
  await page.getByRole('button',{name:'تسجيل الخروج من جميع الأجهزة'}).click();
  await page.getByRole('alert').waitFor();
  assert.equal(await page.locator('#private').count(),0);
  assert.equal(await second.locator('#private').count(),1);
  const offlineAttempts = attempt;
  assert.ok(offlineAttempts >= 1);
  online=true;
  await page.getByText('إعادة المحاولة').click();
  await phone.waitFor();
  await second.locator('input[type=tel]').waitFor();
  assert.equal(attempt,offlineAttempts+1);
  assert.equal((await context.cookies()).length,0);
  otp=true;
  await login();
  await page.locator('#private').click();
  await phone.waitFor();
  assert.ok(calls.includes('verify-otp') && calls.includes('notifications'));
  assert.deepEqual(errors,[]);
  console.log('PASS agent portal: cookie, OTP, legacy storage, failed logout, retry, two tabs, expiration, session search, stale requests, hidden tab, single responsive bell');
} finally {
  server.close();
  await browser.close();
}
