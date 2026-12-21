import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  antennaExpansion,
  restoreSource,
  SERVER_REPOSITORY,
  releaseMessage,
  verifySignedRelease,
} from '../backend/src/server/server-update-policy.ts'
import { validUpdateOffer } from '../frontend/src/lib/server-update-panel-status.ts'
const root = fileURLToPath(new URL('../', import.meta.url))
const lib = join(root, 'frontend/vps-install/safe-update')
const base = 'a'.repeat(40),
  target = 'b'.repeat(40)
test('signed maintenance scope, exact old and new Prisma trees, no extra supervisor or RADIUS change', () => {
  const ids = [
    [
      '0e393b551a876fcb1684d1929e821df99b019fd4',
      '8408755ef769a5dcad5b67c0b05bcd9139a51245',
      'b79f2eb4a4478696af8178e32a27e59496b8ea60',
    ],
    [
      '35f3817b9220d37aba029cd19459c259809b0461',
      'dc4cd09586d9b7cdb294daded9e864264abe8195',
      '7b146fcda4f6241664bd60186da395f85655eada',
    ],
  ]
  let extra = ''
  const git = ([cmd, rev, ...args]) => {
    if (cmd === 'diff') {
      for (const k of [
        'frontend/prisma',
        'deploy/freeradius',
        'backend/freeradius-config',
        'frontend/vps-install/safe-update',
        'backend/src/server/server-update-policy.ts',
      ])
        assert.ok(args.includes(k))
      return extra
    }
    assert.equal(cmd, 'ls-tree')
    return args
      .slice(1)
      .map((path, i) => (i ? '100644 blob ' : '040000 tree ') + ids[Number(rev === target)][i] + '\t' + path)
      .join('\n')
  }
  assert.ok(antennaExpansion(git, base, target))
  assert.ok(!antennaExpansion(git, target, base))
  extra = 'deploy/freeradius/changed\0'
  assert.ok(!antennaExpansion(git, base, target))
  extra = ''
  ids[1][0] = base
  assert.ok(!antennaExpansion(git, base, target))
  const key = generateKeyPairSync('ed25519')
  const pem = key.publicKey.export({ type: 'spki', format: 'pem' })
  const manifest = {
    repository: SERVER_REPOSITORY,
    branch: 'main',
    commit: target,
    tree: base,
    archiveSha256: 'd'.repeat(64),
    archiveSize: 100,
    fromVersion: '24.0.4',
    version: '24.0.5',
    platform: process.platform + '-' + process.arch,
    schemaPolicy: 'airmax-24-to-25',
    labAccepted: true,
    notes: 'lab',
    keyId: 'fixture',
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  }
  const release = {
    ...manifest,
    signature: sign(null, releaseMessage(manifest), key.privateKey).toString('base64'),
  }
  assert.equal(verifySignedRelease(release, pem).schemaPolicy, manifest.schemaPolicy)
  assert.equal(verifySignedRelease({ ...release, schemaPolicy: 'unchanged' }, pem), null)
})
test('rollback reissues exact application source from an ancestor with a new signed upgrade', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'panel-restore-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const git = (args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
  git(['init', '-q'])
  mkdirSync(join(cwd, 'backend/src'), { recursive: true })
  function commit(data, version) {
    writeFileSync(join(cwd, 'backend/src/check.ts'), data)
    writeFileSync(join(cwd, 'VERSION'), version)
    git(['add', '.'])
    git([
      '-c',
      'user.name=lab',
      '-c',
      'user.email=lab@example.invalid',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      version,
    ])
    return git(['rev-parse', 'HEAD'])
  }
  const source = commit('A', '1.0.0'),
    local = commit('B', '1.0.1'),
    candidate = commit('A', '1.0.2')
  const offer = {
    notes: 'RESTORE-CODE ' + source + '\nrestore',
    commit: candidate,
    schemaPolicy: 'unchanged',
    archiveSha256: 'e'.repeat(64),
  }
  assert.equal(restoreSource(git, local, offer), source)
  assert.throws(() => restoreSource(git, local, { ...offer, schemaPolicy: 'airmax-24-to-25' }))
  assert.throws(() => restoreSource(git, local, { ...offer, commit: commit('C', '1.0.3') }))
  const display = {
    restored: source,
    hasUpdate: true,
    ready: true,
    localCommit: local,
    mainCommit: candidate,
    remoteCommit: candidate,
    approval: offer,
    commits: [],
  }
  assert.ok(validUpdateOffer(display))
  assert.ok(!validUpdateOffer({ ...display, restored: local }))
  assert.ok(!validUpdateOffer({ ...display, restored: null }))
})
test('interrupted expansion keeps the journal and never claims complete recovery', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'panel-expansion-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const result = execFileSync(
    'bash',
    [
      '-ec',
      `
    PRIVATE="$PWD"
    source "$1/verify-recovery.sh"
    health(){ return 0; }
    verify_restored_head(){ return 0; }
    pm(){ return 0; }
    status(){ echo "$*"; }
    LOCAL=fixture
    touch swap.journal expansion.pending
    if finish_recovery; then exit 1; fi
    test -f swap.journal
  `,
      'fixture',
      lib,
    ],
    { cwd, encoding: 'utf8' },
  )
  assert.equal(result.trim(), 'error rollback rollback')
  const worker = readFileSync(join(lib, 'worker.sh'), 'utf8')
  const run = worker.indexOf('pnpm exec prisma migrate deploy')
  assert.ok(run > worker.indexOf('db-backup-verify.sh') && run < worker.indexOf('step switch'))
  assert.ok(worker.includes('verify_history "$STAGE" login'))
  assert.ok(worker.includes('schema_matches "$STAGE"'))
})
