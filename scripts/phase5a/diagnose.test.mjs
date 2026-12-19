import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const script = fileURLToPath(new URL('diagnose.sh', import.meta.url));
const sha = '1'.repeat(40);
const healthy = JSON.stringify({name:'Hadramout Radius API', status:'ok', dbReady:true, commit:sha}) + '\n200';
const desktop = JSON.stringify({commit:sha}) + '\n200';
const base = {
  MEDIA: '', BOOT: 'quiet password=NEVER_PRINT', ROOTFS: 'ext4', DEVICE:'/dev/sda2', TRANSPORT:'sata',
  IP4: '2: enp0s3    inet 192.168.14.7/24 brd 192.168.14.255 scope global dynamic enp0s3',
  LINKS: '2: enp0s3: <NO-CARRIER,BROADCAST,MULTICAST,UP> mtu 1500 state DOWN link/ether NEVER_PRINT',
  IP6: '2: enp0s3    inet6 fe80::dad/64 scope link',
  SERVICE: 'LoadState=loaded\nActiveState=active',
  BACK: healthy, FRONT: desktop, PROXY: healthy, LOGIN: '\n200',
  NODE_BIN: process.execPath,
};

// Replace only the OS I/O boundary. The health JSON parser, state checks,
// address filters and Arabic messages execute exactly as shipped.
const fixture = String.raw`
  source "$1"
  node() { :; }
  curl() { :; }
  rp_run() {
    local cmd=$1
    shift
    case "$cmd" in
      cat) [[ $1 = /proc/cmdline ]] && printf '%s' "$BOOT" ;;
      findmnt)
        case "$*" in
          '-nro FSTYPE --target /') printf '%s' "$ROOTFS" ;;
          '-nro SOURCE --target /') printf '%s' "$DEVICE" ;;
          '-n --mountpoint /run/live/medium') [[ "$MEDIA" = yes ]] ;;
          *) echo unexpected >&2; return 1 ;;
        esac ;;
      lsblk) printf '%s' "$TRANSPORT" ;;
      ip)
        case "$*" in
          '-o link show') echo "$LINKS" ;;
          '-o -4 address show up') [[ $IP4 != ERROR ]] && echo "$IP4" ;;
          '-o -6 address show up') [[ $IP6 != ERROR ]] && echo "$IP6" ;;
          *) echo unexpected >&2; return 1 ;;
        esac ;;
      stat) printf '0' ;;
      systemctl)
        [[ "$*" == '--system --no-pager show -p LoadState -p ActiveState '* ]] || echo unexpected >&2
        for last; do :; done
        case "$last" in
          mariadb.service|nginx.service|freeradius.service|pm2-root.service) ;;
          *) echo unexpected >&2; return 1 ;;
        esac
        [[ $SERVICE != ERROR ]] && printf '%s' "$SERVICE" ;;
      curl)
        [[ $1 = --disable && "$*" = *'--noproxy * --proto =http --max-redirs 0 --connect-timeout 2 --max-time 3 '* ]] || echo unexpected >&2
        for last; do :; done
        case "$last" in
          http://127.0.0.1:3001/api/health) printf '%s' "$BACK" ;;
          http://127.0.0.1:3000/api/hadramout-health) printf '%s' "$FRONT" ;;
          http://127.0.0.1:80/api/health) printf '%s' "$PROXY" ;;
          http://127.0.0.1:80/admin/login) printf '%s' "$LOGIN" ;;
          *) echo unexpected >&2; return 1 ;;
        esac ;;
      head) head "$@" ;;
      node) "$NODE_BIN" "$@" ;;
      *) echo unexpected >&2; return 1 ;;
    esac
  }
  case "$2" in
    report) rp_layout() { :; }; main ;;
    layout) rp_layout "$APP" ;;
    network) rp_network ;;
    boot) rp_boot ;;
    missing) unset -f node curl; PATH=/nonexistent; rp_health ;;
    services) rp_services /var/www/salfanet-radius ;;
    health) rp_health ;;
  esac
`;

function simulate(part, overrides={}) {
  const { status, stdout, stderr } = spawnSync('/bin/bash',['-c',fixture,'fixture',script,part], {
    encoding:'utf8',timeout:10000,env:{...base, ...overrides},
  });
  assert.equal(stderr, '');
  assert.equal(status, 0);
  assert.doesNotMatch(stdout,/NEVER_PRINT|https?:\/\/|[0-9a-f]{40}/);
  return stdout;
}

test('live media, disk filesystem, USB root and ambiguous overlays remain distinct',()=>{
  for (const BOOT of ['quiet boot=live components', 'boot=casper','rd.live.image=1']) {
    assert.match(simulate('boot',{BOOT}), /بيئة حية/);
  }
  assert.match(simulate('boot',{ROOTFS:'overlay',MEDIA:'yes'}), /بيئة حية/);
  assert.match(simulate('boot',{ROOTFS:'overlay'}), /غير محسوم/);
  assert.match(simulate('boot'), /مثبتًا على قرص/);
  assert.match(simulate('boot',{ROOTFS:'btrfs', DEVICE:'/dev/sdc3[/@]', TRANSPORT:'\nusb\n'}), /قرص USB/);
});

test('only eligible LAN addresses are displayed, not loopback, containers, tentative or public addresses',()=>{
  const text=simulate('network',{
    IP4:[
      base.IP4,
      '1: lo inet 127.0.0.1/8 scope host lo',
      '3: wlan0 inet 10.1.2.3/16 scope global wlan0',
      '4: trunk.42@enp4s0 inet 172.31.0.2/16 scope global',
      '5: docker0 inet 172.17.0.1/16 scope global docker0',
      '6: enp2s0 inet 203.0.113.8/24 scope global enp2s0',
      '7: enp3s0 inet 169.254.12.2/16 scope link enp3s0',
    ].join('\n'),
    IP6:'3: wlan0 inet6 fd10:1::5/64 scope global\n4: eth3 inet6 fc00::7/64 scope global tentative',
  });
  for (const address of ['192.168.14.7','10.1.2.3','172.31.0.2','fd10:1::5']) assert.ok(text.includes(address));
  for (const hidden of ['127.0.0.1','172.17.0.1','203.0.113.8','169.254','fc00::7']) assert.ok(!text.includes(hidden));
  assert.match(simulate('network',{IP4:'ERROR'}), /غير مكتملة/);
  assert.match(simulate('network',{IP4:'4: wg0 inet 10.0.1.2/24 scope global wg0'}), /عناوين أخرى/);
});

test('missing LAN address coexists with healthy local applications; systemd status is independent',()=>{
  const text=simulate('report',{IP4:''});
  assert.match(text,/لم يظهر عنوان IP/);
  assert.match(text,/لا توجد إشارة ارتباط/);
  const linked=simulate('network',{IP4:'',LINKS:'2: enp0s3: <UP,LOWER_UP> mtu 1500 state UP link/ether NEVER_PRINT'});
  assert.match(linked,/توجد إشارة ارتباط محلية/);
  assert.match(simulate('missing'), /الفحوص غير متاحة/);
  assert.match(text,/تطابقت بصمتا/);
  for (const label of ['MariaDB','Nginx','FreeRADIUS','PM2']) assert.ok(text.includes(label));
  assert.match(simulate('services',{SERVICE:'ActiveState=failed\nLoadState=loaded'}), /فشل التشغيل/);
  assert.match(simulate('services',{SERVICE:'LoadState=not-found\nActiveState=inactive'}), /لم تُوجد وحدة الخدمة/);
  assert.match(simulate('services',{SERVICE:'ERROR'}), /غير معروفة/);
});

test('distinguish database outages, invalid and redirected responses, missing and different builds',()=>{
  const bad=JSON.stringify({name:'Hadramout Radius API',dbReady:false,detail:'NEVER_PRINT'})+'\n503';
  assert.match(simulate('report',{BACK:bad}),/قاعدة البيانات غير جاهز/);
  const redirect=simulate('health',{LOGIN:'NEVER_PRINT\n301',PROXY:'NEVER_PRINT\n302'});
  assert.match(redirect,/لم يُتبع التحويل/);
  assert.doesNotMatch(redirect,/تطابقت بصمتا/);
  for (const FRONT of ['NEVER_PRINT\n200','{"commit":"NEVER_PRINT"}\n200',desktop.replace('200','503')]) {
    assert.match(simulate('health',{FRONT}),/لا تطابق/);
  }
  assert.match(simulate('health',{FRONT:desktop.replace(sha,'unknown')}),/دون بصمة/);
  assert.match(simulate('health',{FRONT:desktop.replace(sha,'a'.repeat(40))}),/مختلفة/);
});

test('missing, partial and complete local layouts are distinct, without executing application code',t=>{
  const root=mkdtempSync(join(tmpdir(),'phase5-diag-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const APP=join(root,'app');
  assert.match(simulate('layout',{APP}),/لم يظهر مجلد/);
  mkdirSync(APP);
  writeFileSync(join(APP,'.env'),'NEVER_PRINT');
  assert.match(simulate('layout',{APP}),/اكتمال ملفات التشغيل/);
  for (const part of ['backend','frontend']) {
    const dir=join(APP,part,'.next/standalone',part);
    mkdirSync(dir,{recursive:true});
    writeFileSync(join(dir,'server.js'),'throw Error("NEVER_PRINT")');
  }
  writeFileSync(join(APP,'ecosystem.config.js'),'throw Error("NEVER_PRINT")');
  const before=readdirSync(APP,{recursive:true});
  assert.match(simulate('layout',{APP}),/ملفات تشغيل/);
  assert.deepEqual(readdirSync(APP,{recursive:true}),before);
});

test('no command-line override accepts a destination or changes service state',()=>{
  const result=spawnSync('/bin/bash',[script,'NEVER_PRINT'],{encoding:'utf8'});
  assert.equal(result.status,2);
  assert.doesNotMatch(result.stderr,/NEVER_PRINT/);
  assert.equal(result.stdout,'');
});
