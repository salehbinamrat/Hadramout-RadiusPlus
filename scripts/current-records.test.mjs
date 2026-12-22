import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const version = read('VERSION').trim()
const progress = 'docs/RADIUSPLUS-PROGRESS-AR.md'

// Only the introduction owns the source version. Release notes, historical
// reports and installed versions are distinct records and may legitimately differ.
function checkSourceLabel(text, file) {
  const intro = text.split(/^## /m, 1)[0]
  const versions = [...intro.matchAll(/^(?:> )?(?:إصدار المصدر|الإصدار المحلي|الإصدار) \*\*([^*]+)\*\*/gm)]
  assert.deepEqual(versions.map(match => match[1]), [version], file + ' must identify VERSION exactly once')
  assert.ok(intro.includes('](' + (file === progress ? '../' : '') + 'NEXT-TASK.md)'), file + ' needs a resume link')
}

function checkResume(text) {
  const sections = text.split(/^## /m).filter(s => /^الاستئناف المعتمد(?:\s|$)/u.test(s))
  assert.equal(sections.length, 1, 'Exactly one current resume section is required')
  const [current] = sections
  assert.ok(current.includes('](MASTER-DEVELOPMENT-PLAN.md)'), 'Resume must refer to the master plan')
  assert.doesNotMatch(current, /\/pull\/22(?:\D|$)|(?:الطلب|طلب|PR|#)\s*22(?!\d)/iu, 'PR 22 is historical')
}

for (const file of ['README.md', progress]) {
  test('RP-03 ' + file + ' identifies the source without relying on a history entry', () => {
    checkSourceLabel(read(file), file)
  })
}

test('RP-03 a historical matching version cannot mask a missing, stale or duplicate current declaration', () => {
  const declaration = '> إصدار المصدر **' + version + '**'
  const history = '\n## سجل اللقطات\nالإصدار **24.0.3**\n' + declaration
  const link = '[متابعة](NEXT-TASK.md)\n'
  checkSourceLabel(link + declaration + history, 'README.md')
  for (const current of ['', 'الإصدار المحلي **0.0.0**', declaration + '\n' + declaration])
    assert.throws(() => checkSourceLabel(link + current + history, 'README.md'), /exactly once/)
  assert.throws(() => checkSourceLabel(declaration + history, 'README.md'), /resume link/)
})

test('RP-03 the active resume pointer belongs to one master plan', () => {
  checkResume(read('NEXT-TASK.md'))
})

test('RP-03 historical PR 22 is retained but cannot replace current instructions', () => {
  const current = '## الاستئناف المعتمد\n[الخطة](MASTER-DEVELOPMENT-PLAN.md)\n'
  const history = '## سجل سابق\n[طلب 22](https://github.com/salehbinamrat/Hadramout-RadiusPlus/pull/22)\n'
  checkResume(history + current + 'راجع طلب 220\n')
  assert.throws(() => checkResume(current + current), /Exactly one/)
  assert.throws(() => checkResume(history), /Exactly one/)
  assert.throws(() => checkResume(current + '[عودة](/pull/22/checks)'), /historical/)
  assert.throws(() => checkResume(current + 'راجع الطلب 22'), /historical/)
})

function checkResumeLayout(text) {
  checkResume(text)
  assert.match(text, /^# [^\n]+\n\s*## الاستئناف المعتمد(?:\s|$)/u, 'Competing instructions before the current resume section')
  assert.doesNotMatch(text, /^## [^\n]+\n\s*## /mu, 'Empty resume section')
}

test('RP-03 a clean text merge must not introduce a second set of instructions before the resume section', () => {
  const title = '# نقطة الاستئناف\n\n'
  const current = '## الاستئناف المعتمد\n[الخطة](MASTER-DEVELOPMENT-PLAN.md)\n'
  const stale = 'تأتي RP-02 في فرع مستقل.\n\n## سجل سابق\n\n'
  assert.throws(() => checkResumeLayout(title + stale + current), /Competing/)
  assert.throws(() => checkResumeLayout(title + current + '## سجل سابق\n\n## نتائج\n...'), /Empty/)
  checkResumeLayout(read('NEXT-TASK.md'))
})

test('RP-03 the historical snapshot retains its own body after installer notes are integrated', () => {
  assert.match(read(progress), /^## لقطة تاريخية للنسخة 24\.0\.3\n\s*الإصدار \*\*24\.0\.3\*\*/mu)
})
