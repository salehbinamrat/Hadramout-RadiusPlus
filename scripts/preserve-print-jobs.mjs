// Run with the application identity and no active print jobs. Never log voucher contents.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

function directory(root, relative) {
  let dir = root;
  for (const part of relative.split('/')) {
    dir = path.join(dir,part);
    const stat = fs.lstatSync(dir,{throwIfNoEntry:false});
    if (!stat) return null;
    if (!stat.isDirectory()) throw Error('Unexpected directory or symbolic link');
  }
  return dir;
}

export function preserveJobs(app, store) {
  if (fs.realpathSync(app)!==app || fs.realpathSync(store)!==store) throw Error('Unexpected path');
  const dest = fs.lstatSync(store);
  if (!dest.isDirectory() || dest.uid!==process.getuid() || (dest.mode & 0o077)) throw Error('Private store required');
  let copied = 0;
  for (const relative of ['.runtime-data/print-jobs','backend/.runtime-data/print-jobs',
      'backend/.next/standalone/backend/.runtime-data/print-jobs']) {
    const dir = directory(app,relative);
    if (!dir) continue;
    for (const name of fs.readdirSync(dir)) {
      if (!/^pj_[a-f0-9]{16}\.json$/.test(name)) continue;
      const src = path.join(dir,name), target = path.join(store,name);
      const st = fs.lstatSync(src);
      if (!st.isFile() || st.size > 32*1024*1024) throw Error('Invalid print record');
      const bytes = fs.readFileSync(src);
      let job;
      try { job = JSON.parse(bytes); } catch { throw Error('Unreadable print record'); }
      if (job?.id+'.json'!==name || !Array.isArray(job?.chunks) || !Array.isArray(job?.snapshotCodes))
        throw Error('Invalid print record');
      const existing = fs.lstatSync(target,{throwIfNoEntry:false});
      if (existing) {
        if (!existing.isFile() || !fs.readFileSync(target).equals(bytes)) throw Error('Print record conflict');
        continue;
      }
      const tmp = path.join(store,randomUUID()+'.tmp');
      fs.writeFileSync(tmp,bytes,{flag:'wx',mode:0o600,flush:true});
      try { fs.linkSync(tmp,target); copied++; } finally { fs.unlinkSync(tmp); }
    }
  }
  return copied;
}

if (process.argv[2]==='--installed' && process.argv[1]==='-') {
  console.log('PRINT_RECORDS_COPIED='+preserveJobs('/var/www/salfanet-radius','/var/data/salfanet/print-jobs'));
}
