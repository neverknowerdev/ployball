#!/usr/bin/env bash
# Prints the next release version. Versions are dates (UTC): YYYY.MM.DD, then
# YYYY.MM.DD-2, -3, ... for later releases on the same day. Tags are v<version>.
#
# Usage: ./scripts/version.sh [--pr N --sha SHA] [--date YYYY.MM.DD]
#
#   --pr/--sha  print a build version for a pull request instead, e.g.
#               2026.11.01-pr.52+sha.abc1234 (nothing is tagged for PRs)
#   --date      override today's date (for testing)
#
# Needs the tags in the checkout (actions/checkout with fetch-depth: 0).
set -euo pipefail

PR="" SHA="" TODAY="$(date -u +%Y.%m.%d)"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --pr) PR="$2"; shift 2 ;;
    --sha) SHA="$2"; shift 2 ;;
    --date) TODAY="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 1 ;;
  esac
done

if [[ -n "$PR" ]]; then
  v="$TODAY-pr.$PR"
  [[ -n "$SHA" ]] && v="$v+sha.${SHA:0:7}"
  echo "$v"
  exit 0
fi

# Highest release number already tagged today: v<today> is 1, v<today>-N is N.
last=0
while read -r tag; do
  [[ -z "$tag" ]] && continue
  if [[ "$tag" == "v$TODAY" ]]; then n=1; else n="${tag#v$TODAY-}"; fi
  (( n > last )) && last=$n
done < <(git tag -l "v$TODAY*" | grep -E "^v${TODAY//./\\.}(-[0-9]+)?$" || true)

if (( last == 0 )); then echo "$TODAY"; else echo "$TODAY-$((last + 1))"; fi
