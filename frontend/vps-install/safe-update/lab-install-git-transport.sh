#!/usr/bin/env bash
# ONLY inside the disposable Debian VM; no production installer imports this.
set -Eeuo pipefail
umask 022
tool=/opt/hadramout-reboot-fixture
fixture=/opt/hadramout-radius2-lab-transport
[ "$(id -u)" = 0 ] && [ "$(hostname)" = hadramout-reboot-lab ] &&
[ -f "$tool/isolated-guest" ] && [ -f /etc/debian_version ] &&
[ "$(ps -p 1 -o comm=)" = systemd ] || exit 2
[ ! -e "$fixture" ] && [ ! -e /usr/bin/git.hadramout-real ] || exit 2
# Host already validated exact commits and bundle. Recheck transferred bytes.
bundle=/home/laboperator/source.bundle
manifest=$tool/chain.json
digest=$(node -e 'const v=require(process.argv[1]);if(v.format!=="radius2-upgrade-chain-v1"||v.productionApproved!==false||v.gitTransport!=="local-bundle-fixture"||!/^[a-f0-9]{64}$/.test(v.bundleSha256))process.exit(1);process.stdout.write(v.bundleSha256)' "$manifest")
[ "$(sha256sum "$bundle" | cut -d' ' -f1)" = "$digest" ]
install -d -m 755 "$fixture"
git init --bare --quiet "$fixture/mirror.git"
git -C "$fixture/mirror.git" fetch --no-tags "$bundle" HEAD:refs/heads/main
git -C "$fixture/mirror.git" symbolic-ref HEAD refs/heads/main
git -C "$fixture/mirror.git" fsck --full --strict
git -C "$fixture/mirror.git" config http.receivepack false
for role in baseline workerTarget panelTarget; do
  read -r sha tree archive < <(node -e 'const v=require(process.argv[1])[process.argv[2]];if(!/^[a-f0-9]{40}$/.test(v.commit)||!/^[a-f0-9]{40}$/.test(v.tree)||!/^[a-f0-9]{64}$/.test(v.archiveSha256))process.exit(1);console.log(v.commit,v.tree,v.archiveSha256)' "$manifest" "$role")
  [ "$(git -C "$fixture/mirror.git" rev-parse "$sha^{tree}")" = "$tree" ]
  [ "$(git -C "$fixture/mirror.git" archive --format=tar "$sha" | sha256sum | cut -d' ' -f1)" = "$archive" ]
done
[ "$(git -C "$fixture/mirror.git" rev-parse refs/heads/main)" = "$sha" ]
install -m 644 "$tool/lab-git-transport.sh" "$fixture/dispatch.sh"
git config --file "$fixture/transport.gitconfig" --add safe.directory "$fixture/mirror.git"
chmod 444 "$fixture/transport.gitconfig"
find "$fixture/mirror.git" -type f -exec chmod 444 {} +
find "$fixture/mirror.git" -type d -exec chmod 555 {} +
# Worker uses a fixed PATH and clears Git environment. Substitute transport
# only in this disposable guest, leaving all production scripts byte-identical.
dpkg-divert --local --rename --divert /usr/bin/git.hadramout-real --add /usr/bin/git
cat >/usr/bin/git <<'WRAPPER'
#!/usr/bin/env bash
set -euo pipefail
fixture=/opt/hadramout-radius2-lab-transport
[ "$(hostname)" = hadramout-reboot-lab ] && [ "$(stat -c '%u:%a' "$fixture/dispatch.sh")" = 0:644 ] &&
[ "$(stat -c '%u:%a' "$fixture/mirror.git")" = 0:555 ] &&
[ "$(stat -c '%u:%a' "$fixture/transport.gitconfig")" = 0:444 ] || exit 2
source "$fixture/dispatch.sh"
lab_git_dispatch /usr/bin/git.hadramout-real "$fixture/mirror.git" "$@"
WRAPPER
chmod 755 /usr/bin/git
runuser -u labapp -- test ! -w "$fixture/mirror.git"
runuser -u labapp -- test ! -w "$fixture/dispatch.sh"
runuser -u labapp -- test ! -w "$fixture/transport.gitconfig"
probe=$(mktemp -d /var/www/.lab-transport-probe-XXXXXX)
chown labapp:labapp "$probe"
trap 'rm -rf -- "$probe"' EXIT
# SSH starts in the operator's private home. Use an accessible directory.
cd /
runuser -u labapp -- git -c http.followRedirects=false clone --no-checkout --single-branch --branch main https://github.com/salehbinamrat/Hadramout-RadiusPlus.git "$probe/clone"
[ "$(runuser -u labapp -- git -C "$probe/clone" remote get-url --all origin)" = https://github.com/salehbinamrat/Hadramout-RadiusPlus.git ]
runuser -u labapp -- git -C "$probe/clone" fetch --quiet origin refs/heads/main:refs/remotes/origin/main
[ "$(runuser -u labapp -- git -C "$probe/clone" rev-parse refs/remotes/origin/main)" = "$sha" ]
echo 'PASS: isolated read-only bundle transport, canonical origin identity retained; never real main.'
