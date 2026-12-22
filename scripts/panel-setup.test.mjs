import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {generateKeyPairSync, randomBytes} from 'node:crypto'
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

const project=fileURLToPath(new URL('..',import.meta.url))
test('panel bootstrap rejects malformed input before contacting the service',()=>{
  const script=join(project,'scripts/panel-setup.sh')
  execFileSync('bash',['-n',script])
  for(const args of [[],['inspect','now'],['enroll','/tmp/transfer','f'.repeat(64)],
    ['permit','a'.repeat(7)],['permit','1'.repeat(40),'--publish'],['enroll','/root/permit','bad']]){
    assert.equal(spawnSync('bash',[script,...args],{timeout:3000}).status,2)
  }
})
test('isolated publisher reuses a protected key and issues only a public permit for the installed ancestor',
  {skip:process.getuid?.()===0||existsSync('/var/www/salfanet-radius')}, t=>{
    const home=mkdtempSync(join(tmpdir(),'panel-publisher-'))
    t.after(()=>rmSync(home,{recursive:true,force:true}))
    const cwd=join(home,'review'),keys=join(home,'radiusplus-keys')
    mkdirSync(cwd)
    const env={PATH:process.env.PATH,HOME:home,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',LANG:'C.UTF-8'}
    const git=(...args)=>execFileSync('git',args,{cwd,env,encoding:'utf8'}).trim()
    git('init','-qb','main')
    git('remote','add','origin','https://github.com/salehbinamrat/Hadramout-RadiusPlus.git')
    const commit=()=>{
      git('add','.')
      git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture')
      git('update-ref','refs/remotes/origin/main','HEAD')
      return git('rev-parse','HEAD')
    }
    writeFileSync(join(cwd,'VERSION'),'1.0.0')
    const base=commit()
    for(const file of ['scripts/panel-setup.sh','scripts/first-panel-update.sh','scripts/radiusplus-publisher.sh',
      'frontend/vps-install/install-radiusplus-debian.sh','frontend/vps-install/radiusplus-supervisor.sh',
      'frontend/vps-install/radiusplus-authorization.sh']){
      mkdirSync(dirname(join(cwd,file)),{recursive:true})
      copyFileSync(join(project,file),join(cwd,file))
    }
    const head=commit()
    function run(args,input) {
      return spawnSync('bash',['scripts/panel-setup.sh','permit',...args],
        {cwd,env,detached:true,encoding:'utf8',timeout:15000,input})
    }
    assert.notEqual(run([base]).status,0)
    assert.equal(existsSync(keys),false)
    const passphrase=randomBytes(32).toString('hex')
    const {privateKey,publicKey}=generateKeyPairSync('ed25519')
    mkdirSync(keys,{mode:0o700})
    writeFileSync(join(keys,'publisher.pem'),publicKey.export({type:'spki',format:'pem'}))
    writeFileSync(join(keys,'publisher-private.pem'),privateKey.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase}),{mode:0o600})
    assert.notEqual(run([base,'--first-key']).status,0)
    const result=run([base],passphrase+'\n')
    assert.equal(result.status,0,result.stderr)
    assert.ok(result.stdout.includes(base))
    const transfer=/^TRANSFER_DIR=(.*)$/m.exec(result.stdout)[1]
    assert.deepEqual(readdirSync(transfer).sort(),['expires','install.sig','publisher.pem'])
    assert.deepEqual(readFileSync(join(transfer,'publisher.pem')),readFileSync(join(keys,'publisher.pem')))
    assert.equal(git('rev-parse','HEAD'),head)
    assert.equal(git('tag','-l'),'')
    assert.equal(git('status','--porcelain'),'')
})
