import { Client, type ClientChannel } from 'ssh2'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { request } from 'node:https'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Credentials, type Settings } from './policy.ts'
import { identify, status, stations, counters } from './telemetry.ts'

const commands = {
  board: 'cat /etc/board.info',
  firmware: 'cat /etc/version',
  status: 'mca-status',
  clients: 'wstalist',
  traffic: 'cat /proc/net/dev',
  uptime: 'cat /proc/uptime',
  backup: 'cat /tmp/system.cfg',
} as const
type Command = keyof typeof commands
function read(client: Client, command: Command): Promise<string> {
  return new Promise((resolve, reject) => {
    let stream: ClientChannel | undefined,
      done = false
    const finish = (err?: string, value = '') => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (err) {
        stream?.destroy()
        reject(Error(err))
      } else resolve(value)
    }
    const timer = setTimeout(() => finish('TIMEOUT'), 3500)
    client.exec(commands[command], (e, s) => {
      if (e) return finish('CHANNEL')
      if (done) {
        s.destroy()
        return
      }
      stream = s
      const parts: Buffer[] = []
      let bytes = 0
      s.stderr.resume()
      s.on('data', (chunk: Buffer) => {
        bytes += chunk.length
        if (bytes > (command === 'backup' || command === 'clients' ? 524288 : 65536)) finish('SIZE')
        else parts.push(chunk)
      })
        .once('error', () => finish('READ'))
        .once('close', (code: number) => {
          if (code !== 0 || !bytes) return finish('READ')
          finish(undefined, Buffer.concat(parts).toString('utf8'))
        })
    })
  })
}
export type Target = { address: string; fingerprint: string; config: Settings; credentials: Credentials }
export function fingerprint(key: Buffer) {
  return 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '')
}
async function inspect(client: Client, backup: boolean, expectedMac?: string | null) {
  // At most two read-only channels on one authenticated connection. A radio
  // limited to a single channel can still answer the second read in series.
  let at = 0
  async function timedRead(key: Command) {
    const raw = await read(client, key)
    if (key === 'traffic') at = Date.now()
    return raw
  }
  async function pair(first: Command, second: Command) {
    const [a, b] = await Promise.allSettled([timedRead(first), timedRead(second)])
    const retry = (r: PromiseSettledResult<string>, k: Command) =>
      r.status === 'fulfilled'
        ? r.value
        : r.reason?.message === 'CHANNEL'
          ? timedRead(k).catch(() => null)
          : null
    return [await retry(a, first), await retry(b, second)] as const
  }
  const [board, firmware] = await pair('board', 'firmware')
  if (!board || !firmware) throw Error('STATUS')
  const identity = identify(board, firmware)
  const rawStatus = await read(client, 'status')
  const radioAt = Date.now()
  const radio = status(rawStatus)
  const mac = identity.mac ?? radio.mac
  if (expectedMac && expectedMac !== mac) throw Error('IDENTITY')
  if (!mac) throw Error('IDENTITY')
  const [traffic, uptimeText] = await pair('traffic', 'uptime')
  const uptime =
    uptimeText && /^\d+(?:\.\d+)?\s/.test(uptimeText) ? Number(uptimeText.split(/\s+/)[0]) : radio.uptime
  const clients =
    radio.mode === 'AP'
      ? await read(client, 'clients')
          .then(stations)
          .catch(() => null)
      : null
  const snapshot = backup ? await read(client, 'backup').catch(() => null) : null
  const wireless = traffic ? counters(traffic, at, uptime) : null,
    lan = traffic ? counters(traffic, at, uptime, 'eth0') : null
  return {
    identity: { ...identity, mac },
    radioAt,
    radio: { ...radio, uptime, count: clients?.length ?? radio.count },
    clients,
    wireless,
    lan,
    snapshot,
    capabilities: {
      status: true,
      signal: radio.signal !== null,
      traffic: !!wireless,
      ethernet: !!lan,
      stations: clients !== null,
      backupRead: snapshot !== null,
    },
  }
}
type Readings = Awaited<ReturnType<typeof inspect>>
export function ssh(target: Target, backup = false, expectedMac?: string | null): Promise<Readings> {
  return new Promise((resolve, reject) => {
    const client = new Client()
    const { address, credentials: k, config: c } = target
    let mismatch = false,
      done = false
    const finish = (code: string, result?: Readings) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (result) {
        client.end()
        resolve(result)
      } else {
        client.destroy()
        reject(Error(mismatch ? 'FINGERPRINT' : code))
      }
    }
    const timer = setTimeout(() => finish('TIMEOUT'), 18000)
    client.on('error', (e: Error & { level?: string }) =>
      finish(e.level === 'client-authentication' ? 'AUTH' : 'SSH'),
    )
    client.once('close', () => finish('SSH'))
    client.once('connect', () => client.setNoDelay(true))
    client.once('ready', () => {
      inspect(client, backup, expectedMac).then(
        (v) => finish('', v),
        (err) =>
          finish(['IDENTITY', 'UNSUPPORTED', 'TIMEOUT'].includes(err.message) ? err.message : 'STATUS'),
      )
    })
    try {
      client.connect({
        host: address,
        port: c.port,
        username: k.username,
        ...(k.privateKey ? { privateKey: k.privateKey, passphrase: k.passphrase } : { password: k.password }),
        readyTimeout: 6000,
        tryKeyboard: false,
        hostVerifier: (key: Buffer) => {
          mismatch = fingerprint(key) !== target.fingerprint
          return !mismatch
        },
      })
    } catch {
      finish('AUTH')
    }
  })
}
const run = promisify(execFile)
export async function ping(address: string) {
  try {
    const { stdout } = await run('/usr/bin/ping', ['-n', '-c', '1', '-W', '1', address], {
      timeout: 2200,
      maxBuffer: 4096,
      env: { NODE_ENV: process.env.NODE_ENV, LC_ALL: 'C' },
    })
    const latency = stdout.match(/time[=<]([0-9.]+)\s*ms/)
    return { ok: true, latency: latency ? Number(latency[1]) : null }
  } catch (e) {
    return { ok: (e as { code?: unknown }).code === 1 ? false : null, latency: null }
  }
}
export function snmpConfig(target: Target) {
  const { config: c, credentials: k } = target
  if (c.snmp === 'v3' && k.snmpUser && k.auth && k.privacy)
    return (
      [
        'defVersion 3',
        'defSecurityLevel authPriv',
        'defSecurityName ' + k.snmpUser,
        'defAuthType SHA-256',
        'defPrivType AES',
        'defAuthPassphrase ' + k.auth,
        'defPrivPassphrase ' + k.privacy,
      ].join('\n') + '\n'
    )
  if (c.snmp === 'v2c' && k.community) return 'defVersion 2c\ndefCommunity ' + k.community + '\n'
  throw Error('SNMP')
}
export function snmpValues(text: string) {
  if (/No Such (Instance|Object)/i.test(text)) throw Error('SNMP_INDEX')
  const rows = text.trim().split(/\r?\n/)
  if (rows.length !== 2 || rows.some((r) => !/^-[1-9]\d{0,2}$/.test(r) || Number(r) < -130))
    throw Error('SNMP')
  return { signal: Number(rows[0]), noise: Number(rows[1]) }
}
export async function snmp(target: Target) {
  const dir = await mkdtemp(join(tmpdir(), 'airmax-'))
  try {
    await writeFile(join(dir, 'snmp.conf'), snmpConfig(target), { mode: 0o600, flag: 'wx' })
    const c = target.config
    const args = [
      '-Oqv',
      '-t',
      '2',
      '-r',
      '0',
      'udp:' + target.address + ':' + c.snmpPort,
      ...[5, 8].map((n) => '.1.3.6.1.4.1.41112.1.4.5.1.' + n + '.' + c.ifIndex),
    ]
    const { stdout } = await run('/usr/bin/snmpget', args, {
      timeout: 3500,
      maxBuffer: 4096,
      env: {
        NODE_ENV: process.env.NODE_ENV,
        HOME: dir,
        SNMPCONFPATH: dir,
        SNMP_PERSISTENT_DIR: dir,
        LC_ALL: 'C',
        MIBS: '',
      },
    })
    return snmpValues(stdout)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
// No redirects, fallback to plaintext, or automatic submission of SSH credentials.
export function httpsStatus(address: string, port: number) {
  return new Promise<ReturnType<typeof status>>((resolve, reject) => {
    const req = request(
      {
        host: address,
        port,
        path: '/status.cgi',
        method: 'GET',
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
        agent: false,
      },
      (res) => {
        if (res.statusCode !== 200) {
          // Record an authenticated TLS endpoint separately from valid metrics.
          // Never follow a redirect or transmit credentials.
          const login = res.statusCode === 401 || res.statusCode === 403 ||
            ([301, 302, 303, 307, 308].includes(res.statusCode ?? 0) &&
              /^\/login(?:\.cgi)?(?:\?|$)/.test(res.headers.location ?? ''))
          reject(Error(login ? 'HTTPS_LOGIN' : 'HTTPS'))
          req.destroy()
          return
        }
        let bytes = 0
        const parts: Buffer[] = []
        res.on('data', (b: Buffer) => {
          if ((bytes += b.length) > 65536) req.destroy(Error('SIZE'))
          else parts.push(b)
        })
        res.on('error', () => reject(Error('HTTPS')))
        res.on('end', () => {
          try {
            const body = Buffer.concat(parts).toString()
            const data = status(body)
            if (!body.trim().startsWith('{') || (!data.mac && !data.mode && data.signal === null))
              throw Error()
            resolve(data)
          } catch {
            reject(Error('HTTPS'))
          }
        })
      },
    )
    const timer = setTimeout(() => req.destroy(Error('TIMEOUT')), 3500)
    req
      .on('error', () => reject(Error('HTTPS')))
      .once('close', () => clearTimeout(timer))
      .end()
  })
}
