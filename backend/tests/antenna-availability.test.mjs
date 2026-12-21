import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { enabled, alignmentAvailable } from '../src/server/antennas/runtime.ts'
import { superviseAntennas } from '../src/server/antennas/supervisor.ts'

function defaults(t) {
  for (const key of ['ANTENNAS_ENABLED', 'ANTENNA_FAST', 'ANTENNA_FAST_LAB', 'ANTENNA_WORKER_MODE']) {
    const saved = process.env[key]
    delete process.env[key]
    t.after(() => {
      if (saved === undefined) delete process.env[key]
      else process.env[key] = saved
    })
  }
}

test('antenna monitoring and alignment work by default with legacy and maintenance compatibility', async (t) => {
  defaults(t)
  assert.equal(enabled(), true)
  assert.equal(alignmentAvailable(), true)
  process.env.ANTENNAS_ENABLED = 'lab'
  assert.equal(enabled(), true)
  process.env.ANTENNA_FAST_LAB = 'no'
  assert.equal(alignmentAvailable(), false)
  process.env.ANTENNA_FAST = 'yes'
  assert.equal(alignmentAvailable(), true)
  const launch = t.mock.fn()
  for (const flag of ['off', '0', 'false', 'unexpected']) {
    process.env.ANTENNAS_ENABLED = flag
    assert.equal(enabled(), false)
    assert.equal(alignmentAvailable(), false)
    await superviseAntennas('/example', launch)()
  }
  process.env.ANTENNAS_ENABLED = 'true'
  process.env.ANTENNA_WORKER_MODE = 'external'
  await superviseAntennas('/example', launch)()
  assert.equal(launch.mock.callCount(), 0)
})

test('one worker, restart backoff and cancellation when the scheduler stops', async (t) => {
  defaults(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(console, 'warn', () => {})
  const children = []
  const signals = []
  const stop = superviseAntennas('/example', (path, args, options) => {
    assert.equal(path, '/example/antenna-worker.ts')
    assert.deepEqual(args, [])
    assert.equal(options.cwd, '/example')
    assert.ok(options.execArgv.includes('--conditions=react-server'))
    const child = new EventEmitter()
    child.kill = (signal) => {
      signals.push(signal)
      child.emit('close')
    }
    children.push(child)
    return child
  })
  assert.equal(children.length, 1)
  children[0].emit('error', Error('spawn'))
  children[0].emit('close')
  t.mock.timers.tick(1999)
  assert.equal(children.length, 1)
  t.mock.timers.tick(1)
  assert.equal(children.length, 2)
  children[1].emit('close')
  t.mock.timers.tick(3999)
  assert.equal(children.length, 2)
  t.mock.timers.tick(1)
  await stop()
  t.mock.timers.tick(60000)
  assert.equal(children.length, 3)
  assert.deepEqual(signals, ['SIGTERM'])
})
