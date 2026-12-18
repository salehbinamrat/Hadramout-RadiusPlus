# Sourced only at the end of the guarded, disposable systemd hosted-runner lab.
# Exercise the actual boot-recovery unit and unmodified worker against real Git
# directories at its fixed install path. Do not reboot the runner or start PM2.
[ "$(id -u)" = 0 ] && [ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || exit 2
[ "$(ps -p 1 -o comm=)" = systemd ] && [ -n "${app_user:-}" ] && [ -n "${PRIVATE:-}" ] || exit 2
[ "$PRIVATE" = /var/lib/hadramout-update/private ] || exit 2
app=/var/www/salfanet-radius
[ ! -e "$app" ] && [ ! -L "$app" ] || exit 2
mkdir -p /var/www
[ "$(stat -c %u /var/www)" = 0 ]
systemctl stop hadramout-update-recover.service hadramout-update-failure-recover.service
systemctl reset-failed hadramout-update.service
seed=$(mktemp -d /var/www/.hadramout-boot-fixture-XXXXXX)
fixture_paths+=("$seed")
chown "$app_user" "$seed"
git_app() { runuser -u "$app_user" -- git -c user.name=Fixture -c user.email=fixture@example.invalid "$@"; }
git_app init -q "$seed/old"
runuser -u "$app_user" -- bash -c 'printf "old\n" > "$1/release.txt"' bash "$seed/old"
git_app -C "$seed/old" add release.txt
git_app -C "$seed/old" commit -qm 'old fixture'
local_sha=$(git_app -C "$seed/old" rev-parse HEAD)
git_app clone -q "$seed/old" "$seed/new"
runuser -u "$app_user" -- bash -c 'printf "new\n" > "$1/release.txt"' bash "$seed/new"
git_app -C "$seed/new" commit -qam 'new fixture'
new_sha=$(git_app -C "$seed/new" rev-parse HEAD)
[[ "$local_sha" =~ ^[a-f0-9]{40}$ && "$new_sha" =~ ^[a-f0-9]{40}$ && "$local_sha" != "$new_sha" ]]
stamp=$(date +%s)
stage="/var/www/.hadramout-stage-$new_sha-$stamp"
previous="/var/www/.hadramout-previous-$local_sha-$stamp"
for path in "$app" "$stage" "$previous";do [ ! -e "$path" ] && [ ! -L "$path" ] || exit 2;done
fixture_paths+=("$app" "$stage" "$previous")
mv -T "$seed/old" "$app"
mv -T "$seed/new" "$stage"
printf '%s\n%s\n' "$new_sha" "$digest" >"$PRIVATE/request"
journal() {
  printf '%s\n%s\n%s\n' "$local_sha" "$stage" "$previous" >"$PRIVATE/swap.journal"
  printf '{"phase":"running","step":"switch","targetCommit":"%s"}\n' "$new_sha" >"$STATE/status.json"
  sync -f "$PRIVATE"
}
assert_restored() {
  [ "$(git_app -C "$app" rev-parse HEAD)" = "$local_sha" ]
  [ "$(git_app -C "$stage" rev-parse HEAD)" = "$new_sha" ]
  [ "$(cat "$app/release.txt")" = old ]
  [ "$(cat "$stage/release.txt")" = new ]
  [ ! -e "$previous" ]
  [ -f "$PRIVATE/swap.journal" ]
  assert_status running "$new_sha" ""
  # Requests must remain blocked until independent post-boot health verification.
  if "$REQUEST" "$a" "$digest";then exit 1;fi
}
# Power-loss shape A: journal durable; first rename completed; app absent.
journal
mv -T "$app" "$previous"
sync -f /var/www
[ ! -e "$app" ]
systemctl start hadramout-update-recover.service
assert_restored
echo 'PASS: boot unit restores missing application directory after first rename.'
systemctl stop hadramout-update-recover.service
# Power-loss shape B: both renames complete; candidate not yet health-verified.
journal
bash "$LIB/swap-dirs.sh" apply "$app" "$stage" "$previous"
sync -f /var/www
[ "$(git_app -C "$app" rev-parse HEAD)" = "$new_sha" ]
systemctl start hadramout-update-recover.service
assert_restored
echo 'PASS: boot unit rolls back switched candidate before PM2 startup.'
# Wrong restored identity must prevent post-boot success and retain journal.
# The boot unit is already active; only the verify unit runs this time.
printf '%s\n%s\n%s\n' "$new_sha" "$stage" "$previous" >"$PRIVATE/swap.journal"
sync -f "$PRIVATE"
if systemctl start "hadramout-update-verify@$app_user.service";then exit 1;fi
assert_status error "$new_sha" rollback
[ -f "$PRIVATE/swap.journal" ]
if "$REQUEST" "$a" "$digest";then exit 1;fi
echo 'PASS: post-boot verifier rejects wrong restored Git identity, retains journal and blocks new request.'
# This lab intentionally has no application runtime; do not fake health success.
# The enclosing cleanup removes only its own isolated fixture directories.
