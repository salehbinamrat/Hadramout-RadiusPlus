import type { Settings } from './policy.ts'
import type { status, rate } from './telemetry.ts'
export type Metrics = Partial<
  ReturnType<typeof status> &
    ReturnType<typeof rate> & {
      at: number
      collectedAt: number
      radioAt: number
      fieldSeries: string
      fieldLink: string
      counterAt: number
      counterStart: number
      counterInterface: string
      snmpIndexMissing: boolean
      latency: number | null
      loss: number | null
      lanTxMbps: number | null
      lanRxMbps: number | null
      reach: boolean | null
      issue: string | null
      ssh: boolean
      snmp: boolean | null
      https: boolean | null
      restarts: number
      snmpSignal: number | null
      snmpNoise: number | null
      backupFailed: boolean
      configurationChanged: boolean
    }
>
export type Condition = boolean | undefined
export function evaluate(m: Metrics, p: Metrics, c: Settings) {
  const l = c.limits
  const above = (n: number | null | undefined, x: number) => (n == null ? undefined : n > x)
  const below = (n: number | null | undefined, x: number) => (n == null ? undefined : n < x)
  return {
    WEAK: m.signal == null ? undefined : m.signal < l.weak ? true : m.signal >= l.recover ? false : undefined,
    DROP: p.signal != null && m.signal != null ? p.signal - m.signal >= l.drop : undefined,
    NOISE: above(m.noise, l.noise),
    SNR: below(m.snr, l.snr),
    CHAINS: above(m.chainDiff, l.chain),
    LATENCY: above(m.latency, l.latency),
    LOSS: above(m.loss, l.loss),
    BUSY: above(m.airtime, l.airtime),
    CPU: above(m.cpu, l.cpu),
    MEMORY: above(m.memory, l.memory),
    HEAT: above(m.temperature, l.heat),
    CAPACITY: l.capacity ? below(m.downloadCapacity, l.capacity) : undefined,
    ETHERNET: below(m.ethernetMbps, l.minEthernet),
    LINK: m.ethernetUp == null ? undefined : !m.ethernetUp,
    WIRELESS: m.mode === 'Station' && m.associated != null ? !m.associated : undefined,
    STATIONS: p.count != null && p.count >= 3 && m.count != null ? m.count <= p.count / 2 : undefined,
    RESTARTS: m.restarts == null ? undefined : m.restarts >= l.restarts,
    SNMP: m.snmp == null ? undefined : !m.snmp,
    SNMP_INDEX: m.snmpIndexMissing,
    HTTPS: m.https == null ? undefined : !m.https,
    BACKUP: m.backupFailed,
    CONFIG: m.configurationChanged,
  }
}
export function health(m: Metrics, c: Settings) {
  const states = evaluate(m, {}, c)
  const factors = Object.entries(states).filter(([, v]) => v !== undefined)
  if (!m.ssh || (m.signal == null && m.rxMbps == null && m.txMbps == null) || !factors.length)
    return { score: null, reasons: [] }
  const reasons = factors.filter(([, v]) => v).map(([key]) => key)
  return { score: Math.round(100 * (1 - reasons.length / factors.length)), reasons }
}
export type Continuity = {
  failures?: number
  successes?: number
  lossWindow?: boolean[]
  boots?: number[]
  lastPoll?: number
  nextPoll?: number
}
export function continuity(prev: Continuity, m: Metrics, p: Metrics, c: Settings, now: number) {
  const success = m.ssh === true || m.reach === true
  const failed = m.reach === false && !m.ssh && (!m.issue || ['SSH', 'TIMEOUT'].includes(m.issue))
  const failures = failed ? (prev.failures ?? 0) + 1 : 0,
    successes = success ? (prev.successes ?? 0) + 1 : 0
  const lossWindow = (prev.lossWindow ?? []).slice(-19)
  if (m.reach != null) lossWindow.push(m.reach)
  const boots = (prev.boots ?? []).filter((t) => t > now - 3600000)
  if (m.uptime != null && p.uptime != null && m.uptime < p.uptime) boots.push(now)
  return {
    failures,
    successes,
    boots,
    lossWindow,
    loss: lossWindow.length === 20 ? (100 * lossWindow.filter((x) => !x).length) / 20 : null,
    unreachable: failures >= c.limits.down ? true : successes >= c.limits.up ? false : undefined,
  }
}
export type Hour = {
  trafficGroup?: string | null
  samples: number
  valid: number
  signalCount: number
  signalSum: number
  rxBytes: number
  txBytes: number
  seconds: number
  peak: number | null
  minimum: number | null
  peakAt: number | null
}
export function addHour(prev: Hour | undefined, m: Metrics, trafficGroup: string | null = null) {
  const a = prev ?? {
    samples: 0,
    valid: 0,
    signalCount: 0,
    signalSum: 0,
    rxBytes: 0,
    txBytes: 0,
    seconds: 0,
    peak: null,
    minimum: null,
    peakAt: null,
  }
  a.trafficGroup = !a.samples || a.trafficGroup === trafficGroup ? trafficGroup : null
  a.samples++
  if (m.ssh) a.valid++
  if (m.signal != null) {
    a.signalSum += m.signal
    a.signalCount++
  }
  if (m.rxMbps != null && m.txMbps != null && m.seconds && m.rxBytes != null && m.txBytes != null) {
    const total = m.rxMbps + m.txMbps
    if (a.peak === null || total > a.peak) {
      a.peak = total
      a.peakAt = m.at ?? null
    }
    a.minimum = Math.min(a.minimum ?? total, total)
    a.rxBytes += m.rxBytes
    a.txBytes += m.txBytes
    a.seconds += m.seconds
  }
  return a
}
export function summary(h: Hour) {
  return {
    samples: h.samples,
    valid: h.valid,
    seconds: h.seconds,
    signal: h.signalCount ? h.signalSum / h.signalCount : null,
    rxMbps: h.seconds ? (h.rxBytes * 8) / h.seconds / 1e6 : null,
    txMbps: h.seconds ? (h.txBytes * 8) / h.seconds / 1e6 : null,
    rxBytes: h.seconds ? h.rxBytes : null,
    txBytes: h.seconds ? h.txBytes : null,
    peak: h.peak,
    minimum: h.minimum,
    peakAt: h.peakAt,
    coverage: h.samples ? (h.valid * 100) / h.samples : null,
  }
}

// These are observations, not commands or inferred power failures. Ignore
// incomplete samples, long gaps and counters crossing a reboot.
export function diagnose(history: Metrics[], c: Settings) {
  const last = history.at(-1)
  const result: Array<{ finding: string; evidence: string; confidence: string; action: string; at: number }> =
    []
  if (!last?.at || !last.ssh) return result
  const recent: Metrics[] = []
  for (let i = history.length - 1; i >= 0 && recent.length < 30; i--) {
    const row = history[i],
      next = recent[0]
    if (
      !row.at ||
      !row.ssh ||
      (next && next.at! - row.at > 3 * c.poll * 1000) ||
      (next?.uptime != null && row.uptime != null && next.uptime < row.uptime)
    )
      break
    recent.unshift(row)
  }
  function add(finding: string, evidence: string, action: string, confidence = 'متوسطة') {
    result.push({ finding, evidence, confidence, action, at: last!.at! })
  }
  const signals = recent.flatMap((m) => (m.signal == null ? [] : [m.signal]))
  const noises = recent.flatMap((m) => (m.noise == null ? [] : [m.noise]))
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length
  const change = (xs: number[]) => Math.round(mean(xs.slice(-3)) - mean(xs.slice(0, 3)))
  if (signals.length >= 6 && change(signals) <= -c.limits.drop)
    add(
      'تراجع مستمر في الإشارة',
      change(signals) + ' dB بين متوسط أول وآخر ثلاث قراءات',
      'افحص خط النظر وتثبيت الهوائي وقارن حرارة الجهاز.',
    )
  if (noises.length >= 6 && change(noises) >= c.limits.drop)
    add(
      'ارتفاع أرضية الضوضاء',
      change(noises) + ' dB بين متوسط أول وآخر ثلاث قراءات',
      'ابحث عن مصدر تداخل في نفس الفترة.',
    )
  if (last.signal != null && last.signal < c.limits.weak && last.noise != null && last.noise > c.limits.noise)
    add(
      'ضعف مع ضوضاء مرتفعة',
      last.signal + ' / ' + last.noise + ' dBm',
      'راجع الاستقطاب والمحاذاة قبل بحث تغيير القناة.',
    )
  const speeds = recent.flatMap((m) => (m.ethernetMbps == null ? [] : [m.ethernetMbps]))
  if (last.ethernetMbps != null && speeds.length && last.ethernetMbps < Math.max(...speeds))
    add(
      'انخفضت سرعة Ethernet',
      Math.max(...speeds) + ' → ' + last.ethernetMbps + ' Mbps',
      'راجع تفاوض المنفذ وسلامة الكابل والموصلات.',
      'مرتفعة للقياس',
    )
  const baseline = recent[0]
  if (
    baseline?.retries != null &&
    last.retries != null &&
    last.retries > baseline.retries &&
    last.airtime != null &&
    last.airtime > c.limits.airtime
  )
    add(
      'اشتباه ازدحام أو تشويش',
      last.airtime + '% · ' + (last.retries - baseline.retries) + ' إعادة إرسال',
      'راجع المحطات الأعلى استهلاكًا لوقت البث.',
    )
  if (
    last.signal != null &&
    last.signal >= c.limits.recover &&
    last.downloadCapacity != null &&
    last.downloadCapacity > 0 &&
    last.rxMbps != null &&
    last.rxMbps < last.downloadCapacity * 0.1 &&
    last.airtime != null &&
    last.airtime > c.limits.airtime
  )
    add(
      'نقل منخفض رغم قوة الإشارة وانشغال القناة',
      last.rxMbps.toFixed(2) + ' / ' + last.downloadCapacity + ' Mbps',
      'تحقق من وجود طلب فعلي على التنزيل ومن اتجاه القياس قبل استنتاج عطل.',
      'منخفضة',
    )
  return result
}
