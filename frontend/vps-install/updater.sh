#!/bin/bash
# Legacy unsafe updater is intentionally retired. Both terminal and web use one supervisor.
set -euo pipefail
if [ "$#" -ne 4 ] || [ "$1" != "--commit" ] || [ "$3" != "--sha256" ] ||
   ! [[ "$2" =~ ^[a-f0-9]{40}$ ]] || ! [[ "$4" =~ ^[a-f0-9]{64}$ ]]; then
  echo 'حدد --commit SHA الكامل و --sha256 بصمة الحزمة المعتمدة. لا يدعم التحديث فروعًا أو تجاوز النسخ.' >&2
  exit 2
fi
if [ ! -x /usr/local/sbin/hadramout-update-request ]; then
  echo 'مشرف التحديث غير مجهز. راجع docs/SAFE-SERVER-UPDATE.md.' >&2
  exit 1
fi
if [ "$(id -u)" = 0 ]; then
  exec /usr/local/sbin/hadramout-update-request "$2" "$4"
fi
exec sudo -n /usr/local/sbin/hadramout-update-request "$2" "$4"
