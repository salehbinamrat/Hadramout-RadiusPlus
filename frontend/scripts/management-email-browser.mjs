// From the repository root with Playwright and esbuild available:
// node frontend/scripts/management-email-browser.mjs
// Real form, React Query and HTTP client. All requests stay inside the fixture.
import { build } from 'esbuild';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';

const frontend = resolve('frontend');
const stubs = {
  'next-auth/react': 'export const useSession=()=>window.session;',
  'next/link': 'export default function Link({children}){return <span>{children}</span>}',
  '@/components/cyberpunk/CyberToast': 'export const useToast=()=>({addToast:()=>{},confirm:()=>new Promise(resolve=>window.confirmDelete=resolve)});',
};
const bundle = await build({
  stdin: {
    contents: `
      import { createRoot } from 'react-dom/client';
      import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
      import ManagementPage from './src/app/admin/management/page';
      const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
      const root = createRoot(document.querySelector('main'));
      window.switchSession = (id, status='authenticated') => {
        window.session={status,data:{user:{id,role:'SUPER_ADMIN'},expires:id+'-session'}};
        root.render(<QueryClientProvider client={client}><ManagementPage/></QueryClientProvider>);
      };
      window.switchSession('manager');
    `,
    resolveDir: frontend, loader: 'tsx',
  },
  tsconfig: resolve(frontend, 'tsconfig.json'),
  bundle: true, write: false, jsx: 'automatic', minify: true, platform: 'browser',
  define: { 'process.env':'{}', 'process.env.NODE_ENV':'"production"', 'process.env.NEXT_PUBLIC_API_URL':'""' },
  plugins: [{name: 'fixture', setup(b) {
    b.onResolve({ filter: /.*/ }, ({path}) => {
      if (Object.hasOwn(stubs, path)) return {path, namespace: 'stub'};
    });
    b.onLoad({ filter: /.*/, namespace: 'stub' }, ({path}) => ({contents: stubs[path], loader: 'jsx', resolveDir: frontend}));
  }}],
});

const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || undefined});
try {
  for (const width of [393, 1440]) {
    const page = await browser.newPage({viewport:{width, height:900}});
    page.setDefaultTimeout(6000);
    const errors = [], writes = [], reads = [];
    page.on('pageerror', err => errors.push(err.message));
    const user = {id:'fixture', username:'office', email:null, role:'VIEWER', permissions:[], createdAt:'2026-01-01T00:00:00Z'};
    await page.route('**/*', route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><main></main></html>'});
      if (request.method() !== 'GET') {
        writes.push([request.method(),path,request.postData() ? request.postDataJSON() : null]);
        return route.fulfill({json:{success:true}});
      }
      const self = path.match(/^\/api\/admin\/users\/(manager|restricted|next)\/permissions$/);
      if (self) return route.fulfill({json:{success:true,userId:self[1],global:self[1]!=='restricted',
        permissions:['users.view','users.create','users.edit','users.delete']}});
      reads.push(path);
      const fixture = {
        '/api/admin/users': {users:[user]},
        '/api/permissions/role-templates': {templates:{VIEWER:['customers.view'], CUSTOMER_SERVICE:['customers.view']}},
        '/api/permissions': {permissions:{staff:[{id:'p1',key:'customers.view',name:'عرض المشتركين'},{id:'p2',key:'reports.view',name:'عرض التقارير'}]}},
        '/api/pppoe/areas': {areas:[{id:'north',name:'الشمال'}]},
        '/api/admin/users/fixture/permissions': {userId:'manager',subjectId:'fixture',permissions:user.permissions.length ? user.permissions : ['customers.view']},
      }[path];
      if (!fixture) return route.abort();
      return route.fulfill({json:{success:true,...fixture}});
    });
    await page.goto('http://localhost/');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const form = page.locator('form');
    const email = form.locator('input[type=email]');
    const submit = form.locator('button[type=submit]');
    const submitAndWait = async () => {
      await submit.click();
      await form.waitFor({state:'detached'});
      return writes.at(-1);
    };
    for (const role of ['CUSTOMER_SERVICE','MARKETING','FINANCE','VIEWER','SUPER_ADMIN']) {
      await page.getByRole('button',{name:'إضافة مستخدم',exact:true}).click();
      assert.match(await form.innerText(), /البريد الإلكتروني\s*\(اختياري\)/);
      assert.equal(await email.evaluate(e=>e.required), false);
      assert.equal(await form.evaluate(f=>f.checkValidity()), false);
      await form.locator('input[type=text]').fill('office-' + role);
      await form.locator('input[type=password]').fill('fixture-only');
      await form.locator('select').first().selectOption(role);
      const area = form.getByLabel('المنطقة المخصصة');
      if (role === 'SUPER_ADMIN') assert.equal(await area.count(),0);
      else await area.selectOption('north');
      if (role === 'VIEWER') {
        const view = form.getByLabel('عرض المشتركين');
        assert.equal(await view.isChecked(),true);
        await view.uncheck();
        assert.equal(await submit.isDisabled(),true);
        await form.getByLabel('عرض التقارير').check();
      }
      await email.fill('invalid');
      assert.equal(await form.evaluate(f=>f.checkValidity()),false);
      await email.fill('  ');
      assert.equal(await form.evaluate(f=>f.checkValidity()),true);
      const [method,path,body] = await submitAndWait();
      assert.equal(method,'POST');
      assert.equal(path,'/api/admin/users');
      assert.equal(body.role,role);
      assert.equal(Object.hasOwn(body,'email'),false);
      assert.equal(body.areaId, role === 'SUPER_ADMIN' ? undefined : 'north');
      assert.deepEqual(body.permissions, role === 'VIEWER' ? ['reports.view'] : undefined);
    }
    for (const value of ['worker@example.org', '']) {
      await page.getByTitle('تعديل',{exact:true}).first().click();
      assert.equal(await email.inputValue(),user.email ?? '');
      await email.fill(value);
      const [method,path,body] = await submitAndWait();
      assert.equal(method,'PUT');
      assert.equal(path,'/api/admin/users/fixture');
      assert.equal(Object.hasOwn(body,'password'),false);
      assert.equal(Object.hasOwn(body,'permissions'),false);
      assert.equal(Object.hasOwn(body,'areaId'),false);
      assert.equal(body.email,value || null);
      user.email = body.email;
      await page.reload();
      await page.addScriptTag({content:bundle.outputFiles[0].text});
    }
    user.permissions = ['reports.view'];
    await page.reload();
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.getByTitle('تعديل',{exact:true}).first().click();
    const roles = form.locator('select').first();
    await roles.selectOption('CUSTOMER_SERVICE');
    assert.equal(await form.getByLabel('عرض المشتركين').isChecked(),true);
    await roles.selectOption('VIEWER');
    assert.equal(await form.getByLabel('عرض التقارير').isChecked(),true);
    await form.getByLabel('المنطقة المخصصة').selectOption('north');
    const [, , assignment] = await submitAndWait();
    assert.equal(assignment.areaId,'north');
    assert.equal(Object.hasOwn(assignment,'permissions'),false);
    assert.equal(Object.hasOwn(assignment,'role'),false);
    await page.getByTitle('حذف',{exact:true}).first().click();
    await page.waitForFunction(() => typeof window.confirmDelete === 'function');
    await page.getByRole('button',{name:'إضافة مستخدم',exact:true}).click();
    await email.fill('old@example.org');
    const prior = reads.length;
    await page.evaluate(() => window.switchSession('restricted','loading'));
    await page.getByRole('status').waitFor();
    assert.equal(await form.count(),0);
    await page.evaluate(() => window.switchSession('restricted'));
    await page.getByRole('alert').waitFor();
    assert.equal(reads.length,prior);
    assert.equal(await page.getByText('office',{exact:true}).count(),0);
    user.username = 'new-account-only';
    await page.evaluate(() => window.switchSession('next'));
    await page.getByText(user.username,{exact:true}).first().waitFor();
    await page.evaluate(() => window.confirmDelete(true));
    await page.getByRole('button',{name:'إضافة مستخدم',exact:true}).click();
    assert.equal(await email.inputValue(),'');
    await form.getByLabel('المنطقة المخصصة').selectOption('north');
    for (const path of ['/api/admin/users','/api/pppoe/areas','/api/permissions','/api/permissions/role-templates']) {
      assert.ok(reads.slice(prior).includes(path),path);
    }
    assert.equal(writes.length,8);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log(width, 'PASS 5 office roles, optional email, branch, grants, session switch and late confirmation');
  }
} finally { await browser.close(); }
