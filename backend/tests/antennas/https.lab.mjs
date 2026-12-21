// Run on loopback only. The temporary trust root is scoped to the child process.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:https'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { httpsStatus } from '../../src/server/antennas/transport.ts'
const run = promisify(execFile)
const dir = await mkdtemp(join(tmpdir(), 'antenna-tls-'))
let server
try {
  const key = join(dir, 'key.pem'),
    cert = join(dir, 'cert.pem')
  await run('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-keyout',
    key,
    '-out',
    cert,
    '-subj',
    '/CN=lab',
    '-addext',
    'subjectAltName=IP:127.0.0.1',
  ])
  let mode = 'status'
  server = createServer({ key: await readFile(key), cert: await readFile(cert) }, (req, res) => {
    assert.equal(req.url, '/status.cgi')
    assert.equal(req.headers.authorization, undefined)
    assert.equal(req.method, 'GET')
    if (mode === 'redirect') res.writeHead(302, { location: '/login' })
    if (mode === 'external') res.writeHead(302, { location: 'https://example.invalid/login' })
    if (mode === 'auth') res.writeHead(401)
    if (mode === 'timeout') return
    res.end(mode === 'status' ? '{"wireless":{"signal":-63}}' : '<html>login</html>')
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  await assert.rejects(httpsStatus('127.0.0.1', port))
  const adapter = new URL('../../src/server/antennas/transport.ts', import.meta.url)
  const probe = () =>
    run(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import {httpsStatus} from '" +
          adapter.href +
          "';try{const v=await httpsStatus('127.0.0.1'," +
          port +
          ");console.log(v.signal)}catch(e){console.log(e.message==='HTTPS_LOGIN'?'auth-required':'refused')}",
      ],
      { env: { NODE_EXTRA_CA_CERTS: cert }, timeout: 10000 },
    )
  assert.equal((await probe()).stdout.trim(), '-63')
  // A TLS-verified local challenge provides a login link, never telemetry.
  for (mode of ['redirect', 'auth']) assert.equal((await probe()).stdout.trim(), 'auth-required')
  for (mode of ['login', 'external', 'timeout']) assert.equal((await probe()).stdout.trim(), 'refused')
  console.log('PASS local HTTPS, untrusted certificate, trusted IP SAN, silent peer, login page and redirect')
} finally {
  server?.closeAllConnections()
  server?.close()
  await rm(dir, { recursive: true, force: true })
}
