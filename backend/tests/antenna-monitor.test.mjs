import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import ssh2 from 'ssh2'
const { Server, utils } = ssh2
import {
  config,
  authorizeAddress,
  Denied,
  scopeFilter,
  validateCredentials,
  resolveHost,
} from '../src/server/antennas/policy.ts'
import { identify, counters, rate, status, stations } from '../src/server/antennas/telemetry.ts'
import { continuity, evaluate, health, addHour, summary } from '../src/server/antennas/analysis.ts'
import { ssh, fingerprint, snmpValues, snmpConfig } from '../src/server/antennas/transport.ts'
import { syslogCode } from '../src/server/antennas/notify.ts'
import { bind, changedKeys, digest, snapshotBody } from '../src/server/antennas/store.ts'
const c = config.parse({ site: 'حضرموت' })
const key = 'a'.repeat(12)
test('network grant, explicit CIDR, allowed service ports and legacy opt-in are all required', async () => {
  const rules = JSON.stringify({ n: { cidrs: ['10.5.0.0/24'] } })
  authorizeAddress('n', '10.5.0.2', c, rules)
  for (const malformed of ['{', 'null', '[]', '{"n":{"cidrs":[null]}}'])
    assert.throws(() => authorizeAddress('n', '10.5.0.2', c, malformed), Denied)
  assert.throws(() =>
    authorizeAddress(
      'n',
      '10.5.0.2',
      c,
      JSON.stringify({ n: { cidrs: ['10.5.0.0/24'], ssh: Array(33).fill(22) } }),
    ),
  )
  for (const address of [
    '127.0.0.1',
    '169.254.169.254',
    '::1',
    '10.5.2.1',
    '0.0.0.0',
    '10.5.0.2;id',
    '10.5.0.2:443',
    '10.05.0.2',
  ])
    assert.throws(() => authorizeAddress('n', address, c, rules))
  assert.throws(() => authorizeAddress('b', '10.5.0.2', c, rules))
  assert.throws(() => authorizeAddress('n', '10.5.0.2', { ...c, port: 80 }, rules))
  assert.throws(() => authorizeAddress('n', '10.5.0.2', { ...c, snmp: 'v2c' }, rules))
  await assert.rejects(resolveHost('http://wrong', 'n', c))
  assert.throws(() => scopeFilter({ isDenied: true, isGlobal: true }))
  assert.throws(() => scopeFilter({ allowedRouterIds: [] }))
  assert.deepEqual(scopeFilter({ allowedRouterIds: ['n'], allowedAreaId: 'a' }), {
    routerId: { in: ['n'] },
    areaId: 'a',
  })
})
test('airOS model and build are evidence, not authorisation to control a device', () => {
  for (const name of ['PowerBeam 5AC Gen2', 'LiteBeam 5AC LR', 'PowerBeam 5AC ISO']) {
    const device = identify('board.name=' + name, 'WA.v8.7.22.12345')
    assert.equal(device.build, '12345')
    assert.equal(device.fieldVerified, false)
  }
  assert.equal(identify('board.name=NanoStation M5', 'XM.v6.3.1').firmware, '6.3.1')
  for (const name of ['MikroTik', 'RouterOS', 'EdgeRouter', 'LiteBeam MikroTik', 'unknown'])
    assert.throws(() => identify('board.name=' + name, 'XC.v8.7.22'))
  assert.throws(() => identify('board.name=LiteBeam 5AC', 'WA.v9.0.0'))
  assert.equal(status('signal=-68,noise=-92,txrate=144').snr, 24)
  const s = status('{"wireless":{"chainrssi":[-60,-68],"mode":"ap","signal":-64,"remote_signal":-69}}')
  assert.equal(s.remoteSignal, -69)
  assert.equal(s.chainDiff, 8)
  assert.equal(s.mode, 'AP')
  assert.equal(status('signal=0').signal, null)
  const rows = stations(
    '[{"mac":"AA:00:00:00:00:01","signal":-88,"password":"secret"},{"mac":"aa:00:00:00:00:01"}]',
  )
  assert.equal(rows.length, 1)
  assert.doesNotMatch(JSON.stringify(rows), /secret/)
})
test('traffic uses real elapsed time, uint64, verified wraps and counter discontinuities', () => {
  const first = { iface: 'ath0', at: 1000, uptime: 200, rx: '9007199254740993', tx: '1000' }
  const next = { ...first, at: 3500, uptime: 202.5, rx: '9007199257240993', tx: '1000' }
  assert.equal(rate(first, next, 60).rxMbps, 8)
  assert.equal(rate(first, next, 60).txMbps, 0)
  for (const change of [
    { rx: '25' },
    { at: 150000 },
    { at: 1000 },
    { uptime: 2 },
    { uptime: null },
    { iface: 'eth0' },
  ])
    assert.equal(rate(first, { ...next, ...change }, 60).rxMbps, null)
  assert.equal(rate({ ...first, bits: 32, rx: '4294967295' }, { ...next, bits: 32, rx: '5' }, 60).rxBytes, 6)
  assert.equal(counters('eth0: 1 0 0 0 0 0 0 0 5 0 0 0 0 0 0 0', 10, 2), null)
  assert.equal(summary(addHour(undefined, {})).rxMbps, null)
  assert.equal(summary(addHour(undefined, rate(first, next, 60))).rxMbps, 8)
})
test('management faults alone cannot assert offline, loss requires 20 observations, thresholds recover with hysteresis', () => {
  let t = {}
  for (let i = 0; i < 5; i++) {
    t = continuity(t, { ssh: false }, {}, c, i)
    assert.equal(t.unreachable, undefined)
  }
  for (let i = 1; i <= 20; i++) {
    t = continuity(t, { reach: false }, {}, c, i)
    assert.equal(t.unreachable, i < 3 ? undefined : true)
    assert.equal(t.loss, i < 20 ? null : 100)
  }
  t = continuity(t, { ssh: true }, {}, c, 22)
  assert.equal(t.unreachable, undefined)
  assert.equal(continuity(t, { reach: true }, {}, c, 23).unreachable, false)
  assert.equal(evaluate({ signal: -78 }, { signal: -65 }, c).DROP, true)
  for (const [signal, expected] of [
    [-78, true],
    [-72, undefined],
    [-70, false],
  ])
    assert.equal(evaluate({ signal }, {}, c).WEAK, expected)
  assert.equal(health({ ssh: true }, c).score, null)
  assert.equal(health({ ssh: true, signal: -60 }, c).score, 100)
  assert.equal(syslogCode('eth0: link down sensitive'), 'ETH_LINK_DOWN')
  assert.equal(syslogCode('password=secret'), null)
})
test('SNMP integer-only parser, v3 privacy and protected credential/config snapshots', () => {
  assert.deepEqual(snmpValues('-74\n-96\n'), { signal: -74, noise: -96 })
  assert.throws(() => snmpValues('No Such Instance\n-30'))
  assert.throws(() => validateCredentials({ ...c, snmp: 'v3' }, { username: 'lab' }))
  assert.match(
    snmpConfig({ config: { ...c, snmp: 'v3' }, credentials: { snmpUser: 'lab', auth: key, privacy: key } }),
    /authPriv/,
  )
  process.env.SECRETS_ENCRYPTION_KEY = randomBytes(32).toString('hex')
  const identity = { mac: 'AA:00:00:00:00:01', model: 'Test', firmware: '8.7.22' }
  const body = 'users.1.password=secret\nradio.1.mode=ap'
  const vault = bind('a', { body, identity })
  const snapshot = { vault, identity, digest: digest(body) }
  assert.doesNotMatch(vault, /secret/)
  assert.equal(snapshotBody('a', snapshot, identity), body)
  assert.throws(() => snapshotBody('b', snapshot, identity))
  assert.throws(() => snapshotBody('a', snapshot, { ...identity, model: 'other' }))
  assert.throws(() => snapshotBody('a', { ...snapshot, digest: 'wrong' }, identity))
  assert.deepEqual(changedKeys(body, body.replace('secret', 'other')), ['users.1.password'])
})
test('real loopback SSH server verifies pin before password, reads fixed commands and closes connections', async (t) => {
  const hostKeys = utils.generateKeyPairSync('ed25519')
  const pin = fingerprint(utils.parseKey(hostKeys.private).getPublicSSH())
  const log = [],
    connections = new Set()
  let attempts = 0
  const fixture = {
    'cat /etc/board.info': 'board.name=LiteBeam 5AC\nboard.hwaddr=aa:bb:cc:00:00:01',
    'cat /etc/version': 'WA.v8.7.22.1',
    'mca-status': 'signal=-60,mode=ap',
    wstalist: '[]',
    'cat /proc/net/dev': 'ath0: 128 0 0 0 0 0 0 0 256 0 0 0 0 0 0 0',
    'cat /proc/uptime': '200.00 20.00',
    'cat /tmp/system.cfg': 'radio.1.mode=ap\nssid=fixture',
  }
  const server = new Server({ hostKeys: [hostKeys.private] }, (client) => {
    connections.add(client)
    client.on('error', () => {}).on('close', () => connections.delete(client))
    client
      .on('authentication', (ctx) => {
        if (ctx.method === 'password') {
          attempts++
          if (ctx.password === key) return ctx.accept()
        }
        ctx.reject(['password'])
      })
      .on('ready', () =>
        client.on('session', (accept) =>
          accept().on('exec', (accept, reject, info) => {
            log.push(info.command)
            if (!Object.hasOwn(fixture, info.command)) return reject()
            const stream = accept()
            stream.write(fixture[info.command])
            stream.exit(0)
            stream.end()
          }),
        ),
      )
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    for (const conn of connections) conn.end()
    server.close()
  })
  const target = {
    address: '127.0.0.1',
    fingerprint: pin,
    config: { ...c, port: server.address().port },
    credentials: { username: 'lab', password: key },
  }
  await assert.rejects(ssh({ ...target, fingerprint: 'SHA256:invalid' }), /FINGERPRINT/)
  assert.equal(attempts, 0)
  await assert.rejects(ssh({ ...target, credentials: { username: 'lab', password: 'wrong' } }), /AUTH/)
  assert.equal(attempts, 1)
  const result = await ssh(target, true)
  assert.equal(result.radio.signal, -60)
  assert.equal(result.wireless.rx, '128')
  assert.deepEqual(result.clients, [])
  assert.match(result.snapshot, /radio/)
  assert.equal(attempts, 2)
  assert.deepEqual(log.sort(), Object.keys(fixture).sort())
})

test('one MAC, one interval and no manufactured transfer after resets', async () => {
  const { stationMeasurements } = await import('../src/server/antennas/telemetry.ts')
  const row = (mac, rx, uptime) =>
    stations(JSON.stringify([{ mac, stats: { rx_bytes: rx, tx_bytes: 100 }, uptime }]), uptime * 1000)
  const id = '02:00:00:11:00:05'
  const first = row(id, '50', 20)
  assert.equal(stationMeasurements(first, row(id, '2000050', 22), 60)[0].rxMbps, 8)
  assert.equal(stationMeasurements(first, row(id, '0', 22), 60)[0].rxMbps, null)
  assert.equal(stationMeasurements(first, row('02:00:00:11:00:06', '2000050', 22), 60)[0].rxMbps, null)
  assert.equal(stationMeasurements(first, row(id, 2 ** 54, 22), 60)[0].rxMbps, null)
  assert.equal(identify('board.name=LBE-5AC-Gen2', 'WA.v8.7.22').fieldVerified, false)
  const h = addHour(undefined, { ssh: true }, 'first')
  assert.equal(addHour(h, { ssh: true }, 'second').trafficGroup, null)
  assert.equal(addHour(h, { ssh: true }, 'first').trafficGroup, null)
})

test('group sector notifications once, enforce active user + network + area + permission, and mute maintenance', async () => {
  const { dispatch } = await import('../src/server/antennas/notify.ts')
  const nodes = ['a', 'b', 'c'].map((id) => ({
    id,
    config: { site: 'lab', tower: 'one', sector: 'A' },
    name: id,
    routerId: 'r',
    areaId: 'area',
  }))
  const now = Date.now()
  nodes[2].maintenanceFrom = new Date(now - 60000)
  nodes[2].maintenanceTo = new Date(now + 60000)
  const items = nodes.map((node) => ({
    node,
    id: node.id,
    nodeId: node.id,
    kind: 'ALERT',
    at: new Date(now - 20000),
    code: 'UNREACHABLE',
    notified: null,
  }))
  const db = {
    antennaEvent: {
      findMany: async () => items.filter((e) => !e.notified),
      updateMany: async ({ where, data }) => {
        const e = items.find((item) => item.id === where.id && !item.notified)
        if (e) Object.assign(e, data)
        return { count: e ? 1 : 0 }
      },
    },
    adminUser: {
      findUnique: async ({ where: { id } }) => ({
        id,
        isActive: id !== 'inactive',
        role: 'OPERATOR',
        collectorRouterIds: [id === 'outside' ? 'q' : 'r'],
        areaId: id === 'different' ? 'west' : 'area',
      }),
    },
  }
  const received = []
  process.env.ANTENNA_RECIPIENTS = JSON.stringify(
    ['inside', 'inside', 'denied', 'inactive', 'outside', 'different'].map((admin) => ({
      network: 'r',
      site: 'lab',
      admin,
    })),
  )
  const run = () =>
    dispatch(
      db,
      async (id) => id !== 'denied',
      async (id, msg) => {
        received.push([id, msg])
        return { sent: 1 }
      },
    )
  try {
    await run()
    await run()
    assert.equal(received.length, 1)
    assert.equal(received[0][0], 'inside')
    assert.match(received[0][1].body, /2 جهاز/)
  } finally {
    delete process.env.ANTENNA_RECIPIENTS
  }
})
test('historical diagnostics distinguish missing observations and reboots from trends', async () => {
  const { diagnose } = await import('../src/server/antennas/analysis.ts')
  const rows = Array.from({ length: 6 }, (_, i) => ({
    ssh: true,
    at: 1 + i * 60000,
    uptime: 60 * i,
    signal: i < 3 ? -65 : -77,
    noise: i < 3 ? -98 : -83,
  }))
  assert.equal(diagnose(rows, c).length, 3)
  rows[3].uptime = 2
  assert.equal(diagnose(rows, c).length, 1)
  assert.deepEqual(diagnose([...rows, { ssh: false }], c), [])
})
test('absent RF evidence, station time and airMAX row boundaries remain explicit', () => {
  assert.equal(health({ ssh: true, restarts: 0, uptime: 200 }, c).score, null)
  assert.equal(status('uptime=300').wirelessUptime, null)
  assert.equal(status('uptime=300,conn_time=10').wirelessUptime, 10)
  for (const ifIndex of [1, 255]) assert.equal(config.parse({ site: 'x', ifIndex }).ifIndex, ifIndex)
  assert.throws(() => config.parse({ site: 'x', ifIndex: 256 }))
  assert.throws(() => snmpValues('No Such Instance currently exists at this OID\n-95'), /SNMP_INDEX/)
})
