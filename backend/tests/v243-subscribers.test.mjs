import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { yemenMobile, yemenPhoneVariants } from '../src/lib/yemen-phone.ts';
import { subscriberColumns, accountColumns, importHeaders, csvCell, csvTemplate, parseCsv } from '../src/lib/subscriber-import.ts';

const source = file => fs.readFileSync(new URL(file, import.meta.url), 'utf8');
test('Phone formats and rejected inputs match across the two runtimes', () => {
  assert.equal(source('../src/lib/yemen-phone.ts'), source('../../frontend/src/lib/yemen-phone.ts'));
  const local = '7' + '3'.repeat(8);
  for (const p of ['', '0', '967', '00967', '+967']) {
    assert.equal(yemenMobile(p + local), '967' + local);
    assert.equal(yemenMobile(p + local, true), p.length < 3 ? null : '967' + local);
  }
  assert.equal(yemenMobile('+٩٦٧ ٧' + '٣'.repeat(8)), '967' + local);
  assert.equal(yemenMobile('۷' + '۳'.repeat(8)), '967' + local);
  for (const value of [null, undefined, 0, '', '  ', '+', '967', '7XX XXX XXX', '+1' + local, 'user-' + local, local + '0', local + '?text=']) {
    assert.equal(yemenMobile(value), null);
    assert.deepEqual(yemenPhoneVariants(value), []);
  }
  assert.ok(yemenPhoneVariants(local).includes('+' + '967' + local));
});

test('Arabic CSV and Excel templates contain the same fields and zero data records', () => {
  for (const columns of [subscriberColumns, accountColumns]) {
    const parsed = parseCsv(csvTemplate(columns));
    assert.equal(parsed.length, 1);
    const aliases = importHeaders(columns);
    assert.deepEqual(parsed[0].map(c => aliases[c.toLowerCase()]), columns.map(c => c.key));
  }
  for (const name of ['customers','users']) {
    const file = source('../src/app/api/pppoe/' + name + '/bulk/route.ts');
    assert.match(file, /generateExcelBuffer\(\[\], (account|subscriber)Columns/);
    assert.doesNotMatch(file, /sampleData/);
  }
});

test('CSV preserves blank IDs, embedded commas, quotes, newlines and trailing blanks', () => {
  const input = ['', 'أحمد، سالم', '', 'المكلا, "حضرموت"\nاليمن', ''];
  assert.deepEqual(parseCsv(input.map(csvCell).join(',') + '\r\n'), [input]);
  assert.deepEqual(parseCsv(',اسم,,عنوان,\n'), [['', 'اسم', '', 'عنوان', '']]);
  assert.throws(() => parseCsv('a,b\n"unclosed,b'));
  assert.throws(() => parseCsv('a,b\n1,2,3'));
  assert.throws(() => parseCsv('"a"z,b'));
});

test('No default phone or formatted example survives in executable application sources', () => {
  for (const root of ['backend/src', 'backend/prisma/seeds', 'frontend/src', 'frontend/public', 'mobile/admin_app/lib', 'mobile/agent_app/lib', 'mobile/collector_app/lib', 'mobile/customer_app/lib', 'mobile/technician_app/lib']) {
    const dir = new URL('../../'+root+'/', import.meta.url);
    for (const file of fs.readdirSync(dir, {recursive:true, withFileTypes:true})) {
      if (!file.isFile() || !/\.(?:tsx?|js|json|dart|html)$/.test(file.name)) continue;
      const path = file.parentPath+'/'+file.name;
      const text = fs.readFileSync(path,'utf8');
      // The public sidebar contact is a single, explicit destination. Do not
      // allow other numbers here or use it as a customer or form default.
      if (path === new URL('../../frontend/src/lib/hadramout-support.json', import.meta.url).pathname) {
        assert.deepEqual(JSON.parse(text), {whatsapp: '+967774660770', telegram: 'Salehbinzain'});
        continue;
      }
      assert.doesNotMatch(text, /(?:\+?967[ -]?|\b0?)7[0-9]{2}[ -]?[0-9]{3}[ -]?[0-9]{3}\b|\b(?:628|08)[0-9]{7,}\b|defaultPhone\s*[:=]\s*['"][0-9]+|(?:customerId|phone|adminPhone)['"]?\s*:\s*['"][A-Z-]*[0-9]{5}/,file.name);
    }
  }
});

function routeWith(db) {
  const mod={exports:{}};
  const compiled=ts.transpileModule(source('../src/app/api/customer/notifications/route.ts'), {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
  const deps={'@/server/db/client':{prisma:db},'next/server':{NextResponse:{json:(body,options)=>({body,status:options?.status??200})}}};
  vm.runInNewContext(compiled.outputText,{exports:mod.exports,require:id=>deps[id],URL,Date,console});
  return mod.exports;
}
const request=(query='', keys=[])=>({url:'https://example.invalid/'+query,headers:new Headers({authorization:'Bearer local'}),json:async()=>({eventKeys:keys})});
test('Notification read is bounded, deduplicated and idempotent in one write',async()=>{
  const calls=[];
  const route=routeWith({customerSession:{findFirst:async()=>({userId:'self',token:'local'})},pppoeUser:{findUnique:async()=>({id:'self'})},customerNotificationRead:{createMany:async arg=>calls.push(arg)}});
  for (const keys of [[], [''], ['notice-'], ['notice-x'.repeat(30)], [null], Array(101).fill('paid-a')]) assert.equal((await route.PATCH(request('',keys))).status,400);
  assert.equal(calls.length,0);
  assert.equal((await route.PATCH(request('',['paid-x','paid-x','notice-y']))).body.marked,2);
  assert.equal(calls.length,1);
  assert.equal(calls[0].skipDuplicates,true);
  assert.ok(calls[0].data.every(d=>d.userId==='self'));
});
test('Notification feed protects dates, bounds every parallel query and skips empty reads',async()=>{
  const calls=[];
  let outstanding=0, high=0;
  const model={findMany:async q=>{
    outstanding++;
    high=Math.max(high,outstanding);
    calls.push(q);
    await new Promise(resolve=>setImmediate(resolve));
    outstanding--;
    return [];
  }};
  const route=routeWith({customerSession:{findFirst:async()=>({userId:'self',token:'local'})},pppoeUser:{findUnique:async()=>({id:'self'})},
    invoice:model,manualPayment:model,ticketMessage:model,ticket:model,customerAppNotice:model});
  assert.equal((await route.GET(request('?since=invalid'))).status,400);
  assert.equal(calls.length,0);
  const result=await route.GET(request());
  assert.equal(result.status,200);
  assert.equal(result.body.unreadCount,0);
  assert.equal(high,6);
  assert.equal(calls.length,6);
  for (const q of calls) {
    assert.ok(q.take<=30 && q.select.id && q.orderBy[1].id==='desc');
    if (q.where.status === 'APPROVED' || q.where.status === 'REJECTED') assert.equal(q.where.invoice.userId,'self');
    assert.equal(q.where.userId ?? q.where.customerId ?? q.where.ticket?.customerId,'self');
  }
});

test('Plan import preserves Arabic fields and recognizes previously exported column names', async () => {
  const {profileHeader,profileHeaders} = await import('../../frontend/src/lib/pppoe-profile-csv.ts');
  assert.deepEqual(profileHeaders.map(profileHeader),['name','groupname','download','upload','price','hpp','ppn','validity','unit','description']);
  assert.equal(profileHeader('\uFEFFاسم الباقة'),'name');
  assert.equal(profileHeader('Group Name'),'groupname');
  assert.equal(profileHeader('Download (Mbps)'),'download');
});

test('Contact checks use exact matches within the operator scope and never expose account data', async () => {
  const mod={exports:{}};
  const queries=[];
  const compiled=ts.transpileModule(source('../src/app/api/pppoe/users/check-contact/route.ts'), {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
  const where={routerId:{in:['R-A','R-B']},areaId:'branch'};
  const deps={
    'next/server':{NextResponse:Response},
    '@/server/db/client':{prisma:{pppoeUser:{findFirst:async q=>{queries.push(q);return {id:'internal-only'};}}}},
    '@/server/middleware/api-auth':{requirePermission:async perm=>({authorized:perm==='customers.view',session:{}})},
    '@/server/auth/resolve-operator-scope':{resolveSessionOperatorScope:async()=>({})},
    '@/server/auth/tenant-scope':{buildPppoeScopeWhere:()=>({allowed:true,where})},
    '@/lib/yemen-phone':{yemenPhoneVariants},
  };
  vm.runInNewContext(compiled.outputText,{exports:mod.exports,require:k=>deps[k]});
  const post=body=>mod.exports.POST({json:async()=>body});
  assert.equal((await post({})).status,400);
  assert.equal((await post({phone:'invalid'})).status,400);
  assert.equal(queries.length,0);
  const first=await post({phone:'7'+'2'.repeat(8),idCardNumber:'3'.repeat(10)});
  assert.deepEqual(await first.json(),{phone:true,identity:true});
  assert.equal(first.headers.get('cache-control'),'no-store');
  assert.equal(queries.length,2);
  assert.ok(queries[0].where.AND[1].phone.in.length>=5);
  assert.equal(queries[1].where.AND[1].idCardNumber,'3'.repeat(10));
  for (const q of queries) {
    assert.equal(q.where.AND[0],where);
    assert.deepEqual(Object.keys(q.select),['id']);
  }
  const page=source('../../frontend/src/app/admin/pppoe/users/new/page.tsx');
  assert.match(page,/signal: controller.signal/);
  assert.match(page,/if \(!controller.signal.aborted\) setFormWarnings/);
  assert.doesNotMatch(page,/pppoeApi\.listUsers\(\{ search: formData/);
});

test('Installation helper builds only supported Debian commands and updates the checklist locally', () => {
  const html=source('../../frontend/production/install-wizard.html');
  const controls=Object.fromEntries(['env','feedback','progress','tip','command','copy','count'].map(id=>[id,{addEventListener(){}}]));
  const checks=Array.from({length:8},()=>({checked:false,addEventListener(){}}));
  const context={document:{getElementById:id=>controls[id],querySelectorAll:()=>checks}};
  vm.createContext(context);
  vm.runInContext(html.split('<script>')[1].split('</script>')[0],context);
  for(const env of ['vm','lxc','vps','bare']) {
    controls.env.value=env;
    vm.runInContext('updateCommand()',context);
    assert.equal(controls.command.textContent,'sudo bash frontend/vps-install/vps-installer-debian.sh --env '+env);
  }
  checks[0].checked=true;
  vm.runInContext('updateProgress()',context);
  assert.equal(controls.progress.value,1);
  assert.equal(controls.progress.max,8);
});

function loadWithMocks(file, mocks) {
  const exports = {};
  const js = ts.transpileModule(source(file), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(js, { exports, ...mocks });
  return exports;
}

test('Both invoice formats show the recorded settlement channel without fabricated cashier or subscriber values', async () => {
  for (const path of ['../src/lib/invoice-print.ts', '../../frontend/src/lib/invoice-print.ts']) {
    let html;
    const data = {
      company: { name: 'الشركة' }, customer: { name: 'المشترك' },
      invoice: { status: 'PAID', date: 'اليوم', number: 'TEST', dueDate: 'اليوم', paidAt: 'اليوم' },
      items: [], amountFormatted: 'صفر', paymentLink: 'https://example.invalid/',
    };
    const printer = loadWithMocks(path, {
      fetch: async () => ({ json: async () => ({ success: true, data }) }),
      window: { open: () => ({ document: { write: s => { html = s; }, close() {} } }) },
    });
    for (const print of [printer.printInvoiceStandard, printer.printInvoiceThermal]) {
      for (const [via, label] of [['transfer', 'تحويل بنكي'], ['gateway', 'بوابة دفع'], ['admin', 'اعتمدته الإدارة'], [null, 'غير محددة']]) {
        data.paidVia = via;
        html = '';
        await print('TEST', () => assert.fail('unexpected print failure'));
        assert.match(html, /lang="ar" dir="rtl"/);
        assert.ok(html.includes(label));
        assert.doesNotMatch(html, /المحصّل|رقم المشترك|Administrator|undefined/);
      }
    }
  }
});

test('Telegram help renders valid HTML hints only for enabled commands without an external request', async () => {
  let message;
  const bot = loadWithMocks('../src/server/services/notifications/telegram-bot.service.ts', {
    require: () => ({}),
    fetch: async (_url, options) => { message = JSON.parse(options.body).text; },
  });
  for (const enableRedaman of [true, false]) {
    for (const enableCekPelanggan of [true, false]) {
      message = '';
      const options = { enableStart: true, enableRedaman, enableCekPelanggan };
      assert.equal(await bot.processTelegramUpdate({ message: { chat: { id: 'lab' }, text: '/help' } }, options), true);
      assert.ok(message.includes('الأوامر المتاحة'));
      assert.equal(message.includes('/signal'), enableRedaman);
      assert.equal(message.includes('/subscriber'), enableCekPelanggan);
      assert.doesNotMatch(message.replace(/<\/?(?:b|i|code)>/g, ''), /[<>]/);
    }
  }
});
