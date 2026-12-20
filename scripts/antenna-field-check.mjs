// Offline comparison only. Never contacts a device or grants production approval.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { strict as assert } from 'node:assert'
export function compareSamples(input) {
  const { model, firmware, build, role, link, metric, pairs } = input
  assert.ok([model, firmware, build, role, link].every((v) => typeof v === 'string' && v.trim().length > 0))
  assert.ok(['AP', 'Station'].includes(role) && ['PtP', 'PtMP'].includes(link))
  assert.ok(['signal', 'txMbps', 'rxMbps'].includes(metric))
  assert.ok(Array.isArray(pairs) && pairs.length === 30, 'يلزم 30 زوجًا مستقلًا')
  const iface = pairs[0]?.actual?.interface
  if (metric !== 'signal') assert.ok(typeof iface === 'string' && /^[a-zA-Z0-9_.-]{1,32}$/.test(iface))
  let previous = [0, 0],
    matches = 0
  const errors = []
  for (const { actual, reference, stable } of pairs) {
    const sample = [actual, reference]
    for (const [i, p] of sample.entries()) {
      assert.ok(
        Number.isFinite(p.value) && Number.isSafeInteger(p.at) && p.at > previous[i],
        'قياس مفقود أو توقيت متكرر',
      )
      if (metric === 'signal') assert.ok(p.value >= -130 && p.value < 0)
      else {
        assert.ok(p.value >= 0 && Number.isSafeInteger(p.start) && p.start < p.at && p.start >= previous[i])
        assert.ok(
          p.interface === iface && p.interface === reference.interface && p.direction === metric.slice(0, 2),
          'وحّد الواجهة والاتجاه',
        )
      }
      previous[i] = p.at
    }
    assert.ok(Math.abs(actual.at - reference.at) <= 1000, 'فرق توقيت العينة أكبر من ثانية')
    if (metric !== 'signal') {
      assert.ok(stable === true && reference.value > 0, 'يتطلب النقل حملًا مستقرًا ومرجعًا موجبًا')
      const duration = actual.at - actual.start
      assert.equal(duration, reference.at - reference.start, 'وحّد مدة القياس')
      assert.ok(
        Math.abs(actual.start - reference.start) <= Math.min(1000, duration * 0.05),
        'يلزم تداخل 95% على الأقل بين نافذتي القياس',
      )
    }
    const error = Math.abs(actual.value - reference.value) * (metric === 'signal' ? 1 : 100 / reference.value)
    if (error <= (metric === 'signal' ? 2 : 10) + 1e-9) matches++
    errors.push(error)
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
    worstDifference: Math.max(...errors),
    unit: metric === 'signal' ? 'dB' : '%',
    approval: false,
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = compareSamples(JSON.parse(readFileSync(process.argv[2], 'utf8')))
    console.log(JSON.stringify(result, null, 2))
    if (!result.thresholdMet) process.exitCode = 1
  } catch {
    console.error('تعذّرت المقارنة. راجع صيغة الملف والتوقيت والاتجاه وعينات الحمل.')
    process.exitCode = 2
  }
}
