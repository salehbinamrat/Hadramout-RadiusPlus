import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const env = { PATH: process.env.PATH, HOME: '/nonexistent', LANG: 'C.UTF-8',
  INSTALL_LOG: '/dev/null', INSTALL_LOG_INITIALIZED: 'true' };
function run(command, args) {
  return spawnSync(command, args, { cwd, encoding: 'utf8', env, timeout: 30000 });
}
test('RP-01 required failures reach the Debian caller, including the signed checkout path', () => {
  const result = run('bash', ['scripts/rp01-security.test.sh']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /cases=39 failures=0/);
});
test('RP-01 the installer never opens ports, enables UFW or schedules cleanup', () => {
  for (const file of ['common', 'install-freeradius', 'install-nginx', 'install-security',
    'debian/install-security', 'vps-installer', 'vps-installer-debian']) {
    const text = readFileSync(cwd + 'frontend/vps-install/' + file + '.sh', 'utf8');
    assert.doesNotMatch(text, /\bufw\s+(?:--force\s+)?(?:allow|enable|delete|reset|default|deny)\b/);
    // Preserve the pre-existing, independent VPN watchdog in Step 5.
    const jobs = text.match(/^.*crontab\s+-\s*$/gm) ?? [];
    assert.deepEqual(jobs, file === 'install-freeradius'
      ? ['        ( crontab -l 2>/dev/null; echo "$CRON_LINE" ) | crontab -'] : []);
    assert.doesNotMatch(text, /(?:^|\s)\d+\s+\d+.*salfanet-cleanup/m);
  }
});
function helper(body) {
  return run('bash', ['-euo', 'pipefail', '-c',
    'source frontend/vps-install/install-security.sh\n' + body]);
}
test('RP-01 NBI can be absent or local only, every listener and inspection failure matters', () => {
  const result = helper(`
    ss(){ :; }; secure_genieacs_nbi
    ss(){ echo 'LISTEN 0 42 [::1]:7557 [::]:*'; }; secure_genieacs_nbi
    ss(){ echo 'LISTEN 0 42 127.0.0.1:7557 *:*'; echo 'LISTEN 0 42 [::]:7557 *:*'; }
    if secure_genieacs_nbi; then exit 2; fi
    ss(){ return 1; }; if secure_genieacs_nbi; then exit 3; fi
  `);
  assert.equal(result.status, 0, result.stderr);
});
test('RP-01 external firewall skip requires actual LXC and explicit delegation, never a failed lookup', () => {
  const result = helper(`
    python3(){ return 1; }
    ufw(){ echo 'Status: inactive'; }
    systemd-detect-virt(){ echo lxc; }
    DEPLOY_ENV=lxc IS_CONTAINER=true SKIP_UFW=true
    if configure_ufw; then exit 2; fi
    RADIUSPLUS_LXC_FIREWALL=external
    configure_ufw
    ufw(){ echo 'Status: inactive'; return 1; }; if configure_ufw; then exit 3; fi
    ufw(){ echo 'Status: active'; }; if configure_ufw; then exit 4; fi
    ufw(){ echo 'Status: inactive'; }; DEPLOY_ENV=bare
    if configure_ufw; then exit 5; fi
  `);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /لم تُفحص/);
});
test('RP-01 local health includes services and backend database state', () => {
  const result = helper(`
    systemctl(){ :; }
    curl(){ echo '{"commit":"${'a'.repeat(40)}","dbReady":true,"status":"ok"}'; }
    verify_application_health mariadb
    systemctl(){ [[ "$3" != freeradius ]]; }
    if verify_application_health mariadb; then exit 2; fi
    systemctl(){ :; }
    curl(){ echo '{"commit":"${'a'.repeat(40)}","dbReady":false,"status":"ok"}'; }
    if verify_application_health mariadb; then exit 3; fi
    curl(){ return 22; }
    if verify_application_health mariadb; then exit 4; fi
  `);
  assert.equal(result.status, 0, result.stderr);
});

test('RP-01 health rejects mixed, malformed and stale builds even inside a conditional', () => {
  const result = helper(`
    systemctl(){ :; }
    front=${'a'.repeat(40)}
    back=${'b'.repeat(40)}
    curl(){
      local sha=$front
      if [[ "$*" == *3001/* ]]; then sha=$back; fi
      printf '{"commit":"%s","dbReady":true,"status":"ok"}' "$sha"
    }
    if verify_application_health mariadb; then exit 5; fi
    front=unknown
    if verify_application_health mariadb; then exit 6; fi
    back=unknown
    verify_application_health mariadb
    NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT=${'b'.repeat(40)}
    if verify_application_health mariadb; then exit 7; fi
    front=${'a'.repeat(40)} back=$front
    if verify_application_health mariadb; then exit 8; fi
    front=$NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT back=$front
    verify_application_health mariadb
    unset NEXT_PUBLIC_HADRAMOUT_BUILD_COMMIT
    front=abc back=abc
    if verify_application_health mariadb; then exit 9; fi
  `);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /تعذّرت مطابقة بصمة البناء/);
});

test('RP-01 environment selection does not report a verified firewall or an automatic exception', () => {
  for (const file of ['common', 'vps-installer']) {
    const script = readFileSync(cwd + 'frontend/vps-install/' + file + '.sh', 'utf8');
    assert.doesNotMatch(script, /تم تجاوز UFW|UFW نشط|UFW firewall dilewati|تم تجاوزها في LXC/);
  }
});

test('RP-01 scoped NAS rules and active SSH must match exactly, including the IPv6 chain', () => {
  const result = run('python3', ['-I', '-B', '-c', `
import os, runpy
from unittest.mock import patch
policy = runpy.run_path('frontend/vps-install/security-policy.py')
os.environ.update(RADIUSPLUS_INTERFACE='lan0', RADIUSPLUS_ADMIN_IPV4='192.0.2.55',
                  RADIUSPLUS_NAS_IPV4='192.0.2.7')
def rule(source, proto, port):
    return f'-A ufw-user-input -s {source}/32 -i lan0 -p {proto} -m {proto} --dport {port} -j ACCEPT'
entries = [rule('192.0.2.55','tcp',p) for p in [2244,80,443,8443]]
entries.extend(rule('192.0.2.7','udp',p) for p in [1812,1813])
values = {
    'ip': '2: lan0 inet 192.0.2.1/24 scope global lan0',
    'sshd': 'port 2244', 'ss': 'LISTEN 0 128 0.0.0.0:2244 0.0.0.0:* users:(("sshd",pid=2))',
    'ufw': 'Status: active\\nDefault: deny (incoming), allow (outgoing)',
    'ufw-user-input': '\\n'.join(entries), 'ufw6-user-input': '-N ufw6-user-input',
}
def read(*args):
    cmd = args[0]
    if cmd in values: return values[cmd]
    prefix='ufw6' if cmd=='ip6tables' else 'ufw'
    chain=args[-1]
    if chain=='INPUT': return f'-P INPUT DROP\\n-A INPUT -j {prefix}-before-input'
    if chain.endswith('-before-input'):return f'-A {chain} -j {prefix}-user-input'
    return values[chain]
check = policy['check_firewall']
check.__globals__['read'] = read
with patch('os.path.exists', return_value=True):
    check(policy['ssh_ports']())
    for key, bad in [
         ('ufw','Status: inactive'), ('sshd','port 22'), ('ip',''),
         ('ss',values['ss'].replace('0.0.0.0:2244','127.0.0.1:2244')),
         ('ufw-user-input','\\n'.join(entries[:-1])),
         ('ufw-user-input',values['ufw-user-input']+'\\n'+rule('192.0.2.8','udp',1812)),
         ('ufw-user-input',values['ufw-user-input'].replace('lan0','other')),
         ('ufw6-user-input','-A ufw6-user-input -p udp --dport 1812 -j ACCEPT')]:
        with patch.dict(values,{key:bad}):
            try:check(policy['ssh_ports']())
            except ValueError:continue
            raise AssertionError(key)
`]);
  assert.equal(result.status, 0, result.stderr);
});
