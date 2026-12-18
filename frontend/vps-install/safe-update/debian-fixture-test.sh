#!/bin/bash
set -euo pipefail
[ -f /etc/debian_version ] && [ "$(id -u)" = 0 ]
[ ! -d /var/www/salfanet-radius ] || exit 1
DIR=$(mktemp -d)
trap 'rm -rf "$DIR"' EXIT
tool=frontend/vps-install/safe-update
for f in "$tool"/*.sh frontend/vps-install/updater.sh; do bash -n "$f";done
mkdir "$DIR/app" "$DIR/stage"
printf old >"$DIR/app/version"
printf new >"$DIR/stage/version"
printf fixture-upload >"$DIR/app/upload"
cp "$DIR/app/upload" "$DIR/stage/upload"
bash "$tool/swap-dirs.sh" apply "$DIR/app" "$DIR/stage" "$DIR/previous"
[ "$(cat "$DIR/app/version")" = new ] && [ "$(cat "$DIR/previous/version")" = old ]
bash "$tool/swap-dirs.sh" restore "$DIR/app" "$DIR/stage" "$DIR/previous"
[ "$(cat "$DIR/app/version")" = old ] && [ "$(cat "$DIR/app/upload")" = fixture-upload ]
[ "$(cat "$DIR/stage/version")" = new ]
mv "$DIR/app" "$DIR/previous"
bash "$tool/swap-dirs.sh" restore "$DIR/app" "$DIR/stage" "$DIR/previous"
[ "$(cat "$DIR/app/version")" = old ]
# Mirror legacy install-app.sh .env symlinks and generated installation info.
mkdir -p "$DIR/legacy/backend" "$DIR/legacy/frontend" "$DIR/prepared/backend/.next/standalone/backend" "$DIR/prepared/frontend/.next/standalone/frontend"
printf 'FIXTURE_ONLY=synthetic\n' >"$DIR/legacy/.env"
printf 'fixture ecosystem\n' >"$DIR/legacy/ecosystem.config.js"
printf 'fixture install info\n' >"$DIR/legacy/INSTALLATION_INFO.txt"
ln -s "$DIR/legacy/.env" "$DIR/legacy/backend/.env"
ln -s "$DIR/legacy/.env" "$DIR/legacy/frontend/.env"
bash "$tool/copy-install-config.sh" prepare "$DIR/legacy" "$DIR/prepared"
bash "$tool/copy-install-config.sh" verify "$DIR/legacy" "$DIR/prepared"
bash "$tool/copy-install-config.sh" finalize "$DIR/legacy" "$DIR/prepared"
for path in .env backend/.env frontend/.env ecosystem.config.js INSTALLATION_INFO.txt; do
  cmp -s "$DIR/legacy/$path" "$DIR/prepared/$path"
  [ "$(stat -c %a "$DIR/prepared/$path")" = 600 ] && [ ! -L "$DIR/prepared/$path" ] || exit 1
done
for part in backend frontend; do
  cmp -s "$DIR/legacy/.env" "$DIR/prepared/$part/.next/standalone/$part/.env"
  [ "$(stat -c %a "$DIR/prepared/$part/.next/standalone/$part/.env")" = 600 ]
done
printf 'changed\n' >>"$DIR/legacy/.env"
if bash "$tool/copy-install-config.sh" verify "$DIR/legacy" "$DIR/prepared"; then exit 1;fi
bash "$tool/copy-install-config.sh" prepare "$DIR/legacy" "$DIR/prepared"
touch "$DIR/legacy/frontend/.env.local"
if bash "$tool/copy-install-config.sh" prepare "$DIR/legacy" "$DIR/prepared"; then exit 1;fi
rm "$DIR/legacy/frontend/.env.local"
mv "$DIR/prepared/frontend/.env" "$DIR/prepared/frontend/.env.original"
ln -s "$DIR/legacy/.env" "$DIR/prepared/frontend/.env"
if bash "$tool/copy-install-config.sh" finalize "$DIR/legacy" "$DIR/prepared"; then exit 1;fi
# Installer mode normalization alone must not block a clean upgrade.
mkdir "$DIR/legacy-git"
git -C "$DIR/legacy-git" init -q
git -C "$DIR/legacy-git" config user.name fixture
git -C "$DIR/legacy-git" config user.email fixture@example.invalid
git -C "$DIR/legacy-git" config core.fileMode true
printf '#!/bin/sh\nexit 0\n' >"$DIR/legacy-git/run.sh"
chmod 755 "$DIR/legacy-git/run.sh"
git -C "$DIR/legacy-git" add run.sh
git -C "$DIR/legacy-git" commit -qm fixture
chmod 644 "$DIR/legacy-git/run.sh"
bash "$tool/check-install-tree.sh" "$DIR/legacy-git"
printf 'modified\n' >>"$DIR/legacy-git/run.sh"
if bash "$tool/check-install-tree.sh" "$DIR/legacy-git"; then exit 1;fi
git -C "$DIR/legacy-git" checkout -- run.sh
git -C "$DIR/legacy-git" update-index --chmod=-x run.sh
if bash "$tool/check-install-tree.sh" "$DIR/legacy-git"; then exit 1;fi
git -C "$DIR/legacy-git" reset -q HEAD -- run.sh
rm "$DIR/legacy-git/run.sh"
if bash "$tool/check-install-tree.sh" "$DIR/legacy-git"; then exit 1;fi
# Exercise the actual journal-finalization helper with real Git and controlled service health.
(
  APP="$DIR/legacy-git"
  git -C "$APP" checkout -- run.sh
  LOCAL=$(git -C "$APP" rev-parse HEAD)
  PRIVATE="$DIR/recovery"
  mkdir "$PRIVATE"
  touch "$PRIVATE/swap.journal"
  source "$tool/verify-recovery.sh"
  as_app() { "$@"; }
  health_ok=0
  save_ok=1
  health() { [ "$health_ok" = 1 ]; }
  pm() { [ "$1" = save ] && [ "$save_ok" = 1 ]; }
  status() { printf '%s %s %s\n' "$1" "$2" "$3" >"$PRIVATE/status"; }
  if finish_recovery; then exit 1;fi
  [ -f "$PRIVATE/swap.journal" ]
  [ "$(cat "$PRIVATE/status")" = 'error rollback rollback' ]
  health_ok=1
  save_ok=0
  if finish_recovery; then exit 1;fi
  [ -f "$PRIVATE/swap.journal" ]
  save_ok=1
  actual=$LOCAL
  LOCAL=$(printf '%040d' 0)
  if finish_recovery; then exit 1;fi
  [ -f "$PRIVATE/swap.journal" ]
  LOCAL=$actual
  finish_recovery
  [ ! -e "$PRIVATE/swap.journal" ]
  [ "$(cat "$PRIVATE/status")" = 'error rollback recovered' ]
)
service mariadb start
mariadb -uroot -e "CREATE DATABASE hadramout_fixture; USE hadramout_fixture; CREATE TABLE subscribers(id INT PRIMARY KEY, name VARCHAR(80)) ENGINE=InnoDB; INSERT INTO subscribers VALUES(1,'test-only');"
mkdir "$DIR/backup"
mkdir -p /var/lib/hadramout-update
chmod 755 /var/lib/hadramout-update
bash "$tool/db-backup-verify.sh" hadramout_fixture "$DIR/backup" /var/lib/hadramout-update/lab-restore
[ "$(cat "$DIR/backup/database-restored-tables")" = 1 ]
(cd "$DIR/backup" && sha256sum -c database.sha256)
mariadb -uroot -e 'CREATE DATABASE hadramout_fixture_copy;'
mariadb -uroot hadramout_fixture_copy <"$DIR/backup/database.sql"
[ "$(mariadb -uroot -N -B hadramout_fixture_copy -e 'SELECT name FROM subscribers WHERE id=1')" = test-only ]
mkdir "$DIR/failed"
if bash "$tool/db-backup-verify.sh" missing_fixture "$DIR/failed" /var/lib/hadramout-update/lab-missing;then exit 1;fi
[ "$(mariadb -uroot -N -B hadramout_fixture -e 'SELECT name FROM subscribers WHERE id=1')" = test-only ]
mkdir "$DIR/nontransactional"
mariadb -uroot hadramout_fixture -e 'CREATE TABLE nontransactional(id INT) ENGINE=MyISAM;'
if bash "$tool/db-backup-verify.sh" hadramout_fixture "$DIR/nontransactional" /var/lib/hadramout-update/lab-nontransactional;then exit 1;fi
echo 'PASS: Debian fixture SQL restore, failed backup, directory rollback/interruption. Full PM2/systemd/FreeRADIUS upgrade not exercised.'
