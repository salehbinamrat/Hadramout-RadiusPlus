import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const read = path => readFileSync(new URL('../src/'+path,import.meta.url),'utf8');

test('Arabic weekdays and relative times across portals, notifications and shared formatters',()=>{
  const load=createRequire(import.meta.url);
  const {ar}=load('date-fns/locale');
  const {formatInTimeZone}=load('date-fns-tz');
  const {formatDistance}=load('date-fns');
  const instant=new Date('2026-01-31T21:00:00Z');
  assert.equal(formatInTimeZone(instant,'Asia/Aden','EEEE d MMMM HH:mm',{locale:ar}),'الأحد 1 فبراير 00:00');
  assert.match(formatDistance(instant,new Date(instant.getTime()+90000),{locale:ar}),/\p{Script=Arabic}/u);
  for (const path of [
    'app/customer/CustomerClientLayout.tsx','app/agent/AgentLayoutClient.tsx',
    'app/technician/TechnicianPortalLayout.tsx','app/admin/whatsapp/history/page.tsx','lib/timezone.ts',
  ]) {
    const code=read(path);
    assert.match(code,/import \{ ar as arabicLocale \} from 'date-fns\/locale'/,path);
    assert.match(code,/locale: arabicLocale/,path);
  }
});

test('Arabic operator instructions, voucher payment, suspended subscribers and technician registration',()=>{
  for (const [page,copy] of [
    ['admin/network/vpn-server','التحكم في L2TP'],['admin/settings/isolation/mikrotik','تحديد عنوان الخادم'],
    ['evoucher/pay/[token]','طريقة استخدام الكرت'],['technician/(portal)/register','جارٍ تحميل البيانات'],
    ['admin/pppoe/stopped','المشتركون الموقوفون'],
  ]) assert.ok(read('app/'+page+'/page.tsx').includes(copy),page);
});

test('opening the WireGuard panel cannot submit server configuration',()=>{
  const page=read('app/admin/network/vpn-server/page.tsx');
  const opening=page.slice(page.indexOf('const openWgPanel ='),page.indexOf('const saveWgAssociation ='));
  assert.match(opening,/vps-wg-peer/);
  assert.doesNotMatch(opening,/vpn-server|method:\s*['"](PUT|POST|PATCH|DELETE)/);
  const save=page.slice(page.indexOf('const saveWgAssociation ='),page.indexOf('const handleWgAddPeer ='));
  assert.match(save,/await showConfirm[\s\S]*if \(!confirm[\s\S]*return;[\s\S]*method:'PUT'/);
});
