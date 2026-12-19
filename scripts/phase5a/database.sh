#!/bin/bash
# Disposable Debian guest only. No application URLs or existing backups are accepted.
set -euo pipefail
umask 077
[[ $EUID == 0 && $(hostname) == radiusplus-5a && -f /run/phase5a-lab && ! -L /run/phase5a-lab ]] || exit 72
unset MYSQL_PWD MYSQL_HOST MYSQL_UNIX_PORT MYSQL_TCP_PORT
exec python3 -I scripts/phase5a/database-restore.py
