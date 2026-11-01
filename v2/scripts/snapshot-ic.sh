#!/usr/bin/env bash
# Snapshots both canisters of a mainnet environment, e.g. before an upgrade.
# Usage: ./scripts/snapshot-ic.sh <preview|production>
#
# A canister must be stopped while it is snapshotted, so each one is down for a
# few seconds. The newest KEEP (default 3) snapshots per canister are kept; the
# oldest is replaced once that many exist.
# Restore: icp canister stop backend -e <env>
#          icp canister snapshot restore backend <snapshot id> -e <env>
#          icp canister start backend -e <env>
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/common.sh

ENV="${1:-}"
[[ "$ENV" == "preview" || "$ENV" == "production" ]] || die "usage: $0 <preview|production>"
KEEP="${KEEP:-3}"

for canister in backend frontend; do
  mapfile -t existing < <(icp canister snapshot list "$canister" -e "$ENV" -q 2>/dev/null | grep -v '^\s*$' || true)
  replace=()
  if [[ ${#existing[@]} -ge $KEEP ]]; then
    replace=(--replace "${existing[0]}")
  fi

  echo "Stopping $canister ($ENV)..."
  icp canister stop "$canister" -e "$ENV"
  # Start it again even if the snapshot fails.
  trap 'icp canister start "$canister" -e "$ENV" || true' EXIT
  id=$(icp canister snapshot create "$canister" -e "$ENV" -q ${replace[@]+"${replace[@]}"})
  icp canister start "$canister" -e "$ENV"
  trap - EXIT
  echo "Snapshot of $canister: $id${replace:+ (replaced ${existing[0]})}"
done
