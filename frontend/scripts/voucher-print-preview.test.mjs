import test from 'node:test';
import assert from 'node:assert/strict';
import { nextPrintChunk, showVoucherPreview } from '../src/lib/voucher-print-preview.ts';

function preview(t, blocked = false) {
  const events = [];
  const popup = {
    closed: false,
    document: {
      body: {},
      open: () => events.push('document'),
      write: (html) => events.push(html),
      close: () => events.push('ready'),
      fonts: { ready: Promise.resolve() },
    },
    focus: () => events.push('focus'),
    print: () => events.push('print'),
    close() { this.closed = true; events.push('close'); },
  };
  const previous = globalThis.window;
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  globalThis.window = { open() { events.push('popup'); return blocked ? null : popup; } };
  const load = async () => {
    events.push('request');
    return Response.json(
      { success: true, html: '<p>two cards</p>', count: 2 },
      { headers: { 'X-Print-Attempt': 'preview-2' } },
    );
  };
  const opened = async (attempt) => { events.push(attempt); };
  return { events, popup, load, opened };
}

test('A blocked popup sends no request and cannot advance the job', async (t) => {
  const { events, load, opened } = preview(t, true);
  await assert.rejects(showVoucherPreview(load, 2, opened), /حظر/);
  assert.deepEqual(events, ['popup']);
});

test('The preview opens synchronously, reports delivery, then invokes print without auto-confirming', async (t) => {
  const { events, load, opened } = preview(t);
  const operation = showVoucherPreview(load, 2, opened);
  assert.deepEqual(events, ['popup', 'request']);
  await operation;
  assert.deepEqual(events, ['popup', 'request', 'document', '<p>two cards</p>', 'ready', 'preview-2', 'focus', 'print']);
});

test('Closing a preview while loading does not acknowledge delivery', async (t) => {
  const { events, popup, load, opened } = preview(t);
  const operation = showVoucherPreview(load, 2, opened);
  popup.close();
  await assert.rejects(operation, /أغلقت/);
  assert.deepEqual(events, ['popup', 'request', 'close']);
});

test('An incomplete preview is rejected before writing any cards', async (t) => {
  const { events, load, opened } = preview(t);
  await assert.rejects(showVoucherPreview(load, 3, opened), /عدد الكروت/);
  assert.deepEqual(events, ['popup', 'request', 'close']);
});

test('An expired request or failed render closes the blank window', async (t) => {
  const { events, opened } = preview(t);
  await assert.rejects(showVoucherPreview(async () => Response.json({ error: 'الجزء غير موجود' }, { status: 404 }), 2, opened), /غير موجود/);
  assert.deepEqual(events, ['popup', 'close']);
});

test('No printing when saving opened state failed or a conflicting attempt supersedes this preview', async (t) => {
  const { events, load } = preview(t);
  await assert.rejects(showVoucherPreview(load, 2, async () => { throw Error('conflict'); }), /conflict/);
  assert.equal(events.includes('print'), false);
  assert.equal(events.at(-1), 'close');
});

test('HTML resumes from unconfirmed previews while CSV skips already rendered parts', () => {
  const chunks = ['confirmed', 'rendered', 'pending', 'failed', 'opened'].map((status) => ({ status }));
  assert.equal(nextPrintChunk(chunks, 'html'), chunks[4]);
  chunks.pop();
  assert.equal(nextPrintChunk(chunks, 'html'), chunks[1]);
  assert.equal(nextPrintChunk(chunks, 'csv'), chunks[2]);
  chunks[1].status = 'confirmed';
  assert.equal(nextPrintChunk(chunks, 'html'), chunks[2]);
  assert.equal(nextPrintChunk([{ status: 'confirmed' }], 'html'), undefined);
});

test('PDF and Excel are downloads, never print confirmations or HTML error pages', async () => {
  const { readVoucherFile } = await import('../src/lib/voucher-print-preview.ts');
  for (const [format,mime] of [['pdf','application/pdf'],['xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']]) {
    assert.equal(nextPrintChunk([{status:'rendered'},{status:'pending'}],format).status,'pending');
    const file = await readVoucherFile(new Response('test',{headers:{'Content-Type':mime}}),format);
    assert.equal(file.size,4);
    await assert.rejects(readVoucherFile(new Response('<html>',{status:502}),format),/502/);
    await assert.rejects(readVoucherFile(new Response('',{headers:{'Content-Type':mime}}),format),/فارغ/);
  }
});
test('A missing raster layer cannot be acknowledged or printed', async t => {
  const {events,popup,load,opened} = preview(t);
  popup.document.querySelectorAll = () => [{className:'hr-bg-0'}];
  popup.getComputedStyle = () => ({backgroundImage:'none'});
  await assert.rejects(showVoucherPreview(load,2,opened), /خلفية القالب/);
  assert.equal(events.includes('print'),false);
  assert.equal(events.includes('preview-2'),false);
});
