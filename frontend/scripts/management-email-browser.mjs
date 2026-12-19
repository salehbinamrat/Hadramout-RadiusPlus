// From the repository root with Playwright and esbuild available:
// node frontend/scripts/management-email-browser.mjs
// Real form, React Query and HTTP client. All requests stay inside the fixture.
import { build } from 'esbuild';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';

const frontend = resolve('frontend');
const stubs = {
  'next-auth/react': "export const useSession=()=>({data:{user:{role:'SUPER_ADMIN'}}});",
  'next/link': 'export default function Link({children}){return <span>{children}</span>}',
  '@/hooks/usePermissions': 'export const usePermissions=()=>({hasPermission:()=>true});',
  '@/components/cyberpunk/CyberToast': 'export const useToast=()=>({addToast:()=>{}});',
};
const bundle = await build({
  stdin: {
    contents: `
      import { createRoot } from 'react-dom/client';
      import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
      import ManagementPage from './src/app/admin/management/page';
      const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
      createRoot(document.querySelector('main')).render(
        <QueryClientProvider client={client}><ManagementPage/></QueryClientProvider>);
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
    const errors = [], writes = [];
    page.on('pageerror', err => errors.push(err.message));
    const user = {id:'fixture', username:'office', email:null, role:'VIEWER', permissions:[], createdAt:'2026-01-01T00:00:00Z'};
    await page.route('**/*', route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><main></main></html>'});
      if (request.method() !== 'GET') {
        writes.push([request.method(),path,request.postDataJSON()]);
        return route.fulfill({json:{success:true}});
      }
      const fixture = {
        '/api/admin/users': {users:[user]},
        '/api/permissions/role-templates': {templates:{}},
        '/api/permissions': {permissions:{}},
        '/api/pppoe/areas': {areas:[]},
        '/api/admin/users/fixture/permissions': {permissions:[]},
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
      await form.locator('select').selectOption(role);
      await email.fill('invalid');
      assert.equal(await form.evaluate(f=>f.checkValidity()),false);
      await email.fill('  ');
      assert.equal(await form.evaluate(f=>f.checkValidity()),true);
      const [method,path,body] = await submitAndWait();
      assert.equal(method,'POST');
      assert.equal(path,'/api/admin/users');
      assert.equal(body.role,role);
      assert.equal(Object.hasOwn(body,'email'),false);
    }
    for (const value of ['worker@example.org', '']) {
      await page.getByTitle('تعديل',{exact:true}).first().click();
      assert.equal(await email.inputValue(),user.email ?? '');
      await email.fill(value);
      const [method,path,body] = await submitAndWait();
      assert.equal(method,'PUT');
      assert.equal(path,'/api/admin/users/fixture');
      assert.equal(Object.hasOwn(body,'password'),false);
      assert.equal(body.email,value || null);
      user.email = body.email;
      await page.reload();
      await page.addScriptTag({content:bundle.outputFiles[0].text});
    }
    assert.equal(writes.length,7);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log(width, 'PASS 5 office roles without email, invalid input blocked, address added and cleared');
  }
} finally { await browser.close(); }
