// node tests/phase5b-compare.lab.cjs before.ndjson after.ndjson > comparison.ndjson
const fs = require('node:fs');
const assert = require('node:assert/strict');
function read(path) {
  const data=fs.readFileSync(path,'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
  const start=data[0], finish=data.at(-1);
  assert.equal(start.event,'start');
  assert.equal(finish.event,'finish');
  assert.equal(finish.externalSocketAttempts,0);
  const requests=data.filter(r=>['measure','check'].includes(r.event));
  assert.equal(requests.length,220);
  assert.equal(requests.reduce((n,r)=>n+r.failed,0),finish.failures);
  return {start,finish,requests};
}
const before=read(process.argv[2]),after=read(process.argv[3]);
for(const field of ['hash','node','prisma','server','samples','concurrency','warmup']){
  assert.equal(before.start[field],after.start[field],field+' changed');
}
assert.ok(before.start.samples>=20,'Use 20 or more samples for both runs');
const summary = ({p95ms,ms,queryRange,bytesRange,httpFailures,failed,failureRate}) =>
  ({p95ms,ms,queryRange,bytesRange,httpFailures,failed,failureRate});
let tested=0;
after.requests.forEach((current,i)=>{
  const old=before.requests[i];
  for(const key of ['event','label','sessions','cards','payments','requests','expected']){
    assert.equal(old[key],current[key],key+' changed for '+current.label);
  }
  const {label,sessions,cards,payments,requests}=current;
  tested+=requests;
  console.log(JSON.stringify({label,sessions,cards,payments,requests,before:summary(old),after:summary(current)}));
});
console.log(JSON.stringify({event:'finish',requests:tested,before:before.finish.failures,after:after.finish.failures}));
if(after.finish.failures)process.exitCode=1;
