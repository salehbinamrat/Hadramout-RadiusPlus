import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {current,historical,summarize} from './radiusplus-ci-summary.mjs';

test('current RadiusPlus checks cannot silently skip, fail or disappear', () => {
  const needs = Object.fromEntries([...current,...historical].map(name =>
    [name,{result: current.includes(name) ? 'success' : 'skipped'}]));
  assert.ok(summarize(needs).valid);
  for (const job of current) for (const result of ['skipped','failure','cancelled',undefined]) {
    assert.equal(summarize({...needs,[job]:{result}}).valid,false,job);
  }
  assert.equal(summarize({...needs,'debian-independent-reboot-lab':{result:'success'}}).valid,false);
});
test('the summary accounts for every check-web job and both Debian rehearsals', () => {
  const yaml=readFileSync(new URL('../.github/workflows/check-web.yml',import.meta.url),'utf8');
  const jobs=[...yaml.split('\njobs:\n')[1].matchAll(/^  ([\w-]+):$/gm)].map(m=>m[1]).filter(n=>n!=='radiusplus-summary');
  const needs=yaml.split('\n  radiusplus-summary:')[1].match(/needs: \[([^\]]+)\]/)[1].split(', ');
  assert.deepEqual(jobs.sort(),[...current,...historical].sort());
  assert.deepEqual(needs.sort(),jobs);
  assert.match(yaml,/bash scripts\/radiusplus-switch-lab.sh/);
  assert.match(yaml,/debian-runtime-test.sh independent-fresh/);
});
