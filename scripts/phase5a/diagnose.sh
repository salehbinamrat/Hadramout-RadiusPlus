#!/bin/bash
# Debian 12/13. Inspect only the running system. No installation, mounts,
# service changes, outbound probes, .env reads or PM2 CLI (it starts a daemon).
set +x
set -uo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin LC_ALL=C

# No proxy environment, remote D-Bus, Node preloads, config or pager.
rp_run() { env -i PATH="$PATH" LC_ALL=C timeout 5 "$@" 2>/dev/null; }

rp_boot() {
  local args='' fs='' src='' transport=''
  args=$(rp_run cat /proc/cmdline) || args=''
  fs=$(rp_run findmnt -nro FSTYPE --target /) || fs=''
  src=$(rp_run findmnt -nro SOURCE --target /) || src=''
  if [[ " $args " == *' boot=live '* || " $args " == *' boot=casper '* ||
        " $args " == *' rd.live.image=1 '* || $fs == squashfs ]] ||
      { [[ $fs == overlay ]] && rp_run findmnt -n --mountpoint /run/live/medium >/dev/null; }; then
    echo 'الإقلاع الحالي من بيئة حية. لا يحدد ذلك ما إذا كان النظام مثبتًا على قرص آخر.'
    echo 'افحص قائمة الإقلاع واختر قرص النظام إن سبق تثبيته. لا تعد التثبيت بناء على هذه النتيجة وحدها.'
  elif [[ $src == /dev/* && $fs =~ ^(ext[234]|xfs|btrfs|f2fs)$ ]]; then
    transport=$(rp_run lsblk -snro TRAN -- "${src%%\[*}") || transport=''
    if [[ $'\n'$transport$'\n' == *$'\nusb\n'* ]]; then
      echo 'الجذر على قرص USB. يبدو النظام مثبتًا عليه، ولا يثبت ذلك وجود تثبيت على القرص الداخلي.'
    else
      echo 'يبدو النظام مثبتًا على قرص. لم يُحسم مكانه أو إمكان الإقلاع منه بعد نزع الفلاش.'
    fi
  else
    echo 'نوع الإقلاع غير محسوم. لم يكفِ وصف جذر النظام للتمييز بين تثبيت وبيئة حية.'
  fi
}

rp_layout() {
  local app=$1
  if [[ -L $app || ( -d ${app%/*} && ! -x ${app%/*} ) ]]; then
    echo 'مسار التطبيق غير قابل للتحقق من هذا الحساب أو يشير إلى رابط.'
  elif [[ ! -e $app ]]; then
    echo 'لم يظهر مجلد التطبيق في المسار المعتاد للنظام الجاري.'
  elif [[ ! -x $app ]]; then
    echo 'لا يمكن فحص مجلد التطبيق من هذا الحساب.'
  elif [[ -f $app/ecosystem.config.js && -f $app/backend/.next/standalone/backend/server.js &&
          -f $app/frontend/.next/standalone/frontend/server.js ]]; then
    echo 'ملفات تشغيل الواجهة والخادم وإعداد PM2 موجودة. تُفحص الخدمات بشكل مستقل.'
  else
    echo 'المجلد موجود، لكن لم أتحقق من اكتمال ملفات التشغيل في البنية المعتادة.'
  fi
}

rp_interface() {
  case "$1" in
    lo|docker*|veth*|br-*|virbr*|cni*|tun*|tap*|wg*|tailscale*|zt*|ppp*) return 1 ;;
  esac
  [[ $1 =~ ^[a-zA-Z0-9_.-]{1,15}$ ]]
}

# A carrier flag describes the local link, not reachability of a DHCP server.
rp_links() {
  local lines index iface flags rest state
  lines=$(rp_run ip -o link show) || return 0
  while read -r index iface flags rest; do
    iface=${iface%:}
    iface=${iface%%@*}
    rp_interface "$iface" || continue
    [[ $rest == *'link/ether '* ]] || continue
    case ",${flags:1:-1}," in
      *,NO-CARRIER,*) state='لا توجد إشارة ارتباط' ;;
      *,LOWER_UP,*) state='توجد إشارة ارتباط محلية' ;;
      *,UP,*) state='الواجهة مرفوعة وحالة الارتباط غير محسومة' ;;
      *) state='الواجهة غير مرفوعة' ;;
    esac
    printf '  %s    %s\n' "$iface" "$state"
  done <<<"$lines"
}

rp_network() {
  local family rows index iface kind cidr extra addr a b c d
  local unread=0 other=0 found=0 ipv4=0
  echo 'عناوين الشبكة المحلية المرشحة على الواجهات المرفوعة'
  for family in -4 -6; do
    if ! rows=$(rp_run ip -o "$family" address show up); then unread=1; continue; fi
    while read -r index iface kind cidr extra; do
      [[ $kind == inet || $kind == inet6 ]] || continue
      iface=${iface%%@*}
      addr=${cidr%/*}
      [[ $iface != lo && " $extra " == *' scope global '* ]] || continue
      [[ " $extra " != *' tentative '* && " $extra " != *' dadfailed '* ]] || continue
      # Do not present tunnels or container addresses as a LAN login address.
      rp_interface "$iface" || { other=1; continue; }
      if [[ $kind == inet && $addr =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
        IFS=. read -r a b c d <<<"$addr"
        if (( 10#$b <= 255 && 10#$c <= 255 && 10#$d <= 255 &&
              (10#$a == 10 || (10#$a == 172 && 10#$b >= 16 && 10#$b <= 31) ||
               (10#$a == 192 && 10#$b == 168)) )); then
          printf '  %s    IPv4    %s\n' "$iface" "$addr"
          found=1
          ipv4=1
          continue
        fi
      elif [[ $kind == inet6 && $addr =~ ^[fF][cCdD][0-9A-Fa-f]{2}:[0-9A-Fa-f:]+$ ]]; then
        printf '  %s    IPv6    %s\n' "$iface" "$addr"
        found=1
        continue
      fi
      other=1
    done <<<"$rows"
  done
  if (( ! ipv4 && ! unread )); then
    echo 'لم يظهر عنوان IPv4 خاص على واجهة شبكة مرفوعة.'
    rp_links
  fi
  if (( found )); then
    echo 'ظهور عنوان لا يثبت أن لوحة الإدارة متاحة لجهاز آخر. طابق الواجهة مع الشبكة المقصودة.'
    echo 'مسار تسجيل الدخول هو /admin/login على عنوان الخادم المعتمد في الشبكة.'
  elif (( other )); then
    echo 'توجد عناوين أخرى، ولم يظهر عنوان محلي خاص موثوق لشبكة LAN.'
  elif (( ! unread )); then
    echo 'لم يظهر عنوان IP بنطاق global على واجهة مرفوعة. افحص الكابل أو اتصال الشبكة وخدمة DHCP.'
  fi
  if (( unread )); then echo 'قراءة عناوين الشبكة غير مكتملة. لا يمكن الجزم بغياب عنوان IP.'; fi
}

# Use only local ownership and /etc/passwd, without network-backed name lookup.
rp_owner() {
  local uid name ignored account tail
  [[ ! -L $1 ]] || return 1
  uid=$(rp_run stat -c %u -- "$1") || return 1
  [[ $uid =~ ^[0-9]+$ && -r /etc/passwd ]] || return 1
  while IFS=: read -r name ignored account tail; do
    if [[ $account == "$uid" && $name =~ ^[a-z_][a-z0-9_-]*$ ]]; then
      printf '%s' "$name"
      return 0
    fi
  done </etc/passwd
  return 1
}

rp_unit() {
  local reply
  reply=$(rp_run systemctl --system --no-pager show -p LoadState -p ActiveState "$1") || return 1
  case $'\n'$reply$'\n' in
    *$'\nLoadState=not-found\n'*) echo 'لم تُوجد وحدة الخدمة' ;;
    *$'\nLoadState=masked\n'*) echo 'وحدة الخدمة محجوبة' ;;
    *$'\nLoadState=loaded\n'*)
      case $'\n'$reply$'\n' in
        *$'\nActiveState=active\n'*) echo 'نشطة' ;;
        *$'\nActiveState=inactive\n'*) echo 'متوقفة' ;;
        *$'\nActiveState=failed\n'*) echo 'فشل التشغيل' ;;
        *$'\nActiveState=activating\n'*) echo 'قيد التشغيل' ;;
        *$'\nActiveState=deactivating\n'*) echo 'قيد التوقف' ;;
        *) return 1 ;;
      esac ;;
    *) return 1 ;;
  esac
}

rp_services() {
  local label user unit state
  echo 'حالة وحدات systemd في هذه اللحظة'
  for label in MariaDB Nginx FreeRADIUS PM2; do
    unit=${label,,}.service
    if [[ $label == PM2 ]]; then
      if ! user=$(rp_owner "$1"); then
        echo '  PM2    غير معروف لأن حساب تشغيل التطبيق غير محدد'
        continue
      fi
      unit=pm2-$user.service
    fi
    state=$(rp_unit "$unit") || state='غير معروفة'
    printf '  %s    %s\n' "$label" "$state"
  done
  echo 'نشاط وحدة الخدمة وحده لا يؤكد عمل التطبيقات أو قبول طلبات راديوس.'
}

# No curlrc, no redirects, fixed numeric loopback only. Never echo a body,
# redirect target or build hash. Parse JSON with the application's local Node.
rp_http() {
  local endpoint=$1 result
  local -a args=(--disable --silent --noproxy '*' --proto '=http' --max-redirs 0
    --connect-timeout 2 --max-time 3 --write-out '\n%{http_code}')
  case "$endpoint" in
    80/admin/login) args+=(--output /dev/null) ;;
    3001/api/health|3000/api/hadramout-health|80/api/health) args+=(--max-filesize 16384) ;;
    *) return 1 ;;
  esac
  result=$(rp_run curl "${args[@]}" "http://127.0.0.1:$endpoint" |
    rp_run head -c 16391 | rp_run node -e '
      const input = require("node:fs").readFileSync(0, "utf8");
      const end = input.lastIndexOf("\n"), code = input.slice(end + 1);
      const path = process.argv[1];
      if (end < 0 || input.length > 16390) process.exit(1);
      if (/^3\d\d$/.test(code)) console.log("redirect");
      else if (code === "200" && path === "80/admin/login") console.log("page");
      else {
        try {
          const data = JSON.parse(input.slice(0,end));
          if (path !== "3000/api/hadramout-health") {
            if (data.name !== "Hadramout Radius API") throw Error();
            if (code === "503" && data.dbReady === false) {
              console.log("database"); process.exit(0);
            }
            if (data.status !== "ok" || data.dbReady !== true) throw Error();
          }
          if (code !== "200" || typeof data.commit !== "string") throw Error();
          if (data.commit === "unknown") console.log("unverified");
          else if (/^[a-f0-9]{40}$/.test(data.commit)) console.log(data.commit);
          else throw Error();
        } catch { console.log("invalid"); }
      }' "$endpoint") || result=unknown
  printf '%s' "$result"
}

rp_explain() {
  local state
  case "$2" in
    page) state='استجابت الصفحة برمز 200' ;;
    database) state='استجاب الخادم وأبلغ أن اتصال قاعدة البيانات غير جاهز' ;;
    redirect) state='أُعيد توجيه الطلب ولم يُتبع التحويل' ;;
    invalid) state='الاستجابة لا تطابق فحص الجاهزية' ;;
    unverified) state='استجاب الفحص دون بصمة إصدار معلومة' ;;
    *) if [[ $2 =~ ^[a-f0-9]{40}$ ]]; then state='نجح الفحص'; else state='تعذّر تأكيد الاستجابة محليًا'; fi ;;
  esac
  printf '  %s    %s\n' "$1" "$state"
}

rp_health() {
  local backend frontend proxy login
  echo 'الاستجابة المحلية على 127.0.0.1'
  if ! command -v curl >/dev/null || ! command -v node >/dev/null; then
    echo 'الفحوص غير متاحة. يلزم وجود curl وNode.js للتحقق من الردود محليًا.'
    return
  fi
  backend=$(rp_http 3001/api/health)
  frontend=$(rp_http 3000/api/hadramout-health)
  proxy=$(rp_http 80/api/health)
  login=$(rp_http 80/admin/login)
  rp_explain 'الخادم وقاعدة البيانات (3001)' "$backend"
  rp_explain 'الواجهة (3000)' "$frontend"
  rp_explain 'الوسيط المحلي (80) وحالة الخادم' "$proxy"
  rp_explain 'صفحة الدخول عبر الوسيط (80)' "$login"
  if [[ $backend =~ ^[a-f0-9]{40}$ && $frontend =~ ^[a-f0-9]{40}$ ]]; then
    if [[ $backend != "$frontend" || ( $proxy =~ ^[a-f0-9]{40}$ && $proxy != "$backend" ) ]]; then
      echo 'بصمات الإصدارات المحلية مختلفة. راجع النسخ العاملة قبل الاستخدام.'
    elif [[ $proxy == "$backend" && $login == page ]]; then
      echo 'تطابقت بصمتا الخادم والواجهة واستجابت صفحة الدخول والوسيط محليًا.'
    else
      echo 'الخادم والواجهة يستجيبان مباشرة. لم تثبت جاهزية الوصول عبر الوسيط المحلي.'
    fi
  else
    echo 'تعذّر إثبات جاهزية التطبيق محليًا. افحص حالة الخدمات بمعزل عن عنوان الشبكة.'
  fi
}

main() {
  if (( $# )); then
    echo 'للتشخيص المحلي شغّل bash scripts/phase5a/diagnose.sh بدون وسائط.' >&2
    return 2
  fi
  local app=/var/www/salfanet-radius
  if [[ ! -e $app && ! -L $app && -f /var/www/salfanet-frontend/pnpm-workspace.yaml ]]; then
    app=/var/www/salfanet-frontend
  fi
  echo 'حضرموت راديوس • تشخيص محلي للقراءة فقط'
  rp_boot
  printf '\nمسار التطبيق المعتاد    %s\n' "$app"
  rp_layout "$app"
  if [[ $app == /var/www/salfanet-frontend ]]; then
    echo 'ظهر المسار القديم فقط. تحقّق من موقع التثبيت المعتمد قبل الاعتماد على النتيجة.'
  fi
  printf '\n'
  rp_network
  printf '\n'
  rp_services "$app"
  printf '\n'
  rp_health
  echo 'لا يفحص هذا التقرير الإنترنت أو الوصول من الأجهزة الأخرى.'
}
if [[ ${BASH_SOURCE[0]} == "$0" ]]; then main "$@"; fi
