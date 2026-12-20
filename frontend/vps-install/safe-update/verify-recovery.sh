#!/bin/bash
# Sourced by the root-owned worker. Test uses the same functions with isolated callbacks.
verify_restored_head() {
  local actual
  actual=$(as_app git -C "$APP" rev-parse HEAD) || return 1
  [ "$actual" = "$LOCAL" ]
}
finish_recovery() {
  # Do not claim recovery or release the durable journal before health and identity are proven.
  if ! verify_restored_head || ! health "$LOCAL" || ! pm save; then
    status error rollback rollback ""
    return 1
  fi
  # The prior app can serve with extra tables. Do not clear the lock or
  # claim a healthy rollback if a migration was interrupted mid-flight.
  if [ -e "$PRIVATE/expansion.pending" ]; then
    status error rollback rollback ""
    return 1
  fi
  if ! status error rollback recovered ""; then return 1; fi
  rm -f -- "$PRIVATE/swap.journal" || return 1
  sync -f "$PRIVATE" || return 1
}
