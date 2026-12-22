// Loopback only. Exercise the real panel, changelog route, public status parser,
// directory switch and recovery checks without running the privileged supervisor.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

// Compile the route with explicit boundary adapters. No session, DB, privileged
// command, release key, approval tag or external HTTP service exists in this lab.
async function loadRoute(root, build) {
  const backend = join(root, 'backend')
  const policy = join(backend, 'src/server/server-update-policy.ts')
  const bundle = await build({
    stdin: { contents: `
      export { GET, POST } from './src/app/api/admin/system/changelog/route.ts'
      export { lab } from 'test-boundary'
    `, resolveDir: backend },
    platform: 'node', format: 'esm', write: false, bundle: true,
    plugins: [{ name: 'panel-fixture', setup(b) {
      b.onResolve({ filter: /^@\/server\/server-update-policy$/ }, () => ({ path: policy }))
      b.onResolve({ filter: /^(test-boundary|next\/server|node:child_process|@\/server\/.*)$/ }, ({ path }) => {
        assert.ok(['test-boundary', 'next/server', 'node:child_process', '@/server/middleware/api-auth',
          '@/server/update-tools', '@/server/db/client', '@/server/app-version', '@/server/server-update',
          '@/server/panel-offer'].includes(path), path)
        return { path: 'fixture', namespace: 'test' }
      })
      b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: `
        export const lab = {}
        export const NextResponse = Response
        export const checkAuth = () => ({ authorized:true, userId:'test-admin', session:{user:{role:'SUPER_ADMIN'}} })
        export const prisma = { adminUser:{findUnique:()=>({role:'SUPER_ADMIN',isActive:lab.active})} }
        export const getAppVersion = () => '24.0.4'
        export const REQUEST_COMMAND = '/fixture-only/panel-request'
        export const execFileSync = (file,args) => lab.dispatch(file,args)
        export const panelOffer = (req,fresh) => lab.offer(req,fresh)
        export const readServerUpdateStatus = () => lab.status
        export const readUpdateHistory = () => []
        export const localUpdateChecks = () => { throw Error() }
        export const repairCategories = () => { throw Error() }
      ` }))
    }}],
  })
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
}

// The only executable operations use paths inside our own disposable directory.
// Neither the request body nor the browser supplies a path or a command.
function exerciseSwitch(root, dir, local, publish) {
  const lib = join(root, 'frontend/vps-install/safe-update')
  const app = join(dir, 'app'), stage = join(dir, 'stage'), previous = join(dir, 'previous')
  const journal = join(dir, 'swap.journal'), pending = join(dir, 'expansion.pending')
  const swap = action => execFileSync('bash', [join(lib, 'swap-dirs.sh'), action, app, stage, previous])
  const identity = () => readFileSync(join(app, 'identity'), 'utf8')
  mkdirSync(app)
  mkdirSync(stage)
  writeFileSync(join(app, 'identity'), local)
  writeFileSync(join(stage, 'identity'), 'candidate')
  writeFileSync(journal, 'fixture')
  swap('apply')
  assert.equal(identity(), 'candidate')
  // Interrupt after the directory change, before a durable completion.
  swap('restore')
  swap('restore')
  assert.equal(identity(), local)
  const finish = fault => {
    const result = spawnSync('bash', ['-eu', '-c', `
      source "$1/verify-recovery.sh"
      APP=$2 PRIVATE=$3 LOCAL=$4 fault=$5
      as_app() {
        [[ "$*" == "git -C $APP rev-parse HEAD" ]] || return 1
        if [[ $fault == identity ]]; then echo wrong; else cat "$APP/identity"; fi
      }
      health() { [[ $1 == "$LOCAL" && $fault != health ]]; }
      pm() { [[ $1 == save && $fault != pm ]]; }
      status() { printf '%s %s %s' "$1" "$2" "$3"; }
      finish_recovery
    `, 'fixture', lib, app, dir, local, fault], { encoding: 'utf8' })
    const ok = fault === 'none'
    assert.equal(result.status, ok ? 0 : 1, result.stderr)
    assert.equal(result.stdout, ok ? 'error rollback recovered' : 'error rollback rollback')
    assert.equal(existsSync(journal), !ok)
    publish(result.stdout.split(' ')[2])
  }
  for (const fault of ['identity', 'health', 'pm']) finish(fault)
  writeFileSync(pending, 'interrupted migration')
  finish('migration')
  return () => {
    // Simulate an independent resolution of the migration in the fixture only.
    rmSync(pending)
    finish('none')
  }
}

export async function exercisePanelRecovery({ root, browser, build, url, connect }) {
  const { lab, GET, POST } = await loadRoute(root, build)
  const fromServer = file => import(pathToFileURL(join(root, 'backend/src/server', file)).href)
  const { publicUpdateStatus } = await fromServer('server-update-policy.ts')
  const { panelPrerequisites } = await fromServer('panel-prerequisites.ts')
  const local = '1'.repeat(40), target = '2'.repeat(40), digest = '3'.repeat(64)
  const dir = mkdtempSync(join(tmpdir(), 'panel-recovery-'))
  const page = await browser.newPage({ viewport: { width: 360, height: 780 } })
  const errors = [], calls = [], requests = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(10000)
  const button = name => page.getByRole('button', { name, exact:true })
  const visible = text => page.getByText(text, { exact:false }).first().waitFor({state:'visible'})
  let fault = '', restored = null
  lab.active = true
  lab.status = { phase:'idle' }
  lab.offer = (req, fresh) => {
    const enough = !(fresh && fault === 'space')
    if (fresh && fault === 'revoke') lab.active = false
    const host = {source:true, build:true, supervisor:true, recovery:true, publisher:true}
    const storage = {appMiB:enough?9000:100, backupMiB:9000, requiredMiB:6000, retained:1, enough}
    return {
      ...panelPrerequisites(host, storage, true, true, req.headers.get('sec-fetch-site') === 'same-origin'),
      restored, hasUpdate:true, tagPresent:true, localCommit:local, mainCommit:target, remoteCommit:target, commits:[],
      approval: { commit:target, archiveSha256:fresh && fault==='stale' ? '4'.repeat(64) : digest,
        schemaPolicy:'unchanged', notes:restored ? 'RESTORE-CODE '+restored+'\nfixture' : '', fromVersion:'24.0.4', version:'24.0.9', expiresAt:new Date(Date.now()+60000).toISOString() },
    }
  }
  lab.dispatch = (command, args) => {
    calls.push({command,args})
    const [targetCommit,,operationId] = args.slice(-4)
    lab.status = publicUpdateStatus({ phase:'running', step:'switch', targetCommit, operationId })
  }
  connect(async (req, res) => {
    const nextUrl = new URL(req.url, url)
    let data = ''
    for await (const chunk of req) data += chunk
    const request = { nextUrl, headers:new Headers(req.headers), json:async()=>JSON.parse(data) }
    const result = await (req.method === 'GET' ? GET : POST)(request)
    if (req.method === 'POST') requests.push(JSON.parse(data))
    res.writeHead(result.status, Object.fromEntries(result.headers))
    res.end(await result.text())
  })
  try {
    const confirm = async expected => {
      await button('تحديث الآن').click()
      const response = page.waitForResponse(r => r.request().method()==='POST' && r.url()===url+'/api/admin/system/changelog')
      await button('نعم، حدّث الآن').click()
      assert.equal((await response).status(), expected)
    }
    // Changes after the offer must stop the real POST before the command boundary.
    for (const [reason,code] of [['space',503],['stale',409],['revoke',403]]) {
      fault = reason
      lab.active = true
      await page.goto(url)
      await confirm(code)
      await visible('لم يؤكد الخادم قبول الطلب')
      assert.equal(calls.length,0)
    }
    lab.active = true
    fault = ''
    await page.reload()
    await confirm(202)
    await visible('التحديث جارٍ على الخادم')
    assert.equal(calls.length,1)
    const { operationId } = requests.at(-1)
    const args = calls[0].args
    assert.deepEqual(args.slice(-4,-1), [target,digest,operationId])
    assert.match(args.at(-1), /^[a-f0-9]{64}$/)
    const finish = exerciseSwitch(root, dir, local, errorCode => {
      lab.status = publicUpdateStatus({phase:'error',step:'rollback',errorCode,localCommit:local,targetCommit:target,operationId})
    })
    await page.reload()
    await visible('يلزم تدخل مسؤول الخادم')
    // A terminal result invalidates the offer. A new offer must still be locked.
    await button('التحقق من التحديثات').click()
    await visible('يلزم إكمال الاستعادة')
    assert.equal(await button('تحديث الآن').isDisabled(), true)
    const retry = await page.evaluate(async body => (await fetch('/api/admin/system/changelog', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
    })).status, requests.at(-1))
    assert.equal(retry,409)
    assert.equal(calls.length,1)
    finish()
    await page.reload()
    await visible('فشل التحديث وأعيد الإصدار السابق واجتاز فحص الصحة')
    await visible('لم يكتمل التحديث')
    assert.equal(await page.getByText('اكتمل التحديث وفحص الصحة',{exact:true}).count(),0)
    assert.equal(requests.length,5)
    assert.equal(calls.length,1)
    // A deliberate code restore is a separate operation. The offer represents
    // an already verified lab response. No private key or release is produced.
    restored = '5'.repeat(40)
    await page.reload()
    await button('التراجع إلى الشيفرة المعتمدة').click()
    await button('إلغاء').click()
    assert.equal(requests.length,5)
    const source = restored
    await button('التراجع إلى الشيفرة المعتمدة').click()
    restored = '6'.repeat(40)
    const changed = page.waitForResponse(r => r.request().method() === 'POST')
    await button('تأكيد التراجع الموقّع').click()
    assert.equal((await changed).status(),409)
    await visible('لم يؤكد الخادم قبول الطلب')
    assert.equal(requests.at(-1).restoreSource,source)
    assert.equal(calls.length,1)
    restored = source
    await page.reload()
    await button('التراجع إلى الشيفرة المعتمدة').click()
    const accepted = page.waitForResponse(r => r.request().method() === 'POST')
    await button('تأكيد التراجع الموقّع').click()
    assert.equal((await accepted).status(),202)
    await visible('التحديث جارٍ على الخادم')
    assert.equal(requests.length,7)
    assert.equal(calls.length,2)
    const last = requests.at(-1)
    assert.equal(last.action,'restore-code')
    assert.equal(last.baseCommit,local)
    assert.equal(last.restoreSource,source)
    assert.notEqual(last.operationId,operationId)
    assert.deepEqual(calls[1].args.slice(-4,-1),[target,digest,last.operationId])
    assert.deepEqual(errors,[])
    console.log('PASS RP-04: panel to route, low space, stale digest, revoked account, one dispatch, repeated restore, four blocked recoveries, retry blocked, verified rollback, code restore source rechecked.')
  } finally {
    await page.close()
    connect(null)
    rmSync(dir,{recursive:true,force:true})
  }
}
