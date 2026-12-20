// Only allow-listed fields leave the transport. Never persist a device response verbatim.
type Fields = Record<string, unknown>
const map = (v: unknown): Fields =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Fields) : {}
const clean = (v: unknown) =>
  typeof v === 'string'
    ? v
        .replace(/[\p{Cc}\p{Cf}]/gu, '')
        .slice(0, 100)
        .trim()
    : ''
function num(v: unknown, min = 0, max = 1e9): number | null {
  if ((typeof v !== 'number' && typeof v !== 'string') || !/^-?\d+(?:\.\d+)?$/.test(String(v))) return null
  const n = Number(v)
  return n >= min && n <= max ? n : null
}
function object(raw: string) {
  if (raw.trimStart().startsWith('{')) return map(JSON.parse(raw))
  const fields: Fields = Object.create(null)
  for (const row of raw.split(/[\n,]/)) {
    const i = row.indexOf('=')
    if (i > 0) fields[row.slice(0, i).trim()] = row.slice(i + 1).trim()
  }
  return fields
}
const mac = (v: unknown) => (/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(clean(v)) ? clean(v).toUpperCase() : null)
export function identify(board: string, version: string) {
  const data = object(board),
    model = clean(data['board.name']),
    sku = clean(data['board.model'])
  const fw = /^(XC|WA|XM|XW|TI|2WA|2XC)\.v?([68]\.\d+\.\d+)(?:[.-]([\w.-]{1,80}))?$/i.exec(version.trim())
  const family =
    /^(?:(?:LiteBeam|PowerBeam|NanoBeam|NanoStation|Rocket|LiteAP)\b|(?:LBE|PBE|NBE)-5AC\b)/i.exec(model)
  if (!family || !fw || /mikrotik|routeros/i.test(board) || !/^(?:[\w .+()-]){1,100}$/.test(model))
    throw Error('UNSUPPORTED')
  return {
    vendor: 'Ubiquiti',
    model,
    sku,
    family: fw[1],
    firmware: fw[2],
    build: fw[3] ?? null,
    mac: mac(data['board.hwaddr'] ?? data['board.mac']),
    fieldVerified: false,
  }
}
export type Identity = ReturnType<typeof identify>
const dbm = (s: unknown) => num(s, -130, -1)
export function radio(w: Fields) {
  const signal = dbm(w.signal),
    noise = dbm(w.noisef ?? w.noise),
    remote = map(w.remote)
  const chain = (i: number) => {
    const direct = dbm(w['chain' + i])
    if (direct !== null) return direct
    const raw = Array.isArray(w.chainrssi) ? w.chainrssi[i] : undefined
    return dbm(raw) // Do not interpret unsigned offsets as dBm.
  }
  const chain0 = chain(0),
    chain1 = chain(1),
    am = map(w.airmax)
  return {
    signal,
    remoteSignal: dbm(w.remote_signal ?? remote.signal),
    noise,
    chain0,
    chain1,
    chainDiff: chain0 !== null && chain1 !== null ? Math.abs(chain0 - chain1) : null,
    snr: signal !== null && noise !== null ? signal - noise : null,
    cinr: num(w.cinr, -40, 100),
    ccq: num(w.ccq, 0, 100),
    txPower: num(w.txpower, -20, 60),
    frequency: num(w.freq ?? w.frequency, 100, 80000),
    channelWidth: num(w.chanbw, 1, 320),
    distance: num(w.distance),
    airtime: num(w.airtime ?? am.airtime, 0, 100),
    quality: num(am.quality ?? w.airmax_quality, 0, 100),
    capacity: num(am.capacity ?? w.airmax_capacity, 0, 100),
    txLatency: num(w.tx_latency),
    wirelessUptime: num(w.conn_time),
    mcs: num(w.mcs, 0, 64),
    retries: num(w.retries),
    errors: num(w.errors),
    txRate: num(w.txrate),
    rxRate: num(w.rxrate),
    downloadCapacity: num(w.download_capacity_mbps),
    uploadCapacity: num(w.upload_capacity_mbps),
  }
}
export function status(raw: string) {
  const d = object(raw),
    w = { ...d, ...map(d.wireless) },
    host = map(d.host),
    eth = map(d.ethernet)
  const mode = clean(w.mode ?? w.wlanopmode ?? w.opmode).toLowerCase()
  const total = num(host.totalram ?? d.memtotal, 1, 1e13),
    free = num(host.freeram ?? d.memfree, 0, 1e13)
  return {
    ...radio(w),
    mode: ['ap', 'master', 'ap-ptp', 'ap-ptmp'].includes(mode)
      ? 'AP'
      : ['sta', 'station', 'managed', 'station-ptp', 'station-ptmp'].includes(mode)
        ? 'Station'
        : null,
    ssid: clean(w.essid ?? w.ssid) || null,
    mac: mac(w.hwaddr ?? w.wlanmac ?? d.mac),
    cpu: num(host.cpuload ?? d.cpuload, 0, 100),
    memory: total && free !== null && free <= total ? Math.round(((total - free) * 100) / total) : null,
    memoryTotal: total,
    memoryFree: free,
    temperature: num(host.temperature ?? d.temperature, -50, 140),
    ethernetMbps: num(eth.speed ?? d.eth_speed, 1, 100000),
    ethernetUp: typeof eth.link === 'boolean' ? eth.link : null,
    associated: typeof w.associated === 'boolean' ? w.associated : null,
    count: num(w.sta_count ?? w.connections ?? w.stations, 0, 4096),
    uptime: num(host.uptime ?? d.uptime),
  }
}
export function stations(raw: string, at = Date.now()) {
  const rows: unknown = JSON.parse(raw)
  if (!Array.isArray(rows) || rows.length > 1024) throw Error('STATIONS')
  const seen = new Set<string>()
  return rows.flatMap((v) => {
    const w = map(v),
      addr = mac(w.mac)
    if (!addr || seen.has(addr)) return []
    seen.add(addr)
    const stats = map(w.stats)
    const tx = stationBytes(stats.tx_bytes ?? w.tx_bytes),
      rx = stationBytes(stats.rx_bytes ?? w.rx_bytes)
    const uptime = num(w.uptime)
    const counter: Counter | null = tx !== null && rx !== null ? { at, uptime, iface: addr, rx, tx } : null
    return [
      {
        ...radio(w),
        wirelessUptime: num(w.conn_time ?? w.uptime),
        mac: addr,
        counter,
        at,
        name: clean(w.name ?? w.lastip),
        model: clean(w.model),
        ip: clean(w.lastip),
        uptime: num(w.uptime),
      },
    ]
  })
}
export type Counter = {
  at: number
  uptime: number | null
  iface: string
  rx: string
  tx: string
  bits?: 32 | 64
}
export function counters(raw: string, at: number, uptime: number | null, iface = 'ath0'): Counter | null {
  for (const row of raw.split('\n')) {
    const [name, values] = row.trim().split(':')
    if (name !== iface || !values) continue
    const cols = values.trim().split(/\s+/)
    if (cols.length < 16 || ![cols[0], cols[8]].every((v) => /^\d{1,20}$/.test(v) && BigInt(v) < 2n ** 64n))
      return null
    return { at, uptime, iface, rx: cols[0], tx: cols[8] }
  }
  return null
}
export function rate(a: Counter | null | undefined, b: Counter | null | undefined, maxGap: number) {
  const none = { rxMbps: null, txMbps: null, rxBytes: null, txBytes: null, seconds: null }
  if (!a || !b || a.iface !== b.iface || a.bits !== b.bits || a.uptime === null || b.uptime === null)
    return none
  const dt = (b.at - a.at) / 1000
  if (
    dt <= 0 ||
    dt > maxGap ||
    b.uptime < a.uptime ||
    Math.abs(b.uptime - a.uptime - dt) > Math.max(2, dt * 0.1)
  )
    return none
  function delta(p: string, q: string) {
    const x = BigInt(p),
      y = BigInt(q),
      mod = b?.bits ? 2n ** BigInt(b.bits) : null
    if (mod && (x >= mod || y >= mod)) return null
    const diff = y >= x ? y - x : mod && x > (mod * 9n) / 10n && y < mod / 10n ? mod - x + y : null
    if (diff === null || diff > BigInt(Number.MAX_SAFE_INTEGER) || (Number(diff) * 8) / dt > 10e9) return null
    return Number(diff)
  }
  const rx = delta(a.rx, b.rx),
    tx = delta(a.tx, b.tx)
  if (rx === null || tx === null) return none
  return { seconds: dt, rxBytes: rx, txBytes: tx, rxMbps: (rx * 8) / dt / 1e6, txMbps: (tx * 8) / dt / 1e6 }
}

// wstalist can return strings for large counters. Never round a JSON number that
// has already lost precision. The connected station MAC defines the interface.
function stationBytes(value: unknown) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const digits = String(value)
  return /^\d{1,20}$/.test(digits) && BigInt(digits) < 2n ** 64n ? digits : null
}
export function stationMeasurements(
  previous: ReturnType<typeof stations> | null | undefined,
  current: ReturnType<typeof stations> | null,
  maxGap: number,
) {
  if (!current) return null
  const before = new Map(previous?.map((s) => [s.mac, s]))
  return current.map((s) => {
    const metrics = rate(before.get(s.mac)?.counter, s.counter, maxGap)
    return { ...s, txMbps: metrics.txMbps, rxMbps: metrics.rxMbps }
  })
}
