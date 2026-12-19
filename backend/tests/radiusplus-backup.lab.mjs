// Run under tsx and react-server conditions, in a fresh Node process with temporary data only.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

test('FreeRADIUS archives survive same-second backups, validation failures and rotation',async t=>{
  const home=mkdtempSync(join(tmpdir(),'radiusplus-config-lab-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const config=join(home,'3.0');
  mkdirSync(config);
  writeFileSync(join(home,'pnpm-workspace.yaml'),'packages: []');
  process.env.SALFANET_APP_DIR=home;
  process.env.SALFANET_FR_DIR=config;
  process.env.SALFANET_FR_BACKUP_DIR=join(home,'backups-test');
  const {backupPath,backupDir,createBackup,listBackups,saveUploadedBackup,validateArchive}=
    await import('../src/server/services/freeradius-backup.service.ts');
  assert.equal(backupDir(),join(home,'backups-test'));
  const names=[];
  for (let i=0;i<2;i++) {
    writeFileSync(join(config,'clients.conf'),'# fixture '+i);
    names.push(createBackup());
  }
  assert.notEqual(names[0],names[1]);
  for (const [i,name] of names.entries()){
    const file=backupPath(name);
    assert.equal(validateArchive(file),null);
    assert.equal(execFileSync('tar',['-xOzf',file,'3.0/clients.conf'],{encoding:'utf8'}),'# fixture '+i);
  }
  const bytes=readFileSync(backupPath(names[0]));
  const upload=saveUploadedBackup('sample.tar.gz',bytes);
  assert.notEqual(upload,saveUploadedBackup('sample.tar.gz',bytes));
  assert.throws(()=>saveUploadedBackup('sample.tar.gz',Buffer.alloc(0)));
  assert.deepEqual(readFileSync(backupPath(upload)),bytes);
  assert.equal(listBackups().length,4);
  mkdirSync(join(backupDir(),'directory.tar.gz'));
  for(let i=0;i<16;i++)createBackup('lab');
  const files=listBackups();
  assert.equal(files.length,15);
  assert.equal(new Set(files.map(f=>f.name)).size,15);
  assert.ok(files.every(f=>f.size>0 && f.name!=='directory.tar.gz'));
});
