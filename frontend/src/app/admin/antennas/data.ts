export type Ref = { id: string; name: string }
export type Metric = {
  at: number
  signal?: number | null
  txMbps?: number | null
  rxMbps?: number | null
  [key: string]: unknown
}
export type Radio = Metric & {
  stations?: Array<Metric & { name: string; mac: string }> | null
  mode?: string
  issue?: string
  count?: number
  capabilities?: Record<string, boolean>
}
export type Config = {
  site: string
  tower: string
  sector: string
  group: string
  link: string
  peer: string
  notes: string
  port: number
  https: boolean
  httpsPort: number
  ping: boolean
  alerts: boolean
  snmp: string
  snmpPort: number
  ifIndex: number
  poll: number
  reach: number
  backup: string
  retain: number
  trafficGroup: string
  countTraffic: boolean
  latitude: number | null
  longitude: number | null
  limits: Record<string, number>
}
export type Device = Ref & {
  address: string
  routerId: string
  areaId: string
  revision: number
  state: string
  mac?: string
  latest: Radio
  stale: boolean
  identity?: { model: string; sku: string; family: string; firmware: string; build?: string }
  config: Config
  fingerprint?: string
  request?: string
  lastSeen?: string
  lastBackup?: string
  maintenanceFrom?: string
  maintenanceTo?: string
  health: { score: number | null; reasons: string[] }
}
export type Point = Ref & {
  network: string
  area: string
  site: string
  tower: string
  sector: string
  group: string
  peer: string
  latitude: number | null
  longitude: number | null
  trafficGroup: string | null
  mac: string
  state: string
  signal?: number
  tx?: number
  rx?: number
  score: number | null
  weak: boolean
  noisy: boolean
  latency?: number
  count?: number
  stale: boolean
}
export type Item = {
  id: string
  at: string
  code: string
  kind: string
  node: Ref
  resolved?: string
  ackBy?: string
  assigned?: string
  actor?: string
}
export type Panel = {
  nodes: Device[]
  total: number
  grants: string[]
  locations: Ref[]
  networks: Ref[]
  subscriptions?: { external: boolean; networks: string[] }
  management?: {
    external: boolean
    policies: Array<{
      routerId: string
      revision: string
      policy: { cidrs: string[]; ssh: number[]; https: number[]; snmp: number[]; isolatedV2: boolean } | null
    }>
  }
  overview: Point[]
  limited: boolean
  backlog?: {count: number; seconds: number} | null
  heartbeat: string
  diagnostics?: Array<{ at: number; finding: string; evidence: string; confidence: string; action: string }>
  active: number
  unread?: number
  failedBackups?: number
  report?: {
    start: string
    end: number
    partial: boolean
    outages: Array<Ref & { count: number; seconds: number }>
    series: Array<{
      at: number
      rx: number | null
      tx: number | null
      attempts: number
      valid: number
      ambiguous: number
    }>
  }
  alerts: Item[]
  fast: boolean
  log: Item[]
  device?: Device
  history?: Metric[]
  hourly?: boolean
  hourWindow?: { from: number; to: number }
  snapshots?: Array<{
    identity?: { firmware?: string; build?: string }
    id: string
    at: string
    digest: string
    actor: string
  }>
}
export type Send = (action: string, data: unknown) => Promise<void>
export const states: Record<string, string> = {
  PENDING: 'بانتظار الفحص',
  ONLINE: 'متصل',
  DEGRADED: 'تعذرت القراءة',
  UNREACHABLE: 'تعذّر الوصول',
  BLOCKED: 'أُوقف الجمع',
}
export const reasons: Record<string, string> = {
  UNREACHABLE: 'فُقد الوصول عبر مسار الإدارة',
  AUTH: 'رُفض الاعتماد وأُوقفت المحاولات',
  SSH: 'تعذّر اتصال SSH',
  FINGERPRINT: 'بصمة SSH لا تطابق البصمة الموثوقة',
  IDENTITY: 'تعذرت مطابقة MAC',
  UNSUPPORTED: 'الموديل أو الإصدار غير مدعوم',
  TIMEOUT: 'انتهت مهلة القراءة',
  SNMP_INDEX: 'لا يوجد صف للقياس في فهرس الراديو المحدد',
  NO_DATA: 'لا تتوفر قياسات',
  POLICY: 'راجع شبكة الإدارة والاعتماد',
  STATUS: 'تعذّرت قراءة الحالة',
  WEAK: 'إشارة ضعيفة',
  DROP: 'هبوط مفاجئ',
  CHAINS: 'تفاوت السلاسل',
  NOISE: 'ضوضاء مرتفعة',
  BUSY: 'ازدحام وقت البث',
  SNR: 'انخفاض نسبة الإشارة للضوضاء',
  CPU: 'ارتفاع المعالج',
  MEMORY: 'ارتفاع الذاكرة',
  HEAT: 'ارتفاع الحرارة',
  CAPACITY: 'انخفاض السعة',
  ETHERNET: 'انخفاض سرعة المنفذ',
  LINK: 'سقوط ارتباط إيثرنت',
  WIRELESS: 'فصل الارتباط اللاسلكي',
  STATIONS: 'انخفاض عدد المحطات',
  RESTARTS: 'إقلاع متكرر',
  SNMP: 'تعذّرت قراءة SNMP',
  HTTPS: 'تعذّرت قراءة HTTPS',
  LATENCY: 'تأخير مرتفع',
  LOSS: 'فقد حزم',
  BACKUP: 'تعذّر النسخ',
  BACKUP_OK: 'نجح النسخ',
  BACKUP_FAILED: 'فشل النسخ',
  CONFIG: 'اختلفت الإعدادات بين نسختين',
  DUPLICATE: 'هوية مكررة في الشبكة',
  DISCOVER: 'طلب اكتشاف',
  PROBE: 'طلب فحص',
  READ_OK: 'اكتملت القراءة',
  ACK: 'استلام حادثة',
  EDIT: 'تعديل',
  ARCHIVE: 'أرشفة',
  SCHEDULE: 'جدولة',
  CANCEL: 'إلغاء الجدولة',
  ALIGN: 'محاذاة',
  COMPARE: 'مقارنة إعدادات',
  DOWNLOAD: 'تنزيل نسخة مشفرة',
  VERIFY: 'فحص سلامة',
  PUSH_UNDELIVERED: 'تعذر تسليم الإشعار',
}
export const labels: Record<string, string> = {
  mode: 'الوضع',
  ssid: 'SSID',
  uptime: 'التشغيل بالثواني',
  wirelessUptime: 'الارتباط بالثواني',
  count: 'المحطات',
  cpu: 'المعالج %',
  memory: 'الذاكرة %',
  temperature: 'الحرارة °C',
  ethernetUp: 'ارتباط المنفذ',
  ethernetMbps: 'المنفذ Mbps',
  signal: 'الإشارة المحلية dBm',
  remoteSignal: 'الطرف المقابل dBm',
  noise: 'الضوضاء dBm',
  snr: 'SNR dB',
  cinr: 'CINR dB',
  chain0: 'Chain 0',
  chain1: 'Chain 1',
  chainDiff: 'الفرق dB',
  txPower: 'قوة البث dBm',
  frequency: 'التردد MHz',
  channelWidth: 'عرض القناة MHz',
  airtime: 'وقت البث %',
  quality: 'جودة airMAX %',
  capacity: 'سعة airMAX %',
  distance: 'المسافة',
  ccq: 'CCQ %',
  mcs: 'MCS',
  txLatency: 'تأخير الإرسال',
  latency: 'الاستجابة ms',
  loss: 'الفقد %',
  errors: 'الأخطاء',
  retries: 'إعادة المحاولة',
  txMbps: 'الإرسال الفعلي Mbps',
  rxMbps: 'الاستقبال الفعلي Mbps',
  txRate: 'معدل ربط TX الخام',
  rxRate: 'معدل ربط RX الخام',
  downloadCapacity: 'سعة التنزيل Mbps',
  uploadCapacity: 'سعة الرفع Mbps',
  txBytes: 'بايت مرسل خلال العينة',
  rxBytes: 'بايت مستلم خلال العينة',
  lanRxMbps: 'استقبال Ethernet Mbps',
  lanTxMbps: 'إرسال Ethernet Mbps',
  snmpSignal: 'إشارة SNMP',
  snmpNoise: 'ضوضاء SNMP',
  snmp: 'قراءة SNMP',
  https: 'قراءة HTTPS',
  ssh: 'قراءة SSH',
  reach: 'الوصول عبر ICMP',
}
export const fmt = (v: unknown) =>
  v == null || v === ''
    ? '—'
    : typeof v === 'boolean'
      ? v
        ? 'نعم'
        : 'لا'
      : typeof v === 'number'
        ? Number(v.toFixed(3)).toLocaleString('en-US', { maximumFractionDigits: 3 })
        : String(v)
export const time = (v?: string | number) =>
  v
    ? new Date(v).toLocaleString('ar-YE-u-nu-latn', {
        timeZone: 'Asia/Aden',
        dateStyle: 'short',
        timeStyle: 'medium',
      })
    : '—'
export function totals(points: Point[]) {
  const keys = new Map<string, Point[]>()
  for (const p of points)
    if (p.trafficGroup) {
      const key = JSON.stringify([p.network, p.trafficGroup.normalize('NFKC').trim().toLowerCase()])
      keys.set(key, [...(keys.get(key) ?? []), p])
    }
  const eligible = [...keys.values()]
    .filter((group) => group.length === 1)
    .map((g) => g[0])
    .filter((s) => s.tx != null && s.rx != null && !s.stale)
  return {
    mbps: eligible.length ? eligible.reduce((s, v) => s + v.tx! + v.rx!, 0) : null,
    used: eligible.length,
    conflicts: [...keys.values()].filter((g) => g.length > 1).length,
  }
}
export function csv(rows: unknown[][]) {
  const cell = (v: unknown) => {
    let s = v == null ? '' : String(v)
    if (typeof v === 'string' && /^[\s\u0000-\u001f]*[=+@-]/.test(s)) s = "'" + s
    return '"' + s.replaceAll('"', '""') + '"'
  }
  const url = URL.createObjectURL(
    new Blob(['\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = 'hadramout-antennas.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
