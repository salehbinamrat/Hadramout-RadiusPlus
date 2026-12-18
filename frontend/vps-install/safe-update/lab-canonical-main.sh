# CI context and exact canonical remote identity; no write access.
canonical_main_context() {
  [ "${GITHUB_ACTIONS:-}" = true ] && [ "${GITHUB_REPOSITORY:-}" = salehbinamrat/Hadramout-Radius2 ] &&
  [ "${GITHUB_REF:-}" = refs/heads/main ] &&
  { [ "${GITHUB_EVENT_NAME:-}" = push ] || [ "${GITHUB_EVENT_NAME:-}" = workflow_dispatch ]; } &&
  [[ "${GITHUB_SHA:-}" =~ ^[a-f0-9]{40}$ ]]
}
canonical_main_identity() {
  canonical_main_context || return 2
  local root=$1 remote
  [ "$(git -C "$root" rev-parse HEAD)" = "$GITHUB_SHA" ] || return 1
  remote=$(GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 GIT_ALLOW_PROTOCOL=https git -C / -c http.followRedirects=false ls-remote --exit-code https://github.com/salehbinamrat/Hadramout-Radius2.git refs/heads/main) || return 1
  [ "$remote" = "$(printf '%s\trefs/heads/main' "$GITHUB_SHA")" ]
}
