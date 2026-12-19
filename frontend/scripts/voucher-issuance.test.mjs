import {test} from 'node:test';
import assert from 'node:assert/strict';
import {issueStoragePrefix, issueVoucherParts, loadVoucherDrafts} from '../src/lib/voucher-issuance.ts';

const draft = {
  operatorId: 'operator1', batchCode: 'BATCH-012345678901234567890123',
  confirmed: 0, totalQuantity: 4000, options: {profileId: 'plan', codeLength: 6, codeType: 'numeric'},
};
const receipt = (body, issued) => ({
  batchCode: body.batchCode, part: body.part, count: body.quantity, totalQuantity: body.totalQuantity,
  issued, remaining: body.totalQuantity-issued,
});

test('Lost part 2 response resumes with the identical batch and part, using the last confirmed count', async()=>{
  const requests = [];
  let checkpoint = draft;
  const save = d => checkpoint = d;
  await assert.rejects(issueVoucherParts(draft, async body => {
    requests.push(body);
    if (body.part === 2) throw Error('lost reply');
    return receipt(body,2000);
  },save), /lost reply/);
  assert.equal(checkpoint.confirmed,2000);
  const key = issueStoragePrefix(draft.operatorId)+draft.batchCode;
  const storage = {length:1,key:()=>key,getItem:()=>JSON.stringify(checkpoint)};
  assert.deepEqual(loadVoucherDrafts(storage,'other-user'),[]);
  const [restored] = loadVoucherDrafts(storage,draft.operatorId);
  await issueVoucherParts(restored,async body => {
    requests.push(body);
    return receipt(body,4000);
  },save);
  assert.deepEqual(requests[1],requests[2]);
  assert.equal(requests.length,3);
  assert.equal(checkpoint.confirmed,4000);
});

test('Client accepts a later committed checkpoint, rejects a partial or mismatched receipt, and handles partial last parts', async()=>{
  const checkpoints = [];
  const save = d=>checkpoints.push(d.confirmed);
  await issueVoucherParts(draft,async body=>receipt(body,4000),save);
  assert.deepEqual(checkpoints,[4000]);
  for (const invalid of [{count:1},{batchCode:'other'},{issued:0},{part:2},{remaining:0}]) {
    await assert.rejects(issueVoucherParts(draft,async body=>({...receipt(body,2000),...invalid}),save));
  }
  assert.deepEqual(checkpoints,[4000]);
  const quantities = [];
  await issueVoucherParts({...draft,totalQuantity:25000},async body=>{
    quantities.push(body.quantity);
    return receipt(body,Math.min(body.part*2000,body.totalQuantity));
  },save);
  assert.deepEqual(quantities,[...Array(12).fill(2000),1000]);
  assert.equal(checkpoints.at(-1),25000);
});

test('requested first-device binding stops before submitting a saved batch', async () => {
  let calls = 0;
  const submit = async body => {
    calls++;
    assert.ok(!('lockMac' in body));
    return receipt(body, 4000);
  };
  for (const lockMac of [true, 'false', null]) {
    await assert.rejects(issueVoucherParts({ ...draft, options: { ...draft.options, lockMac } }, submit, () => {}), /ربط الكرت/);
  }
  assert.equal(calls, 0);
  await issueVoucherParts({ ...draft, options: { ...draft.options, lockMac: false } }, submit, () => {});
  assert.equal(calls, 1);
});
