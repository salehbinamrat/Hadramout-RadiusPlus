#!/usr/bin/env bash
# CI-only historical reference import; do not execute legacy code or publish Git refs.
set -Eeuo pipefail
umask 077
[ "$#" = 2 ] && [ "${GITHUB_ACTIONS:-}" = true ] &&
[ "${GITHUB_REPOSITORY:-}" = salehbinamrat/Hadramout-Radius2 ] || exit 2
root=$(realpath "$1")
out=$2
[ "$root" = "$(realpath "${GITHUB_WORKSPACE:?}")" ] && [ -d "$root/.git" ] || exit 2
[ ! -e "$out" ] && [ ! -L "$out" ] || exit 2
mkdir -- "$out"
out=$(realpath "$out")
mirror="$out/reference.git"
lock="$root/docs/radius2-historical-reference-lock.json"
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 GIT_ALLOW_PROTOCOL=https
git init --bare --quiet "$mirror"
node -e 'const l=require(process.argv[1]);const sha=/^[a-f0-9]{40}$/;if(l.format!=="radius2-historical-reference-lock-v1"||l.repository!=="salehbinamrat/Hadramout-RADUIS"||l.references.length!==5)process.exit(1);const ids=new Set();for(const r of l.references){if(!sha.test(r.commit)||!sha.test(r.blob)||(r.policyBlob!==null&&!sha.test(r.policyBlob))||! /^[a-zA-Z0-9_./-]+$/.test(r.path)||r.path.includes("..")||ids.has(r.commit))process.exit(1);ids.add(r.commit);console.log([r.commit,r.path,r.blob,r.policyBlob===null?"absent":r.policyBlob].join("\t"));}' "$lock" >"$out/refs.tsv"
url=https://github.com/salehbinamrat/Hadramout-RADUIS.git
git -C "$mirror" remote add historical "$url"
policy_path=backend/src/server/server-update-policy.ts
# Fetch the five pinned refs in one shallow transaction. Repeated depth-one
# fetches can hit Git's shallow-file consistency guard in this mirror.
refspecs=()
while IFS=$'\t' read -r sha path blob policy; do
  refspecs+=("$sha:refs/heads/reference-$sha")
done <"$out/refs.tsv"
[ "${#refspecs[@]}" -eq 5 ]
git -C "$mirror" -c http.followRedirects=false -c fetch.fsckObjects=true fetch --atomic --no-tags --no-recurse-submodules --depth=1 historical "${refspecs[@]}"
while IFS=$'\t' read -r sha path blob policy; do
  [ "$(git -C "$mirror" rev-parse "refs/heads/reference-$sha^{commit}")" = "$sha" ]
  [ "$(git -C "$mirror" rev-parse "$sha:$path")" = "$blob" ]
  if [ "$policy" = absent ]; then
    if git -C "$mirror" cat-file -e "$sha:$policy_path" 2>/dev/null; then
      echo "Unexpected historical policy in $sha" >&2; exit 1
    fi
  else
    [ "$(git -C "$mirror" rev-parse "$sha:$policy_path")" = "$policy" ]
    git -C "$mirror" show "$sha:$policy_path" | grep -Fx "export const SERVER_REPOSITORY = 'salehbinamrat/Hadramout-RADUIS';" >/dev/null
  fi
  tree=$(git -C "$mirror" rev-parse "$sha^{tree}")
  candidate=$(git -C "$root" rev-parse "HEAD:$path")
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$sha" "$tree" "$path" "$blob" "$candidate" "$policy" >>"$out/verified.tsv"
done <"$out/refs.tsv"
git -C "$mirror" fsck --full --strict
[ "$(wc -l <"$out/verified.tsv")" = 5 ]
head=$(git -C "$root" rev-parse HEAD)
node -e 'const fs=require("node:fs");const [file,output,head]=process.argv.slice(1);const entries=fs.readFileSync(file,"utf8").trim().split("\n").map(l=>{const [commit,tree,path,originalBlob,candidateBlob,policyBlob]=l.split("\t");return {commit,tree,path,originalBlob,candidateBlob,policyBlob,identical:originalBlob===candidateBlob}});if(entries.length!==5)process.exit(1);fs.writeFileSync(output,JSON.stringify({format:"radius2-historical-reference-evidence-v1",repository:"salehbinamrat/Hadramout-RADUIS",candidateCommit:head,importScope:"isolated-reference-only",historyMergedIntoMain:false,oldCodeExecuted:false,productionApproved:false,entries},null,2)+"\n",{flag:"wx"})' "$out/verified.tsv" "$out/reference-evidence.json" "$head"
echo 'PASS: five original historical Git objects verified in isolated reference repository; no legacy code executed or production approval.'
