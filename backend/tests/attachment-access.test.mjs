import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile, symlink, link } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { claimedFilename, validUploadClaim, validSubscriberDocuments } from '../src/server/services/upload-claim.ts';

test('file association is bound to the uploader, folder, time, name and extension, never to a link alone', () => {
  const prior = process.env.NEXTAUTH_SECRET;
  const now = Date.now;
  try {
    process.env.NEXTAUTH_SECRET = 'fixture-claim-only';
    const dir = 'pppoe-customers/id-cards', owner = 'admin:one';
    const path = '/uploads/' + dir + '/' + claimedFilename(owner, dir, 'jpg');
    assert.ok(validUploadClaim(path, owner, dir));
    assert.ok(!validUploadClaim(path, 'admin:two', dir));
    assert.ok(!validUploadClaim(path, 'technician:one', dir));
    for (const other of [path+'\n',path.replace('.jpg','.webp'),path.toUpperCase(),{},null, 'https://example.invalid' + path]) {
      assert.ok(!validUploadClaim(other,owner,dir));
    }
    assert.ok(!validSubscriberDocuments(owner, { installationPhotos:[path] }));
    assert.ok(validSubscriberDocuments(owner, { idCardPhoto:path }));
    Date.now = () => now() + 86400001;
    assert.ok(!validSubscriberDocuments(owner, { idCardPhoto:path }));
    assert.ok(validSubscriberDocuments(owner, { idCardPhoto:path }, {idCardPhoto:path}));
    assert.ok(validSubscriberDocuments(owner, { installationPhotos:[] }, {idCardPhoto:path}));
    delete process.env.NEXTAUTH_SECRET;
    assert.throws(() => claimedFilename(owner, dir, 'jpg'));
    assert.ok(!validUploadClaim(path, owner, dir));
  } finally {
    Date.now = now;
    if (prior === undefined) delete process.env.NEXTAUTH_SECRET;
    else process.env.NEXTAUTH_SECRET = prior;
  }
});

test('private handler refuses invalid segments, non-files, aliases, stale claims and unavailable storage', async t => {
  const root = await mkdtemp(join(tmpdir(), 'radiusplus-private-'));
  t.after(() => rm(root, { recursive:true, force:true }));
  const src = readFileSync(new URL('../src/app/api/uploads/[...path]/route.ts',import.meta.url),'utf8');
  const { outputText } = ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  const mod = {}, local = createRequire(import.meta.url);
  let allowed = true;
  const seen = [];
  const deps = {
    '@/lib/upload-dir': { UPLOAD_DIR:root },
    '@/server/services/private-upload-access': { canReadUpload: (_,path) => { seen.push(path); return allowed; } },
  };
  new Function('exports','require',outputText)(mod, name => deps[name] ?? local(name));
  const get = (...path) => mod.GET(new Request('http://localhost/'), {params: Promise.resolve({path})});
  const deny = async (...path) => {
    const response = await get(...path);
    assert.equal(response.status,404);
    assert.equal(await response.text(),'');
    assert.match(response.headers.get('cache-control'),/private, no-store/);
  };
  const directory = 'topup-proofs', file = 'demo.jpg';
  await mkdir(join(root,directory));
  await writeFile(join(root,directory,file),'fixture');
  for (const path of [['unknown',file],['..',file],[directory,'folder/'+file],[directory,'a\\b.jpg'],
    [directory,'a.svg'],[directory,'x%2ey.jpg'],['registrations','..',file]]) await deny(...path);
  assert.deepEqual(seen,[]);
  const ok = await get(directory,file);
  assert.equal(await ok.text(),'fixture');
  assert.deepEqual(seen,['/uploads/topup-proofs/demo.jpg']);
  assert.equal(ok.headers.get('content-type'),'image/jpeg');
  assert.match(ok.headers.get('cache-control'),/private, no-store/);
  assert.equal(ok.headers.get('x-content-type-options'),'nosniff');
  assert.equal(ok.headers.get('referrer-policy'),'no-referrer');
  allowed = false;
  await deny(directory,file);
  allowed = true;
  await deny(directory,'missing.png');
  await symlink(join(root,directory,file), join(root,directory,'alias.jpg'));
  await deny(directory,'alias.jpg');
  await symlink(join(root,directory), join(root,'tickets'));
  await deny('tickets',file);
  await link(join(root,directory,file), join(root,directory,'copy.jpg'));
  await deny(directory,'copy.jpg');
  await mkdir(join(root,directory,'dir.jpg'));
  await deny(directory,'dir.jpg');
});
