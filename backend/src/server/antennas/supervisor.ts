import { fork, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import { enabled } from './runtime.ts'

// Keep all network I/O in a separate process. The installed PM2 file already
// manages the scheduler on both upgrades and clean installations.
export function superviseAntennas(directory: string, launch = fork) {
  let stopping = false
  let child: ChildProcess | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let delay = 2000

  function start() {
    if (stopping || !enabled() || process.env.ANTENNA_WORKER_MODE === 'external') return
    const started = Date.now()
    function restart() {
      child = undefined
      if (stopping) return
      if (Date.now() - started > 60000) delay = 2000
      console.warn('[antennas] worker unavailable, retry scheduled')
      retry = setTimeout(start, delay)
      retry.unref()
      delay = Math.min(delay * 2, 60000)
    }
    try {
      child = launch(join(directory, 'antenna-worker.ts'), [], {
        cwd: directory,
        execArgv: ['--conditions=react-server', '--max-old-space-size=160', '--import', 'tsx'],
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      })
      child.on('error', () => console.warn('[antennas] worker process error'))
      child.once('close', restart)
    } catch {
      restart()
    }
  }
  start()
  return function stop() {
    stopping = true
    clearTimeout(retry)
    if (!child) return Promise.resolve()
    const active = child
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => active.kill('SIGKILL'), 4000)
      active.once('close', () => {
        clearTimeout(timer)
        resolve()
      })
      active.kill('SIGTERM')
    })
  }
}
