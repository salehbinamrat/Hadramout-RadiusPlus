import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, rmSync, symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {updateStorage} from '../src/server/update-storage.ts'
import {validUpdateOffer} from '../../frontend/src/lib/server-update-panel-status.ts'

test('update panel does not count symlinks and rejects impossible storage readiness',()=>{
  const root=mkdtempSync(join(tmpdir(),'update-space-'))
  try {
    const name='.hadramout-previous-'+'a'.repeat(40)+'-'
    mkdirSync(join(root,name+'1'))
    symlinkSync(root,join(root,name+'2'))
    mkdirSync(join(root,'.hadramout-previous-broken'))
    assert.equal(updateStorage(root,root).retained,1)
    assert.equal(updateStorage(root,join(root,'missing')),null)
    const offer={storage:{appMiB:4096,backupMiB:4095,retained:1,enough:false},
      checks:{source:true,build:true,supervisor:true,publisher:true,recovery:true,space:false},
      ready:false,hasUpdate:false,approval:null,commits:[],localCommit:'unknown',remoteCommit:'unknown',mainCommit:'unknown'}
    assert.equal(validUpdateOffer(offer),true)
    assert.equal(validUpdateOffer({...offer,ready:true,checks:{...offer.checks,space:true}}),false)
    assert.equal(validUpdateOffer({...offer,storage:null}),true)
  } finally {rmSync(root,{recursive:true,force:true})}
})
