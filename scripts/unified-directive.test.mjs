import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('../', import.meta.url)
const read = (name) => readFileSync(new URL(name, root), 'utf8')
const path = 'docs/directives/RadiusPlus-Unified-Executive-Directive-EN.md'
const original = read(path)
const plan = read('MASTER-DEVELOPMENT-PLAN.md')
const acceptance = read('TEST-RESULTS.md').split('<a id="capability-acceptance"></a>')[1]?.split('\n### ')[0]
const ids = Array.from({ length: 10 }, (_, i) => 'C' + String(i + 1).padStart(2, '0'))
const rows = (value) => value.split('\n').filter(line => /^\| C\d\d\b/.test(line))

test('the adopted directive preserves the source attachment and remains reachable from the plan', () => {
  assert.equal(createHash('sha256').update(original).digest('hex'),
    '6887bd6eae66484bf0ed206044e380e11e38657ec26da867f1bbdc9a89ce5aa9')
  assert.ok(plan.includes('](' + path + ')'))
  assert.ok(plan.includes('](TEST-RESULTS.md#capability-acceptance)'))
  assert.ok(read('NEXT-TASK.md').includes('](MASTER-DEVELOPMENT-PLAN.md)'))
})

test('each capability has one foundation, a responsible review, an evidence gap and a rollback', () => {
  assert.ok(acceptance)
  for (const document of [original, plan, acceptance]) {
    assert.deepEqual(rows(document).map(line => line.slice(2, 5)), ids)
  }
  for (const line of rows(acceptance)) {
    const fields = line.split('|').slice(1, -1).map(s => s.trim())
    assert.equal(fields.length, 4)
    assert.ok(fields.every(Boolean))
    assert.match(fields[1], /\b(PASS|FAIL|SKIPPED|BLOCKED|NOT RUN)\b/)
  }
})

test('every foundation links to at least two real implementation sources', () => {
  for (const line of rows(plan)) {
    const paths = [...line.matchAll(/\]\(((?:frontend|backend|mobile)\/[^)]+)\)/g)]
    assert.ok(paths.length >= 2, line.slice(2, 5))
    for (const [, target] of paths) {
      assert.ok(statSync(new URL(target, root)).isFile(), target)
    }
  }
})
