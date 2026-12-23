// Read-only preflight. Never repair drift, seed an existing database or mark migrations applied.
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';

const script=fileURLToPath(import.meta.url);
const source=fileURLToPath(new URL('../',import.meta.url));
const manifest=JSON.parse(readFileSync(new URL('migrations-v24.json',import.meta.url),'utf8'));
const names=Object.keys(manifest);
const reject=()=>{throw new Error('سجل الهجرات غير مكتمل أو لا يطابق ملفات الحزمة. أوقف التحديث وراجع نسخة اختبار.');};

export function verifyMigrationFiles(root=source) {
  const folder=join(root,'backend/prisma/migrations');
  const entries=readdirSync(folder,{withFileTypes:true}).filter(x=>x.name!=='migration_lock.toml');
  if (names.length!==26 || entries.length!==names.length) reject();
  for(const item of entries) {
    if(!item.isDirectory() || !Object.hasOwn(manifest,item.name)) reject();
    const digest=createHash('sha256').update(readFileSync(join(folder,item.name,'migration.sql'))).digest('hex');
    if(digest!==manifest[item.name]) reject();
  }
  return names.length;
}

// Input is the non-rolled-back rows ordered by start time. Equal timestamps may
// be returned in any order by MariaDB. Check monotonic time in the qualified sequence.
export function checkMigrationHistory(input,mode) {
  // Published versions 24.0.0–24.0.3 have nine migrations. Check those
  // exact inputs before upgrading, and all twenty-six after applying this branch.
  const count=mode==='complete'?names.length:
    mode==='airmax'?25:mode==='login'?24:mode==='settlement'?23:mode==='profiles'?22:mode==='credit'?21:mode==='cash'?20:mode==='distribution'?19:mode==='topup'?18:mode==='pause'?17:mode==='starlink'?16:mode==='vouchers'?15:mode==='inventory'?14:mode==='phase05b'?13:mode==='phase05a'?12:mode==='phase02'?10:mode==='23.0.0'?6:['24.0.0','24.0.1','24.0.2','24.0.3'].includes(mode)?9:0;
  if (!count) reject();
  const seen=new Map();
  for(const line of input.trimEnd().split(/\r?\n/)) {
    const fields=line.split('\t');
    const [name,digest,done,started]=fields;
    if(fields.length!==4 || !Object.hasOwn(manifest,name) || seen.has(name) ||
       digest!==manifest[name] || done!=='1' || !/^\d{14}\.\d{6}$/.test(started)) reject();
    seen.set(name,started);
  }
  if(seen.size!==count) reject();
  let last='';
  for(const name of names.slice(0,count)) {
    const instant=seen.get(name);
    if(!instant || instant<last) reject();
    last=instant;
  }
  return count;
}
if (process.argv[1] && resolve(process.argv[1])===script) {
  try {
    const mode=process.argv[2];
    const count=verifyMigrationFiles(process.argv[3] ? resolve(process.argv[3]) : source);
    if (mode==='files') console.log('ملفات الهجرات مطابقة',count);
    else console.log('الهجرات المكتملة المطابقة',checkMigrationHistory(readFileSync(0,'utf8'),mode));
  } catch {
    console.error('تعذر إثبات تطابق الهجرات مع الإصدار. توقّفت العملية دون محاولة تصحيح تلقائية.');
    process.exitCode=1;
  }
}
