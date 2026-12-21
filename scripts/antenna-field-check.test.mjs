import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareSamples } from './antenna-field-check.mjs'
import { compareWithHistory, fieldRun, fieldTemplate } from '../frontend/src/app/admin/antennas/field.ts'
const profile = { model: 'fixture', firmware: '8.7.22', build: 'synthetic', role: 'AP', link: 'PtMP' }
test('30 paired samples are mandatory, and a match cannot grant field approval', () => {
  const pairs = Array.from({ length: 30 }, (_, i) => ({
    actual: { at: i * 1000 + 1, value: i === 0 ? -65 : -62 },
    reference: { at: i * 1000 + 3, value: -60 },
  }))
  const check = () => compareSamples({ ...profile, metric: 'signal', pairs })
  assert.equal(check().matches, 29)
  assert.equal(check().thresholdMet, true)
  assert.equal(check().approval, false)
  pairs[1].actual.value = -65
  assert.equal(check().thresholdMet, false)
  pairs.pop()
  assert.throws(check)
})
test('throughput comparison refuses invalid direction, duplicate windows or unstable load', () => {
  const pairs = Array.from({ length: 30 }, (_, i) => {
    const info = { at: (i + 1) * 5000, start: i * 5000, interface: 'ath0', direction: 'tx' }
    return { stable: true, actual: { ...info, value: 11 }, reference: { ...info, value: 10 } }
  })
  const check = () => compareSamples({ ...profile, metric: 'txMbps', pairs })
  assert.equal(check().matches, 30)
  pairs[0].stable = false
  assert.throws(check)
  pairs[0].stable = true
  pairs[0].reference.direction = 'rx'
  assert.throws(check)
  pairs[0].reference.direction = 'tx'
  pairs[1] = pairs[0]
  assert.throws(check)
})
test('a session has one interface and synchronized overlapping windows', () => {
  const pairs = Array.from({ length: 30 }, (_, i) => {
    const value = { interface: 'ath0', direction: 'tx', value: 10, start: i * 2000, at: i * 2000 + 200 }
    return {
      actual: value,
      reference: { ...value, start: value.start + 900, at: value.at + 900 },
      stable: true,
    }
  })
  const check = () => compareSamples({ ...profile, metric: 'txMbps', pairs })
  assert.throws(check)
  for (const p of pairs) p.reference = { ...p.actual }
  assert.equal(check().matches, 30)
  pairs[2].actual.interface = pairs[2].reference.interface = 'eth0'
  assert.throws(check)
})

function recorded() {
  const binding = { fieldSeries: 'a'.repeat(32), fieldLink: 'PtP', mode: 'AP' }
  const device = {
    identity: { ...profile, family: 'WA', sku: 'fixture', mac: 'FA:00:00:00:00:01' },
    config: { link: binding.fieldLink },
    latest: binding,
    address: '192.0.2.1',
  }
  const history = Array.from({ length: 32 }, (_, i) => {
    const at = (i + 2) * 5000
    return {
      ...binding,
      ssh: true,
      at,
      radioAt: at - 231,
      signal: -64,
      remoteSignal: -70,
      txMbps: 20,
      rxMbps: 40,
      counterAt: at,
      counterStart: at - 5000,
      counterInterface: 'ath0',
    }
  })
  return { device, history }
}

test('panel requires independent references for all four metrics and omits addresses', () => {
  const { device, history } = recorded()
  for (const metric of ['signal', 'remoteSignal', 'txMbps', 'rxMbps']) {
    const run = fieldRun(device, history, metric)
    const input = fieldTemplate(run)
    const check = () => compareWithHistory(input, run)
    const text = JSON.stringify(input)
    assert.ok(!text.includes(device.address) && !text.includes(device.identity.mac))
    assert.equal(
      input.pairs[0].actual.at,
      metric.endsWith('Mbps') ? history[2].counterAt : history[2].radioAt,
    )
    assert.equal(input.pairs[0].actual.value, history[2][metric])
    assert.throws(check)
    for (const p of input.pairs) {
      p.reference = { ...p.actual }
      p.stable = true
    }
    assert.equal(check().matches, 30)
    assert.equal(check().approval, false)
    input.pairs[3].reference.value += 10
    assert.equal(check().matches, 29)
    assert.equal(check().series, input.series)
    assert.deepEqual(
      check().outliers.map((row) => row.index),
      [4],
    )
    input.pairs[4].reference.value += 10
    assert.equal(check().thresholdMet, false)
    input.pairs[7].reference.value = ++input.pairs[7].actual.value
    assert.throws(check, /سجل الجهاز/)
  }
})

test('panel cannot attest to a different build, device series, interval or sequence', () => {
  const { device, history } = recorded()
  const run = fieldRun(device, history, 'signal')
  const input = fieldTemplate(run)
  for (const p of input.pairs) p.reference = { ...p.actual }
  for (const key of ['series', 'model', 'firmware', 'build', 'family', 'sku', 'role', 'link', 'metric'])
    assert.throws(() => compareWithHistory({ ...input, [key]: 'changed' }, run))
  for (const i of [2, 15, 31]) {
    const shortened = fieldRun(
      device,
      history.filter((_, j) => i !== j),
      'signal',
    )
    assert.throws(() => compareWithHistory(input, shortened))
  }
  device.config.link = 'PtMP'
  assert.throws(() => fieldRun(device, history, 'signal'))
})

test('a traffic window must start and end in the same recorded series', () => {
  const { device, history } = recorded()
  history[10].fieldSeries = 'b'.repeat(32)
  const traffic = fieldRun(device, history, 'rxMbps')
  assert.equal(traffic.points.length, 29)
  assert.throws(() => fieldTemplate(traffic))
  delete history[11].radioAt
  history[12].ssh = false
  assert.throws(() => fieldTemplate(fieldRun(device, history, 'signal')))
})
