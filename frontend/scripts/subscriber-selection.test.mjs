import assert from 'node:assert/strict';
import test from 'node:test';
import { notificationReview, removeRows, subscriberCsv, toggleRows } from '../src/app/admin/pppoe/users/subscriber-selection.ts';

const users = Array.from({length:500},(_,i)=>({
  id:'u'+i, username:'login'+i, name:'اسم متكرر', password:'fixture-omit', phone:'', address:'=TEST,"lab"',
}));
const form = {notificationType:'invoice',notificationMethod:'both',userIds:users.map(user=>user.id)};
const recipients = users.map(user=>({
  userId:user.id, name:user.name, invoiceId:'invoice-'+user.id, invoiceNumber:'INV-'+user.id, reason:null,
}));

test('B06 | ten pages retain distinct IDs, frozen CSV and an ordered 500-recipient invoice preview',()=>{
  let selected=new Map();
  for(let offset=0;offset<500;offset+=50) selected=toggleRows(selected,users.slice(offset,offset+50));
  const snapshot=[...selected.values()];
  const review=notificationReview(snapshot,form,[...recipients].reverse());
  selected=toggleRows(selected,users.slice(0,50));
  assert.equal(selected.size,450);
  assert.equal(removeRows(selected,['u60']).size,449);
  assert.equal(snapshot.length,500);
  assert.deepEqual(review.request.userIds,form.userIds);
  assert.deepEqual(Object.values(review.request.invoiceIds),recipients.map(row=>row.invoiceId));
  const csv=subscriberCsv(snapshot,String);
  assert.equal(csv.split('\r\n').length,501);
  assert.ok(!csv.includes('fixture-omit'));
  assert.ok(csv.includes(`"'=TEST,""lab"""`));
});

test('B06 | reject stale, duplicate, missing and ambiguously billed recipients before sending',()=>{
  for(const replacement of [
    {userId:'foreign'}, {userId:users[2].id}, {name:'changed'},
    {invoiceId:null}, {invoiceId:recipients[2].invoiceId}, {invoiceNumber:' '},
  ]) {
    const modified=[{...recipients[0],...replacement},...recipients.slice(1)];
    assert.throws(()=>notificationReview(users,form,modified),/تغيّرت/);
  }
  assert.throws(()=>notificationReview(users,form,recipients.slice(1)),/تغيّرت/);
  const none=notificationReview(users,form,recipients.map(row=>({...row,reason:'لا توجد فاتورة مستحقة'})));
  assert.equal(none.skipped.length,500);
  assert.deepEqual(none.request.userIds,[]);
  assert.deepEqual(none.request.invoiceIds,{});
});
