#!/bin/bash
# No privileges, packages, firewall, cron, real service or network access.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
lab=$(mktemp -d)
trap 'rm -rf -- "$lab"' EXIT
dir="$lab/frontend/vps-install"
mkdir -p "$dir/debian" "$lab/backend/prisma" "$lab/deploy"
cp "$root"/frontend/vps-install/{vps-installer-debian,vps-installer,common,install-security}.sh "$dir/"
cp "$root/frontend/vps-install/debian/install-security.sh" "$dir/debian/"
cp "$root/VERSION" "$lab/"
for path in pnpm-lock.yaml deploy/check-migration-history.mjs backend/prisma/schema.prisma; do echo fixture > "$lab/$path"; done
export INSTALL_LOG="$lab/output" INSTALL_LOG_INITIALIZED=true APP_DIR="$lab/app" DEPLOY_ENV=vm
export TRACE="$lab/trace" APP_USER=fixture
unset RADIUSPLUS_PANEL_SHA RADIUSPLUS_WITH_UPDATES
: > "$dir/install-tunnel-helper.sh"
echo 'install_redis(){ return 0; }' > "$dir/install-redis.sh"
# Use the actual main -> run_installation -> Debian wrapper under set -e and pipefail.
cat >> "$dir/common.sh" <<'STUB'
check_root(){ :; }
check_directory(){ :; }
check_fresh_radius(){ :; }
select_environment(){ :; }
initialize_installer(){ if [[ ${RADIUSPLUS_PANEL_SHA:-} = fixture ]]; then APP_DIR=/var/www/salfanet-radius; fi; }
confirm_installation(){ :; }
prepare_initial_admin(){ :; }
create_installation_info(){ :; }
show_final_summary(){ echo FINAL; }
ensure_ufw_enabled(){ echo OLD_FIREWALL; }
node(){ :; }
sleep(){ :; }
STUB
echo 'source "$BASE_DIR/common.sh"' >> "$dir/vps-installer.sh"
cat > "$dir/install-radiusplus-debian.sh" <<'STUB'
radiusplus_source_check(){ echo fixture; }
radiusplus_checkout(){ :; }
radiusplus_check_runtime(){ probe runtime; }
STUB
cat >> "$dir/vps-installer-debian.sh.tmp" <<'STUB'
detect_os(){ :; }
run_step(){ :; }
STUB
# Substitute step implementations only, leaving the caller and its error handling intact.
sed -i -e '/^main "\$@"/d' "$dir/vps-installer-debian.sh"
cat "$dir/vps-installer-debian.sh.tmp" >> "$dir/vps-installer-debian.sh"
echo 'main "$@"' >> "$dir/vps-installer-debian.sh"
cat >> "$dir/install-security.sh" <<'STUB'
probe(){
    echo "$1" >> "$TRACE"
    case ",$FAIL," in *,"$1",*) return 9;; esac
    if [[ $FAIL == all && $1 != packages ]]; then return 9; fi
    return 0
}
install_fail2ban(){ probe jail; }
configure_ufw(){ probe firewall; }
secure_genieacs_nbi(){ probe nbi; }
setup_cleanup_cron(){ probe cleanup; }
verify_application_health(){ probe health; }
verify_application_services(){ probe services; }
STUB
echo 'prepare_debian_fail2ban(){ probe packages; }' >> "$dir/debian/install-security.sh"
# No root commands even when an implementation accidentally invokes a real helper.
unexpected(){ echo UNEXPECTED >&2; exit 89; }
apt-get(){ unexpected; }
ufw(){ unexpected; }
systemctl(){ unexpected; }
crontab(){ unexpected; }
fail2ban-client(){ unexpected; }
export -f unexpected apt-get ufw systemctl crontab fail2ban-client
errors=0 count=0
check(){
    local mode=$1 expected=$2 rc=0 out
    export FAIL=$3
    : > "$TRACE"
    case "$mode" in
        if) out=$(bash -eo pipefail -c 'source "$1"; if install_security; then exit 0; else exit $?; fi' _ "$dir/install-security.sh" 2>&1) || rc=$? ;;
        or) out=$(bash -eo pipefail -c 'source "$1"; install_security_debian || exit $?' _ "$dir/debian/install-security.sh" 2>&1) || rc=$? ;;
        panel) out=$(RADIUSPLUS_PANEL_SHA=fixture bash "$dir/vps-installer-debian.sh" 2>&1) || rc=$? ;;
        main) out=$(bash "$dir/vps-installer-debian.sh" 2>&1) || rc=$? ;;
    esac
    ((++count))
    if [[ $out == *UNEXPECTED* || $out == *OLD_FIREWALL* ]] ||
       { [[ $expected = block ]] && [[ $rc != 1 || $out == *FINAL* || $out == *'اكتمل إعداد الحماية'* || $out != *'RP-01'* ]]; } ||
       { [[ $expected != block ]] && [[ $rc != 0 || $out != *'RP-01'* ]]; } ||
       { [[ ( $mode = main || $mode = panel ) && $expected != block ]] && [[ $out != *FINAL* ]] ; } ||
       { [[ $expected = warn ]] && [[ $out != *'التنظيف'* ]]; }; then
        echo "FAIL $mode $FAIL expected=$expected rc=$rc steps=$(paste -sd, "$TRACE")"
        ((++errors))
    fi
}
for invocation in if or main; do
    for broken in jail firewall nbi all jail,firewall firewall,nbi; do check "$invocation" block "$broken"; done
    check "$invocation" warn cleanup
    check "$invocation" pass none
    check "$invocation" pass none
done
check or block packages
check main block packages
check main block health
check main pass none
for broken in packages jail firewall nbi services runtime; do check panel block "$broken"; done
check panel warn cleanup
check panel pass none
echo "RP-01 cases=$count failures=$errors"
(( errors == 0 ))
