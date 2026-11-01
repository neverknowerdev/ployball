#!/usr/bin/env bash
# Prints the next release version, computed from the latest vX.Y.Z git tag.
#
# Usage: ./scripts/version.sh [--labels "a,b"] [--pr N --sha SHA]
#
#   --labels  PR labels; `release:major` or `release:minor` pick the bump,
#             anything else bumps the patch number.
#   --pr/--sha  print a prerelease version for a pull request instead,
#             e.g. 2.0.1-pr.52+sha.abc1234
#
# With no vX.Y.Z tag yet, the first release is FIRST_VERSION (2.0.0).
# Needs the tags in the checkout (actions/checkout with fetch-depth: 0).
set -euo pipefail
FIRST_VERSION=2.0.0

LABELS="" PR="" SHA=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --labels) LABELS="$2"; shift 2 ;;
    --pr) PR="$2"; shift 2 ;;
    --sha) SHA="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 1 ;;
  esac
done

latest=$(git tag -l 'v*' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -n1 || true)

if [[ -z "$latest" ]]; then
  next="$FIRST_VERSION"
else
  IFS=. read -r major minor patch <<<"${latest#v}"
  case ",$LABELS," in
    *,release:major,*) next="$((major + 1)).0.0" ;;
    *,release:minor,*) next="$major.$((minor + 1)).0" ;;
    *) next="$major.$minor.$((patch + 1))" ;;
  esac
fi

if [[ -n "$PR" ]]; then
  next="$next-pr.$PR"
  [[ -n "$SHA" ]] && next="$next+sha.${SHA:0:7}"
fi
echo "$next"
