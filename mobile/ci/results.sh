#!/bin/bash
# puts out/ on its own branch, results-<name>, with only the newest results in it: bash mobile/ci/results.sh <name>
cd "$(dirname "$0")/../../out" || exit 0
echo "$GITHUB_SHA $JOB" > run.txt
rm -rf .git && git init -q -b r && git config user.name github-actions && git config user.email github-actions@users.noreply.github.com
git add -A && git commit -qm "results: $1" && git push -qf "https://x-access-token:$TOKEN@github.com/$GITHUB_REPOSITORY.git" "r:results-$1"
