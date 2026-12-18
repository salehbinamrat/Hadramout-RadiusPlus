#!/bin/bash
set -Eeuo pipefail
source "$(dirname "$0")/lab-canonical-main.sh"
export GITHUB_ACTIONS=true GITHUB_REPOSITORY=salehbinamrat/Hadramout-Radius2 GITHUB_REF=refs/heads/main GITHUB_EVENT_NAME=push
export GITHUB_SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
canonical_main_context
GITHUB_EVENT_NAME=workflow_dispatch canonical_main_context
for event in pull_request pull_request_target schedule; do
  if GITHUB_EVENT_NAME=$event canonical_main_context;then exit 1;fi
done
if GITHUB_REF=refs/heads/feature canonical_main_context;then exit 1;fi
if GITHUB_SHA=bad canonical_main_context;then exit 1;fi
if GITHUB_REPOSITORY=salehbinamrat/Hadramout-RADUIS canonical_main_context;then exit 1;fi
git(){
  if [ "$*" = "-C /fixture rev-parse HEAD" ];then printf '%s\n' "$fixture_head";
  elif [[ "$*" == *"ls-remote --exit-code https://github.com/salehbinamrat/Hadramout-Radius2.git refs/heads/main" ]];then printf '%s\trefs/heads/main\n' "$fixture_remote";
  else return 1;fi
}
fixture_head=$GITHUB_SHA
fixture_remote=$GITHUB_SHA
canonical_main_identity /fixture
fixture_remote=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
if canonical_main_identity /fixture;then exit 1;fi
fixture_remote=$GITHUB_SHA
if GITHUB_SHA=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb canonical_main_identity /fixture;then exit 1;fi
echo 'PASS: canonical qualification rejects PR, foreign repository, invalid SHA, and changed remote main.'
