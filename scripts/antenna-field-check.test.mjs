import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareSamples } from './antenna-field-check.mjs'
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
