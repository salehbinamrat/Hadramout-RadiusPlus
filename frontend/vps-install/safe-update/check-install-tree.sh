#!/bin/bash
# Legacy installer normalizes executable bits. Ignore only unstaged file-mode drift.
# Content changes, deletion, staged changes and an unmerged index must still block.
set -euo pipefail
[ "$#" = 1 ] || exit 2
app=$1
git -C "$app" diff --cached --quiet --no-ext-diff HEAD --
git -C "$app" -c core.fileMode=false diff --quiet --no-ext-diff HEAD --
