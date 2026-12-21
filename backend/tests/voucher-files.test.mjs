import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { buffer } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { readVoucherFile } from '../src/server/services/radius/voucher-file.ts';
import { voucherTemplate } from '../src/server/services/radius/voucher-template.ts';
import { ImportFormatError } from '../src/server/services/radius/voucher-import.ts';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const read = (data, kind='csv', fallback='same') => readVoucherFile('cards.' + kind, Buffer.from(data), fallback);
async function pdf(fill) {
  const doc = new PDFDocument();
  const data = buffer(doc);
  fill(doc);
  doc.end();
  return data;
}

test('mixed User Manager states use only the credentials and selected package', async () => {
  const parsed = await read('\ufeffname,password,status,profile,usedSeconds\r\n٠٠۱٢," a,١ ",ACTIVE,old,250\r\n0002,,unused,new,0\r\n0002,,unused,new,0');
  assert.deepEqual(parsed.cards, [
    {line:2, code:'0012', password:' a,١ ', voucherType:'different'},
    {line:3, code:'0002', password:null, voucherType:'same'},
  ]);
  assert.deepEqual(parsed.repeated,[4]);
  assert.equal(parsed.ignored,3);
  assert.equal((await read('رقم الكرت\tكلمة المرور\n00A\tpa ss', 'txt')).cards[0].password, 'pa ss');
  assert.deepEqual((await read('001\n002\n','txt','username_only')).cards.map(c=>c.voucherType), ['username_only','username_only']);
  assert.equal((await read('username;password;voucherType\nAb;;username-only')).cards[0].voucherType, 'username_only');
});

test('reject ambiguous input, malformed files and oversized batches before writing anything', async () => {
  for (const [data,kind] of [
    ['code,username\n001,002'], ['code,password\n004,x\n004,y'], ['user,password\n001,"abc'], ['001\n00\u0000'],
    ['code\n1.2E+10'], ['code,password'], ['\n'], ['a','xls'], ['a','xlsx'], ['a','pdf'], ['%PDF-corrupt','pdf'],
    ['PK\u0003\u0004corrupt','xlsx'], [Buffer.alloc(4*1024*1024+1)], [Array.from({length:2001},(_,i)=>i).join('\n')],
  ]) await assert.rejects(read(data,kind),ImportFormatError);
});

test('real XLSX template, text and display padding survive, formulae and rounded numbers fail', async () => {
  const w = new ExcelJS.Workbook();
  await w.xlsx.load(await voucherTemplate());
  const s = w.worksheets[0];
  assert.equal(s.getColumn(1).numFmt,'@');
  s.addRow(['000321','']);
  s.addRow([19,'xyz']);
  s.getCell('A3').numFmt = '000000';
  const parse = async () => read(await w.xlsx.writeBuffer(),'xlsx');
  assert.deepEqual((await parse()).cards.map(c=>[c.code,c.password]),[['000321',null],['000019','xyz']]);
  s.getCell('A3').value = {formula:'1+1',result:2};
  await assert.rejects(parse(),ImportFormatError);
  s.getCell('A3').value = 1234567890123456;
  await assert.rejects(parse(),ImportFormatError);
  s.getCell('A3').value = '1234567890123456';
  assert.equal((await parse()).cards[1].code,'1234567890123456');
  s.getRow(2).hidden = true;
  await assert.rejects(parse(),ImportFormatError);
});

test('text PDF preserves column order and repeated page headers, rejects unreadable pages', async () => {
  const source = await pdf(doc => {
    for (const n of [1,2]) {
      if (n === 2) doc.addPage();
      doc.text('Password',240,60).text('username',50,60);
      doc.text('P' + n,240,90).text('000' + n,50,90);
    }
  });
  assert.deepEqual((await read(source,'pdf')).cards.map(c=>[c.code,c.password]),[['0001','P1'],['0002','P2']]);
  assert.equal((await read(await pdf(doc=>doc.text('User: 0004 Password: PASS')),'pdf')).cards[0].password,'PASS');
  const grid = await pdf(doc => {
    doc.text('User: 0007',50,60).text('User: 0008',260,60);
    doc.text('Password: ab',50,80).text('Password: cd',260,80);
  });
  assert.deepEqual((await read(grid,'pdf')).cards.map(c=>[c.code,c.password]),[['0007','ab'],['0008','cd']]);
  await assert.rejects(read(await pdf(doc=>doc.text('001',50,60).text('002',260,60)),'pdf'),ImportFormatError);
  assert.equal((await read(await pdf(doc=>doc.text('0004\n0005')),'pdf')).cards.length,2);
  await assert.rejects(read(await pdf(doc=>doc.text('1234').addPage().rect(50,50,40,30).fill()),'pdf'),ImportFormatError);
});
