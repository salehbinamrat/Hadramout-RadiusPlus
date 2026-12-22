// The browser intercepts every request, including navigation. No appliance is contacted.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const frontend = path.resolve(process.argv[2] || '.', 'frontend');
const paths = {admin:'/admin/login', technician:'/technician/login', collector:'/collector/login', agent:'/agent', customer:'/customer/login'};
const bundle = await build({
  stdin: {
    contents: `import { createRoot } from 'react-dom/client';
      import { LoginLinks } from './src/components/admin/LoginLinks';
      createRoot(document.querySelector('main')).render(<LoginLinks portals={['admin','technician','collector','agent','customer']} pairApps />);`,
    loader: 'tsx', resolveDir: frontend,
  },
  nodePaths:[path.join(path.dirname(fileURLToPath(import.meta.url)), 'node_modules')],
  tsconfig: path.join(frontend,'tsconfig.json'),
  bundle: true, write: false, jsx: 'automatic', platform: 'browser',
  define: {'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_API_URL':'""'},
});
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined});
try {
  for (const [width, origin, local] of [[393,'http://10.0.3.39',true], [1440,'https://isp.example.org:8443',false]]) {
    const page = await browser.newPage({viewport:{width,height:880},serviceWorkers:'block'});
    page.setDefaultTimeout(7000);
    const errors = [], requests = [];
    let failure = false;
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', async route => {
      const request = route.request();
      if (request.url() === origin + '/admin/management') {
        return route.fulfill({contentType:'text/html', body:'<html dir="rtl" lang="ar"><meta charset="utf-8"><main></main></html>'});
      }
      if (request.url() !== origin + '/api/admin/mobile-connection' || request.method() !== 'POST') {
        errors.push(request.url());
        return route.abort();
      }
      const body = request.postDataJSON();
      requests.push(body);
      if (failure) return route.fulfill({status:409,json:{error:'شهادة'}});
      const payload = JSON.stringify({role:body.role, origin:local?'https://10.0.3.39':origin});
      return route.fulfill({json:{payload,qr:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}});
    });
    await page.goto(origin + '/admin/management');
    await page.evaluate(() => {
      Object.defineProperty(navigator,'clipboard',{value:undefined});
      document.execCommand=()=>false;
    });
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const buttons = page.getByRole('button',{name:/^ربط التطبيق/});
    await buttons.first().waitFor();
    assert.equal(await buttons.count(),5);
    for (const [i, [role, path]] of Object.entries(paths).entries()) {
      assert.equal(await page.getByRole('link',{name:/فتح صفحة/}).nth(i).getAttribute('href'), origin + path);
      await buttons.nth(i).click();
      await page.getByRole('button',{name:'نسخ بيانات الربط'}).click();
      const copy = JSON.parse(await page.getByLabel('بيانات الربط',{exact:true}).inputValue());
      assert.equal(copy.role,role);
      assert.deepEqual(requests.at(-1),{origin:origin+path,role,local});
      assert.equal(await page.getByRole('img').count(),1);
    }
    failure=true;
    await buttons.first().click();
    await page.getByRole('alert').waitFor();
    assert.equal(await page.getByRole('img').count(),0);
    assert.equal(requests.length,6);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log(width,'PASS five portal paths, roles, certificate mode, manual copy and recovery');
  }
} finally { await browser.close(); }
