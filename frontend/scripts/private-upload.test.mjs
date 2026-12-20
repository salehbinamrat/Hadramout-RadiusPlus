import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uploadImage, uploadReference } from '../src/lib/upload-reference.ts';

test('attachment references allow known server paths and legacy receipt filenames', () => {
  const path = '/uploads/pppoe-customers/id-cards/photo.png';
  assert.equal(uploadImage(path), '/api' + path);
  assert.equal(uploadImage('/api' + path), '/api' + path);
  assert.equal(uploadImage('receipt.jpg', true), '/api/uploads/payment-proofs/receipt.jpg');
  assert.equal(uploadReference('/uploads/tickets/proof.pdf'), '/api/uploads/tickets/proof.pdf');
  assert.equal(uploadImage('/uploads/tickets/proof.pdf'), undefined);
  assert.equal(uploadImage('data:image/png;base64,AA=='), 'data:image/png;base64,AA==');
});

test('external links, mixed origins, credentials and ambiguous paths cannot be embedded', () => {
  for (const path of ['//other.test/uploads/tickets/photo.png', 'https://other.test/photo.png',
    '/uploads/pppoe-customers/id-cards/../photo.jpg', '/uploads/tickets/proof.png?token=value',
    '/uploads/topup-proofs/file.jpg#value', 'data:image/svg+xml;base64,AA==',
    '/api/users', '/uploads/tickets/%2fhidden.jpg', 'javascript:void(0)']) {
    assert.equal(uploadImage(path, true), undefined);
    assert.equal(uploadReference(path, true), undefined);
  }
});
