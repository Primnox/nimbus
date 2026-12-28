#!/bin/bash
# Finds the build to publish: the newest run of "Newest Firefox" in which
# everything passed, the updates from older releases included. It has to be the
# code that is on main now, so nothing untested goes out. Prints run=<id>.
#   GITHUB_REPOSITORY=Primnox/nimbus tools/pick-build.sh [run id]
set -euo pipefail
api() { gh api "repos/$GITHUB_REPOSITORY/$1" "${@:2}"; }
run=${1:-}
[[ $run =~ ^[0-9]*$ ]] || { echo "a run id is a number" >&2; exit 1; }
if [ -z "$run" ]; then
  run=$(api "actions/workflows/newest-firefox.yml/runs?status=success&per_page=1" --jq '.workflow_runs[0].id // empty')
  [ -n "$run" ] || { echo "no build has passed yet" >&2; exit 1; }
fi
read -r sha result < <(api "actions/runs/$run" --jq '"\(.head_sha) \(.conclusion)"')
[ "$result" = success ] || { echo "run $run did not pass ($result)" >&2; exit 1; }
passed=$(api "actions/runs/$run/jobs?per_page=50" --jq '[.jobs[] | select(.name | startswith("update")) | select(.conclusion == "success")] | length')
[ "$passed" -gt 0 ] || { echo "run $run did not try the update from older releases" >&2; exit 1; }
git merge-base --is-ancestor "$sha" HEAD || { echo "run $run built ${sha:0:7}, which is not on main" >&2; exit 1; }
changed=$(git diff --name-only "$sha" HEAD -- firefox patches setup)
[ -z "$changed" ] || { printf 'the code changed after run %s:\n%s\n' "$run" "$changed" >&2; exit 1; }
echo "run=$run"
echo "run $run built ${sha:0:7}; $passed updates from older releases passed" >&2
