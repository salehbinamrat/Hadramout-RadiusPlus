import test from 'node:test'
import assert from 'node:assert/strict'
import { panelPrerequisites } from '../src/server/panel-prerequisites.ts'
import { validUpdateOffer } from '../../frontend/src/lib/server-update-panel-status.ts'

const host = {source:true, build:true, supervisor:true, publisher:true, recovery:true, space:true}
const storage = {appMiB:10800, backupMiB:8192, retained:1, requiredMiB:8000, enough:true}
const empty = {hasUpdate:false, approval:null, commits:[], localCommit:'unknown', remoteCommit:'unknown', mainCommit:'unknown'}
const verify = (state,ready) => {
  assert.equal(state.ready, ready)
  assert.equal(validUpdateOffer({...empty,...state}),true)
  assert.equal(validUpdateOffer({...empty,...state,ready:!ready}),false)
}
test('each independent panel requirement blocks a posted update',()=>{
  verify(panelPrerequisites(host,storage,true,true,true),true)
  for (const key of ['source','build','supervisor','publisher','recovery'])
    verify(panelPrerequisites({...host,[key]:false},storage,true,true,true),false)
  for (const values of [[false,true,true],[true,false,true],[true,true,false]])
    verify(panelPrerequisites(host,storage,...values),false)
  verify(panelPrerequisites(host,null,true,true,true),false)
  verify(panelPrerequisites(host,{...storage,backupMiB:7999,enough:false},true,true,true),false)
})
test('the 4 GiB floor alone never replaces a real size estimate',()=>{
  const state=panelPrerequisites(host,{...storage,requiredMiB:null},true,true,true)
  verify(state,false)
  assert.equal(validUpdateOffer({...empty,...state,checks:{...state.checks,measurement:true},ready:true}),false)
  assert.equal(validUpdateOffer({...empty,...state,checks:{...state.checks,accounting:'yes'}}),false)
  assert.equal(validUpdateOffer({...empty,...state,checks:{...state.checks,sameOrigin:undefined}}),false)
})
test('an absent or unverified tag cannot authorize an update',()=>{
  const from='a'.repeat(40),target='b'.repeat(40)
  const state={...panelPrerequisites(host,storage,true,true,true),hasUpdate:true,commits:[],
    localCommit:from,mainCommit:target,remoteCommit:target,approval:{commit:target,archiveSha256:'f'.repeat(64)}}
  assert.ok(validUpdateOffer({...state,tagPresent:true}))
  for(const tagPresent of [null,false,'true']) assert.ok(!validUpdateOffer({...state,tagPresent}))
})
