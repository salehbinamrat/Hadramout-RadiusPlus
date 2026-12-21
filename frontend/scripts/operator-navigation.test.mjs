import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { compileFunction } from 'node:vm';
import ts from 'typescript';
import { visibleMenu, retired, allowAdminPage } from '../src/app/admin/navigation-access.ts';
import { readTasks, retryBody, queueMessage } from '../src/app/admin/settings/cron/deferred.ts';
import { sharedTicketCategories, sharedTicketMessages } from '../src/lib/ticket-policy.ts';

const root = new URL('../src/app/admin/', import.meta.url);
const source = readFileSync(new URL('AdminClientLayout.tsx', root),'utf8');
// Evaluate only declarative nav data. Replace icon JSX with a harmless literal.
const section = source.slice(source.indexOf('const dashboardMenuItem:'),source.indexOf('type TFn ='))
  .replace(/icon: <[^>]+\/>/g, 'icon: null');
const nav = ts.transpileModule(section,{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
const navigation = compileFunction(nav+';return { menuGroups, dashboardMenuItem, guideMenuItem }',['process']);
const { menuGroups, dashboardMenuItem, guideMenuItem } = navigation({env:{}});
const menu = [dashboardMenuItem, guideMenuItem, ...menuGroups.flatMap(group => group.items)];
const all = menu.flatMap(item => [item, ...(item.children ?? [])]);
const grants = [...new Set(all.map(entry => entry.requiredPermission).filter(Boolean).concat(
  ['invoices.create','customers.create','attendance.view','payroll.view']
))];
const links = (perms, global=false) => visibleMenu(menu,perms,global).flatMap(item =>
  (item.children || [item]).map(child => child.href));

test('every admin page has a permitted path or explicit retired decision, including deep links', t => {
  const paths = readdirSync(root,{ recursive:true }).filter(p => /(^|\/)page\.tsx$/.test(p))
    .map(p => '/admin/' + p.replace('page.tsx','')).map(p=>p.replace(/\/$/,''));
  for (const path of paths) assert.equal(allowAdminPage(path, all, grants, true), !retired(path), path);
  for (const href of links(grants,true)) {
    assert.ok(paths.includes(href.split('?')[0]),href);
    assert.equal(allowAdminPage(href.split('?')[0], all, grants, true),true,href);
  }
  t.diagnostic(JSON.stringify({ pages:paths.length, retired:paths.filter(retired).length,
    links:links(grants,true).length, scopedLinks:links(grants,false).length }));
});

test('sidebar, title search and URL policy honor independent grants and remove stale/global entries', () => {
  for (const href of ['/admin/network/vpn-server','/admin/freeradius/status','/admin/settings/cron',
    '/admin/system','/admin/management','/admin/technicians','/admin/collectors','/admin/collector-settlements','/admin/notifications']) {
    assert.equal(links(grants).includes(href),false,href);
    assert.equal(allowAdminPage(href,all,grants,false),false,href);
    assert.equal(links(grants,true).includes(href),true,href);
  }
  assert.deepEqual(links([]),['/admin/panduan']);
  assert.ok(links(['invoices.view']).includes('/admin/manual-payments'));
  assert.ok(!links(['invoices.edit']).includes('/admin/manual-payments'));
  assert.ok(links(['vouchers.view']).includes('/admin/hotspot/voucher'));
  assert.ok(links(['registrations.view']).includes('/admin/pppoe/registrations'));
  assert.equal(links(grants,true).includes('/admin/settings/isolation/templates'),false);
  assert.equal(allowAdminPage('/admin/pppoe/users/new', all,['customers.view'],false),false);
  assert.equal(allowAdminPage('/admin/pppoe/users/123',all,['customers.view'],false),true);
  assert.equal(allowAdminPage('/admin/pppoe/users/123',all,[],false),false);
  assert.equal(allowAdminPage('/admin/tickets/123',all,grants,true),false);
  assert.equal(allowAdminPage('/admin/unknown',all,grants,true),false);
  assert.equal(sharedTicketCategories,false);
  assert.equal(sharedTicketMessages,false);
});

test('queue review binds eligible attempts to the version seen and does not imply device completion', () => {
  const row = {id:'opaque',status:'DEAD',retryCount:3,canRetry:true,updatedAt:'2026-12-20T00:00:00.000Z'};
  const base = ['settings.view','settings.cron'];
  for (const [kind,view,edit,field] of [['external','dashboard.view','network.edit','taskId'],['radius','customers.view','customers.edit','queueId']]) {
    const perms=[...base,view,edit];
    const response=kind==='external'? {success:true,data:[row]} : {failedSyncs:[row]};
    const [task] = readTasks(kind, response);
    assert.deepEqual(retryBody(kind,task,perms,true),{[field]:task.id,updatedAt:task.updatedAt});
    assert.equal(retryBody(kind,task,perms,false),null);
    for (const missing of perms) assert.equal(retryBody(kind,task,perms.filter(p=>p!==missing),true),null);
    assert.equal(retryBody(kind,{...row,canRetry:false},perms,true),null);
    assert.equal(retryBody(kind,{...row,entityType:'local_cleanup'},perms,true),null);
    assert.equal(retryBody(kind,{...row,entityType:'disconnect_review'},perms,true),null);
    assert.throws(()=>readTasks(kind,{success:false}));
    assert.throws(()=>readTasks(kind,{success:true,data:[{}],failedSyncs:[{}]}));
  }
  assert.match(queueMessage({success:true,queued:true}),/لم يتأكد التنفيذ/);
  for(const result of [null,{success:true},{queued:true}]) assert.match(queueMessage(result),/لم يتأكد إدراج/);
});

test('antenna route is available by default, requires a live grant and honors explicit maintenance', () => {
  const path = '/admin/antennas';
  const disabled = navigation({env:{NEXT_PUBLIC_ANTENNAS_ENABLED:"off"}}).menuGroups.flatMap(g => g.items);
  assert.equal(allowAdminPage(path, disabled, grants, true),false);
  assert.equal(visibleMenu(disabled,grants,true).some(item => item.href===path),false);
  assert.equal(allowAdminPage(path,all,[],true),false);
  assert.equal(allowAdminPage(path,all,['antennas.view'],false),true);
  assert.ok(links(['antennas.view']).includes(path));
});
