import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync,mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parsePaymentAmount} from '../src/server/finance/payment-amount.ts';
import {resolveVoucherPricing,summarizeVoucherFinancials,resolveSubscriptionMonthlyPrice} from '../src/server/finance/historical-pricing.ts';
import {resolveVoucherPrintPassword,buildVisualA4PrintStyle} from '../src/lib/voucher-print-policy.ts';
const root=fileURLToPath(new URL('../../',import.meta.url));
const read=(file)=>readFileSync(path.join(root,file),'utf8');
const api=(part)=>read('backend/src/app/api/'+part+'/route.ts');

test('V24 release manifest and strict builds',()=>{
  for (const p of ['','backend/','frontend/','packages/shared-types/']) assert.equal(JSON.parse(read(p+'package.json')).version,read('VERSION').trim());
  assert.match(read('VERSION').trim(),/^24\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  for (const app of ['backend','frontend']) {
    assert.doesNotMatch(read(app+'/next.config.ts'),/ignoreBuildErrors:\s*true/);
    assert.match(read(app+'/tsconfig.json'),/"strict":\s*true/);
  }
  assert.ok(!existsSync(path.join(root,'frontend/src/middleware.ts')));
  assert.match(read('frontend/src/proxy.ts'),/await getToken/);
});
test('V24 monetary amounts are whole YER and never truncated',()=>{
  for(const n of ['500.00',500,'500.0','500']) assert.equal(parsePaymentAmount(n),500);
  for(const n of [null,undefined,'10.12','2e3',-50,0,10.1,2147483648,'10 2',false,{},['500']]) assert.equal(parsePaymentAmount(n),undefined);
});
test('V24 preserves zero and counts incomplete records despite current price changes',()=>{
  const v={snapshotSellingPrice:0,snapshotResellerFee:10,snapshotCostPrice:null,profile:{sellingPrice:300,costPrice:280,resellerFee:20}};
  assert.equal(resolveVoucherPricing(v).costPrice,null);
  const sum=summarizeVoucherFinancials([v]);
  assert.deepEqual([sum.totalSellingPrice,sum.totalResellerFee,sum.unestablishedCount,sum.legacyFallbackCount],[0,10,1,0]);
  assert.equal(resolveSubscriptionMonthlyPrice({snapshotMonthlyPrice:0,profile:{price:500}}),0);
  assert.equal(resolveSubscriptionMonthlyPrice({profile:{price:500}}),null);
});
test('V24 printing matches three credential modes and persisted A4 layout',()=>{
  assert.deepEqual(resolveVoucherPrintPassword('same','C',''),{mode:'same',passwordDisplay:'C',valid:true});
  assert.equal(resolveVoucherPrintPassword('username_only','C','X').passwordDisplay,'');
  assert.equal(resolveVoucherPrintPassword('different','C','D').passwordDisplay,'D');
  assert.equal(resolveVoucherPrintPassword('different','C','C').valid,false);
  assert.equal(resolveVoucherPrintPassword('same','C','X').valid,false);
  const style=buildVisualA4PrintStyle({a4:{columns:4,marginMm:8,gapMm:2}},'<div class="hr-voucher-card"></div>');
  assert.match(style,/width: auto !important; height: auto !important/);
  assert.match(style,/margin: 8mm/);assert.match(style,/repeat\(4/);
});
test('V24 invoice channels share the atomic receipt, callback and reservation contracts',()=>{
  const finance = name => read('backend/src/server/finance/' + name + '.ts');
  for (const source of [api('invoices'), api('pppoe/users/[id]/mark-paid'), finance('manual-receipt'), finance('gateway-invoice')]) {
    assert.match(source,/settleInvoice\(tx/);
  }
  assert.match(read('backend/src/server/services/payment/invoice-payment.service.ts'), /postGatewayInvoice\(/);
  assert.match(finance('settle-invoice'), /bookInvoiceReceipt\(tx/);
  assert.match(finance('settle-invoice'), /invoice\.updateMany/);
  assert.match(finance('settle-invoice'), /externalTask\.createMany/);
  assert.match(finance('manual-receipt'), /FOR UPDATE/);
  assert.match(api('manual-payments/[id]'), /decideManualReceipt/);
  assert.doesNotMatch(api('manual-payments/[id]'), /manualPayment\.delete/);
  const create=api('payment/create');
  assert.match(create,/orderNumber, paymentToken, totalAmount:amount/);
  assert.ok(create.indexOf('await reserveInvoicePayment')<create.indexOf('await createMidtransPayment'));
  assert.doesNotMatch(create,/response:\s*JSON\.stringify\(\{ paymentUrl|currency: 'IDR'/);
  const hook=api('payment/webhook');
  assert.equal((hook.match(/gatewayConfig\?\.isActive/g)||[]).length,5);
  assert.ok(hook.indexOf('await settleOrder(')>hook.indexOf('const receipt ='));
  assert.doesNotMatch(hook,/payload:\s*JSON\.stringify\(body\)/);
  assert.match(api('agent/generate-voucher'),/syncVoucherToRadius\([^\n]+, tx\)/);
});
test('V24 router separation, no speculative session close and scoped lists',()=>{
  for(const part of ['sessions/disconnect','radius/coa']) {
    const route=api(part);
    assert.match(route,/resolveSessionOperatorScope/);assert.match(route,/radiusTargets/);
    assert.match(route,/acctstoptime:\s*null/);assert.match(route,/radacct\.updateMany/);
  }
  assert.match(api('sessions/disconnect'),/if \(!result\.success\) throw/);
  assert.match(api('sessions'),/authMode === 'local'/);
  assert.doesNotMatch(api('sessions'),/radacct\.(update|create)/);
  assert.match(api('customers/with-location'),/buildPppoeScopeWhere/);
  assert.match(api('network/nodes'),/intersectRouterScope/);
  assert.match(api('hotspot/agent-report'),/snapshotResellerFee/);
  assert.match(api('hotspot/rekap-voucher'),/readVoucherRecap/);
  assert.match(api('settings/timezone'),/requirePermission\('settings.edit'\)/);
  assert.doesNotMatch(api('settings/timezone'),/execFile|x-internal-call/);
});
test('V24 migration, backup and rollback order; directory restoration before and after interrupted switch',()=>{
  const source=read('deploy/deploy.sh');
  const sequence=['trap rollback ERR','do as_app pm2 stop "$name"','bash "$LIB/db-backup-verify.sh"','tar -C verify-files -df config.tar','exec prisma migrate deploy','swap-dirs.sh" apply','wait_health 24.0.3','trap - ERR INT TERM HUP\nrm'];
  let index=0;
  for (const s of sequence) {const next=source.indexOf(s,index);assert.ok(next>index,s);index=next;}
  assert.match(read('frontend/vps-install/install-app.sh'),/"\$PRISMA_BIN" migrate deploy/);
  assert.match(read('frontend/vps-install/safe-update/db-backup-verify.sh'),/cmp -s .*triggers\.source/);
  const temp=mkdtempSync(path.join(tmpdir(),'v24-swap-'));
  try {
    const [app,stage,prev]=['app','stage','previous'].map(name=>path.join(temp,name));
    mkdirSync(app);mkdirSync(stage);
    writeFileSync(path.join(app,'VERSION'),'23');writeFileSync(path.join(stage,'VERSION'),'24');
    const swap=(op)=>execFileSync('bash',[path.join(root,'frontend/vps-install/safe-update/swap-dirs.sh'),op,app,stage,prev]);
    swap('apply');assert.equal(readFileSync(path.join(app,'VERSION'),'utf8'),'24');
    swap('restore');swap('restore');assert.equal(readFileSync(path.join(app,'VERSION'),'utf8'),'23');
    assert.equal(readFileSync(path.join(stage,'VERSION'),'utf8'),'24');
  } finally {rmSync(temp,{recursive:true,force:true});}
});

test('V24 installer accepts archive root, keeps UTC storage, sets Aden and omits confidential values from its summary',()=>{
  const temp=mkdtempSync(path.join(tmpdir(),'v24-installer-'));
  try {
    execFileSync('bash',['-ec',`
      export INSTALL_LOG_INITIALIZED=true APP_DIR="$1"
      unset DB_PASSWORD DB_ROOT_PASSWORD SYSTEM_TIMEZONE MYSQL_TZ_OFFSET
      source frontend/vps-install/common.sh
      check_directory
      [ "$SYSTEM_TIMEZONE" = Asia/Aden ] && [ "$MYSQL_TZ_OFFSET" = +00:00 ] || exit 1
      [ "\${#DB_PASSWORD}" = 48 ] && [ "\${#DB_ROOT_PASSWORD}" = 48 ] || exit 1
      [ "$DB_PASSWORD" != "$DB_ROOT_PASSWORD" ]
      first=$DB_PASSWORD
      source frontend/vps-install/common.sh
      [ "$first" = "$DB_PASSWORD" ]
      save_install_info DB_NAME test
      save_install_info DB_PASSWORD "$DB_PASSWORD"
      save_install_info CRON_SECRET private
      save_install_info ENCRYPTION_KEY private
    `,'bash',temp],{cwd:root, env:{PATH:process.env.PATH}});
    assert.equal(readFileSync(path.join(temp,'INSTALLATION_INFO.txt'),'utf8'),'DB_NAME=test\n');
    assert.match(read('backend/prisma/schema.prisma'),/timezone\s+String\?\s+@default\("Asia\/Aden"\)/);
    for(const file of ['install-pm2.sh','install-app.sh']) {
      assert.match(read('frontend/vps-install/'+file),/Asia\/Aden/);
    }
    assert.doesNotMatch(read('frontend/vps-install/vps-installer.sh'),/DB_ROOT_PASSWORD|DB_PASSWORD/);
  } finally {rmSync(temp,{recursive:true,force:true});}
});

test('V24 fresh setup preserves existing FreeRADIUS and requires a successful post-auth confirmation',()=>{
  const installer=read('frontend/vps-install/install-freeradius.sh');
  assert.doesNotMatch(installer,/remove_old_freeradius|killall -9|--purge|rm -rf \/etc\/freeradius/);
  assert.match(installer,/check_fresh_radius \|\| return 1\s+install_freeradius_packages \|\| return 1/);
  assert.match(installer,/freeradius -C .*?; then/);
  const site=read('backend/freeradius-config/sites-enabled/default');
  assert.equal(site,read('backend/freeradius-config/sites-available/default'));
  assert.match(site,/accounting \{\s+sql[\s\S]*?-rest/);
  assert.match(site,/post-auth \{[\s\S]*?rest \{\s+fail = reject\s+invalid = reject\s+\}\s+if \(&control:Auth-Type == Reject\)/);
  assert.match(api('radius/post-auth'),/await activateVoucher/);
});
