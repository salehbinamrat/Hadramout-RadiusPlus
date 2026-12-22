#!/bin/bash
# Optional second FreeRADIUS process, only for the isolated Debian fixture.
set -eu
[[ -f /.dockerenv && ${V24_DISPOSABLE_DB:-} == yes && $(ls /sys/class/net) == lo && -s /run/radius-lab-key ]]
target=/etc/freeradius/hr-secondary
[[ ! -e "$target" ]]
cp -a /etc/freeradius/3.0 "$target"
cd "$target"
[[ $(readlink sites-enabled/default) == ../sites-available/default ]]
sed -i 's/18120/28120/g' sites-available/inner-tunnel
sed -i '0,/port = 0/s//port = 2812/;s/port = 0/port = 2813/g' sites-available/default
sed -i 's|^raddbdir = .*|raddbdir = /etc/freeradius/hr-secondary|;s|^pidfile = .*|pidfile = /run/freeradius/hr-secondary.pid|' radiusd.conf
freeradius -d "$target" -XC >/dev/null
freeradius -d "$target"
test -s /run/freeradius/hr-secondary.pid
