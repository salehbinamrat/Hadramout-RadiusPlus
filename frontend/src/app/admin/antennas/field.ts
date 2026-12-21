// Pure comparison shared by the operator panel and the offline CLI. The input
// describes observations only. It is never a device or release approval.
import type { Device, Metric } from './data.ts'

function check(valid: unknown, message = 'بيانات المقارنة غير مكتملة'): asserts valid {
  if (!valid) throw new Error(message)
}
function record(input: unknown): asserts input is Record<string, unknown> {
  check(input && typeof input === 'object' && !Array.isArray(input))
}
function text(input: unknown): input is string {
  return typeof input === 'string' && input.trim().length > 0 && input.length <= 128
}
function timestamp(input: unknown): input is number {
  return typeof input === 'number' && Number.isSafeInteger(input) && input >= 0 && input <= 8640000000000000
}
type Reading = { at: number; value: number; interface?: string; direction?: string; start?: number }
export const fieldMetrics = ['signal', 'remoteSignal', 'txMbps', 'rxMbps']
const signal = (metric: string) => metric === 'signal' || metric === 'remoteSignal'

function reading(input: unknown, metric: string, previous: number): Reading {
  record(input)
  const { at, value, start, interface: iface, direction } = input
  check(
    timestamp(at) && at > previous && typeof value === 'number' && Number.isFinite(value),
    'أدخل توقيتًا متزايدًا وقيمة رقمية لكل عينة',
  )
  if (signal(metric)) {
    check(value >= -130 && value < 0, 'تحقق من الإشارة بوحدة dBm')
    return { at, value }
  }
  check(value >= 0 && timestamp(start) && start >= previous && start < at, 'راجع بداية كل فترة نقل ونهايتها')
  check(
    typeof iface === 'string' && /^[a-zA-Z0-9_.-]{1,32}$/.test(iface) && direction === metric.slice(0, 2),
    'وحّد الواجهة واتجاه النقل',
  )
  return { at, value, start, interface: iface, direction }
}

export function compareSamples(input: unknown) {
  record(input)
  const { model, firmware, build, role, link, metric, pairs } = input
  check(text(model) && text(firmware) && text(build))
  check((role === 'AP' || role === 'Station') && (link === 'PtP' || link === 'PtMP'))
  check(text(metric) && fieldMetrics.includes(metric))
  check(Array.isArray(pairs) && pairs.length === 30, 'يلزم 30 زوجًا مستقلًا')
  const dbm = signal(metric)
  let matches = 0,
    lastActual = 0,
    lastReference = 0
  let iface: string | undefined
  const differences: number[] = []
  const outliers: { index: number; actual: Reading; reference: Reading; difference: number }[] = []
  for (const pair of pairs) {
    record(pair)
    const a = reading(pair.actual, metric, lastActual)
    const b = reading(pair.reference, metric, lastReference)
    lastActual = a.at
    lastReference = b.at
    check(Math.abs(a.at - b.at) <= 1000, 'فرق توقيت العينة أكبر من ثانية')
    if (!dbm) {
      iface ??= a.interface
      check(a.interface === iface && b.interface === iface, 'يجب أن تتطابق الواجهات خلال المقارنة')
      check(pair.stable === true && b.value > 0, 'يتطلب النقل حملًا مستقرًا ومرجعًا موجبًا')
      const duration = a.at - a.start!
      check(duration === b.at - b.start!, 'وحّد مدة القياس')
      check(
        Math.abs(a.start! - b.start!) <= Math.min(1000, duration * 0.05),
        'يلزم تداخل 95% على الأقل بين نافذتي القياس',
      )
    }
    const error = dbm ? Math.abs(a.value - b.value) : (Math.abs(a.value - b.value) * 100) / b.value
    check(Number.isFinite(error))
    if (error <= (dbm ? 2 : 10) + 1e-9) matches++
    else outliers.push({ index: differences.length + 1, actual: a, reference: b, difference: error })
    differences.push(error)
  }
  return {
    model,
    firmware,
    build,
    role,
    link,
    metric,
    interface: iface,
    matches,
    pairs: 30,
    thresholdMet: matches >= 29,
    worstDifference: Math.max(...differences),
    unit: dbm ? 'dB' : '%',
    firstAt: pairs[0].actual.at as number,
    lastAt: lastActual,
    outliers,
    approval: false,
  }
}

// Use recorded metadata instead of assigning today's model to pre-upgrade
// samples. A traffic interval needs both endpoints from the same series.
export function fieldRun(device: Device, history: Metric[], metric: string) {
  const { identity, latest } = device
  const { mode: role, fieldSeries: series, fieldLink: link } = latest
  check(fieldMetrics.includes(metric), 'اختر الإشارة المحلية أو البعيدة أو معدل النقل الفعلي')
  check(
    link === device.config.link && (link === 'PtP' || link === 'PtMP'),
    'حدّد نمط الرابط ثم انتظر قراءة جديدة',
  )
  check(
    identity?.build &&
      text(identity.model) &&
      text(identity.firmware) &&
      (role === 'AP' || role === 'Station') &&
      typeof series === 'string' &&
      /^[0-9a-f]{32}$/.test(series),
    'يلزم إثبات الطراز والبناء ووضع التشغيل في قراءة حديثة',
  )
  const header = {
    model: identity.model,
    sku: identity.sku,
    family: identity.family,
    firmware: identity.firmware,
    build: identity.build,
    role,
    link,
    metric,
    series,
  }
  const points: Reading[] = []
  const dbm = signal(metric)
  let lastCounter: unknown
  for (const row of history) {
    if (row.fieldSeries !== series || row.ssh !== true || row.mode !== role || row.fieldLink !== link) {
      lastCounter = undefined
      continue
    }
    const value = row[metric]
    const at = dbm ? row.radioAt : row.counterAt
    const hasStart = timestamp(lastCounter) && lastCounter === row.counterStart
    lastCounter = row.counterAt
    if (typeof value !== 'number' || !timestamp(at) || (!dbm && !hasStart)) continue
    const item = dbm
      ? { at, value }
      : {
          at,
          value,
          start: row.counterStart,
          interface: row.counterInterface,
          direction: metric.slice(0, 2),
        }
    points.push(reading(item, metric, points.at(-1)?.at ?? 0))
  }
  return { header, points }
}
type Run = ReturnType<typeof fieldRun>
export function fieldTemplate({ header, points }: Run) {
  check(points.length >= 30, 'يلزم 30 قياسًا صالحًا على الأقل')
  const dbm = signal(header.metric)
  return {
    ...header,
    pairs: points.slice(-30).map((actual) =>
      dbm
        ? { actual: { ...actual }, reference: { at: null, value: null } }
        : {
            actual: { ...actual },
            stable: false,
            reference: {
              at: null,
              start: null,
              interface: actual.interface,
              direction: actual.direction,
              value: null,
            },
          },
    ),
  }
}

export function compareWithHistory(input: unknown, { header, points }: Run) {
  record(input)
  check(
    Object.entries(header).every(([k, v]) => input[k] === v),
    'الملف لجهاز أو إصدار أو مؤشر مختلف',
  )
  const result = compareSamples(input)
  const index = points.findIndex((p) => p.at === result.firstAt)
  check(index >= 0, 'افتح الفترة التي تشمل القراءات الأصلية كاملة')
  const pairs = input.pairs as { actual: Reading }[]
  for (const [i, { actual }] of pairs.entries()) {
    const p = points[index + i]
    check(
      p &&
        p.at === actual.at &&
        p.value === actual.value &&
        p.start === actual.start &&
        p.interface === actual.interface &&
        p.direction === actual.direction,
      'القراءات في الملف لا تطابق سجل الجهاز المتتالي في الفترة المعروضة',
    )
  }
  return { ...header, ...result }
}
