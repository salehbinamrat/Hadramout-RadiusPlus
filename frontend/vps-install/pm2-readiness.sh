#!/bin/bash
# Only inspect the service account's PM2 data. Neither JSON stream is safe to log.
rp_pm2_processes() (
    set -o pipefail
    local user=$1 app=$2 mode=$3
    case "$mode" in
        live) sudo -Hu "$user" pm2 jlist ;;
        saved) sudo -Hu "$user" sh -c 'cat -- "$HOME/.pm2/dump.pm2"' ;;
        *) return 1 ;;
    esac 2>/dev/null | node -e '
        try {
            const rows = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
            const [app, mode] = process.argv.slice(1);
            if (!Array.isArray(rows)) process.exit(1);
            for (const name of ["salfanet-frontend","salfanet-backend","salfanet-cron","salfanet-wa"]) {
                const hits = rows.filter(row => row?.name === name);
                if (hits.length !== 1) process.exit(1);
                const state = mode === "saved" ? hits[0] : hits[0].pm2_env;
                if (state?.status !== "online" || state.pm_cwd !== app) process.exit(1);
            }
        } catch { process.exit(1) }
    ' "$app" "$mode"
)

rp_pm2_boot_unit() {
    local user=$1 unit="pm2-$1.service" policy owner
    systemctl cat "$unit" >/dev/null || return 1
    policy=$(systemctl is-enabled "$unit") || return 1
    owner=$(systemctl show --property=User --value "$unit") || return 1
    [[ "$policy" == enabled && "$owner" == "$user" ]]
}
