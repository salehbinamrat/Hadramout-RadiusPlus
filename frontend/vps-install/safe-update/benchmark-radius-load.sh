#!/usr/bin/env bash
# Hadramout RADIUS — Isolated Load & Stress Benchmark Script (Non-Production)
# Measures FreeRADIUS + Backend latency across stepped request batches:
# 100 -> 500 -> 1,000 -> 5,000 -> 10,000 requests (configured via STAGES).
# NEVER run against a production NAS or production database.

set -Eeuo pipefail

RADIUS_HOST="${RADIUS_HOST:-127.0.0.1}"
RADIUS_SECRET="${RADIUS_SECRET:?Set the isolated lab RADIUS secret}"
TEST_USER="${TEST_USER:-LAB25G}"
TEST_PASS="${TEST_PASS:?Set the isolated lab test password}"
CONCURRENCY="${CONCURRENCY:-16}"
STAGES="${STAGES:-100 500 1000}"

if ! command -v radclient >/dev/null 2>&1; then
  echo "ERROR: radclient not found. Install freeradius-utils on your Debian lab host."
  exit 1
fi

echo "=== Hadramout RADIUS Isolated Load Benchmark ==="
echo "Target: ${RADIUS_HOST}:1812 | Concurrency: ${CONCURRENCY} | Stages: ${STAGES}"

for count in ${STAGES}; do
  tmp_file=$(mktemp)
  for ((i=1; i<=count; i++)); do
    printf 'User-Name = "%s"\nUser-Password = "%s"\nNAS-IP-Address = 127.0.0.1\n\n' "${TEST_USER}" "${TEST_PASS}" >> "${tmp_file}"
  done

  start_ms=$(date +%s%3N)
  radclient -q -p "${CONCURRENCY}" -f "${tmp_file}" "${RADIUS_HOST}:1812" auth "${RADIUS_SECRET}" || true
  end_ms=$(date +%s%3N)
  rm -f "${tmp_file}"

  elapsed_ms=$((end_ms - start_ms))
  if [ "${elapsed_ms}" -le 0 ]; then elapsed_ms=1; fi
  rps=$((count * 1000 / elapsed_ms))
  echo "Stage ${count} requests -> ${elapsed_ms} ms (~${rps} req/s)"
done
