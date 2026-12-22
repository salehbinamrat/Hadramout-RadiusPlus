// Run like the existing browser fixtures, with Playwright and esbuild available.
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {strict as assert} from 'node:assert';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

const frontend=path.resolve(process.argv[2] || '.', 'frontend');
const bundle=await build({
  stdin:{contents:[
    "import {createRoot} from 'react-dom/client'",
    "import {CloudGatewayPanel} from './src/components/network/CloudGatewayPanel'",
    "createRoot(document.getElementById('root')).render(<CloudGatewayPanel/>)",
  ].join(';'),resolveDir:frontend,loader:'tsx'},
  bundle:true,write:false,jsx:'automatic',platform:'browser',format:'iife',outfile:'panel.js',
});
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
const host='8.8.4.4';
const plan={kind:'radiusplus-lightsail',version:1,host,port:'51820',subnet:'10.242.31.0/24'};
const json=data=>({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
try {
  for(const [width,dark,scale] of [[360,false,1],[360,true,1],[768,true,1],[1440,false,1],[768,false,2]]){
    const page=await browser.newPage({viewport:{width,height:920}});
    const requests=[],errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{requests.push(route.request().url());return route.abort();});
    page.setDefaultTimeout(5000);
    const file=ext=>bundle.outputFiles.find(f=>f.path.endsWith(ext)).text;
    await page.setContent('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><style>body{font-family:Arial,sans-serif;background:'+
      (dark?'#081621':'#f5f7f8')+';zoom:'+scale+'}#root{max-width:1040px;margin:auto}</style><body class="'+(dark?'dark':'')+'"><div id="root"></div></body></html>');
    await page.addStyleTag({content:file('.css')});
    await page.addScriptTag({content:file('.js')});
    const btn=name=>page.getByRole('button',{name,exact:true});
    const pair=page.locator('section.hr-pair');
    const field=name=>pair.getByLabel(name);
    const download=async name=>{
      const [artifact]=await Promise.all([page.waitForEvent('download'),btn(name).click()]);
      return {body:await readFile(await artifact.path(),'utf8'),file:artifact.suggestedFilename()};
    };
    await page.locator('.hr-gateway > summary').press('Enter');
    await btn('AWS Lightsail + Dell').press('Space');
    const load=field('استيراد خطة الربط');
    await load.setInputFiles(json({...plan,key:'DONT_ECHO'}));
    await pair.getByRole('alert').waitFor();
    assert.doesNotMatch(await pair.innerText(),/DONT_ECHO/);
    await load.setInputFiles(json(plan));
    await pair.getByText(/استُوردت الخطة/).waitFor();
    assert.equal(await field('عنوان IPv4 الثابت').inputValue(),host);
    assert.equal(await btn('تحميل قالب AWS').count(),0);
    await field('شبكات AWS').fill('172.20.0.0/16');
    await field('شبكات Dell').fill('10.242.31.128/25');
    await pair.getByText(/تتداخل شبكة النفق/).waitFor();
    assert.equal(await btn('تحميل قالب Dell').count(),0);
    await field('شبكات Dell').fill('١٩٢.١٦٨.١٥.٠/٢٤');
    assert.equal(await field('شبكات Dell').inputValue(),'192.168.15.0/24');
    const confirm=pair.getByRole('checkbox');
    assert.equal(await btn('تحميل قالب Dell').isDisabled(),true);
    await confirm.check();
    await pair.locator('summary').first().click();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    if(process.env.RP_SCREENSHOTS){
      await page.screenshot({path:path.join(process.env.RP_SCREENSHOTS,'pair-'+width+'-'+dark+'-'+scale+'.png'),fullPage:true});
    }
    assert.deepEqual(JSON.parse((await download('حفظ الخطة على جهازي')).body),plan);
    const hub=await download('تحميل قالب AWS'),mini=await download('تحميل قالب Dell');
    assert.equal(hub.file,'hrwg-lightsail.conf.txt');
    assert.equal(mini.file,'hrwg-dell.conf.txt');
    assert.match(mini.body,/Endpoint = 8\.8\.4\.4:51820/);
    assert.doesNotMatch(hub.body,/Endpoint/);
    for(const {body} of [hub,mini]){
      assert.match(body,/PrivateKey = <LOCAL_PRIVATE_KEY>/);
      assert.doesNotMatch(body,/192\.168|172\.20|PostUp|\/0\b/);
    }
    const report=hub=>json({at:Math.floor(Date.now()/1000),version:1,local:'10.242.31.'+(hub?1:2),
      port:hub?51820:51000,forward:false,peers:[{allowed:['10.242.31.'+(hub?2:1)],age:2,rx:true,tx:true}]});
    await field('تقرير خادم Dell').setInputFiles(report(true));
    await pair.getByRole('alert').waitFor();
    await field('تقرير خادم Dell').setInputFiles(report(false));
    await field('تقرير بوابة AWS').setInputFiles(report(true));
    await pair.getByText(/مؤشرات النفق متطابقة/).nth(1).waitFor();
    await field('منفذ WireGuard').fill('51821');
    assert.equal(await pair.getByText(/مؤشرات النفق متطابقة/).count(),0);
    assert.equal(await confirm.isChecked(),false);
    await btn('بوابة ومواقع بعيدة').click();
    assert.equal(await pair.count(),0);
    assert.equal(await btn('+ راوتر v7 مباشر').isVisible(),true);
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log('PASS Lightsail', width,dark?'dark':'light',scale,'x import, collision, export, side reports, reset, no network');
    await page.close();
  }
}finally{await browser.close();}
