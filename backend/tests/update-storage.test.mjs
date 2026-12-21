import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, rmSync, symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {cacheUpdateEstimate,requiredUpdateMiB,updateStorage} from '../src/server/update-storage.ts'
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

test('storage estimate includes both copies, mutable data, DB rehearsal and the worker reserve', () => {
  assert.equal(requiredUpdateMiB(1024,2048,3072),4096+2+6+15)
  assert.equal(requiredUpdateMiB(1,0,0),4097)
  for (const bad of [-1,Infinity,1.1,NaN,Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => requiredUpdateMiB(1024,0,bad))
  }
  const storage={appMiB:9200,backupMiB:5000,requiredMiB:8000,retained:2,enough:false}
  const checks={source:true,build:true,supervisor:true,publisher:true,recovery:true,space:false}
  const offer={storage,checks,ready:false,hasUpdate:false,approval:null,commits:[],localCommit:'unknown',remoteCommit:'unknown',mainCommit:'unknown'}
  assert.ok(validUpdateOffer(offer))
  assert.ok(!validUpdateOffer({...offer,checks:undefined}))
  assert.ok(!validUpdateOffer({...offer,checks:{...checks,space:true},ready:true,storage:{...storage,enough:true}}))
  for (const requiredMiB of [0,-1,4095,'8000',NaN]) {
    assert.ok(!validUpdateOffer({...offer,storage:{...storage,requiredMiB}}))
  }
})

test('share UI measurements only and invalidate on confirmation even if the probe fails', async () => {
  let count=0
  const estimate=cacheUpdateEstimate(async()=>{
    if (++count===3) throw Error('unavailable')
    return 6000+count
  })
  assert.deepEqual(await Promise.all([estimate(),estimate()]),[6001,6001])
  assert.equal(await estimate(true),6002)
  assert.equal(await estimate(true),null)
  assert.equal(await estimate(),6004)
})
