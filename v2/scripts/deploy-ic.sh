#!/usr/bin/env bash
# Deploys to ICP mainnet.
# Usage: ./scripts/deploy-ic.sh <preview|production> [--domain play.example.com]... [--yes]
#
# preview     signs in with Base Sepolia + Robinhood testnet wallets
# production  signs in with Base + Robinhood Chain mainnet wallets
#
# Needs an icp-cli identity that controls the canisters, or has cycles to create
# them (see v2/DEPLOY.md). The first deploy creates the canisters (2T cycles
# each by default); later runs upgrade them and keep all state.
#
# Headless use (a cloud session or CI): set ICP_DEPLOYER_PEM to the deploy
# identity's PEM, or ICP_DEPLOYER_PEM_B64 to the same PEM base64-encoded, and
# it is imported as `ployball-ci` and used.
# Mainnet canister ids are public and live in .icp/data/mappings/<env>.ids.json,
# which is committed, so a fresh checkout upgrades the same canisters instead of
# creating new ones.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/common.sh

ENV="${1:-}"
[[ "$ENV" == "preview" || "$ENV" == "production" ]] || die "usage: $0 <preview|production> [--domain host]... [--yes]"
shift
DOMAINS=()
YES=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAINS+=("$2"); shift 2 ;;
    --yes|-y) YES=1; shift ;;
    *) die "unknown argument: $1" ;;
  esac
done

require_tools

# A base64 key stored under ICP_DEPLOYER_PEM (no PEM header) is accepted too.
if [[ -n "${ICP_DEPLOYER_PEM:-}" && "$ICP_DEPLOYER_PEM" != *"-----BEGIN"* ]]; then
  ICP_DEPLOYER_PEM_B64="$ICP_DEPLOYER_PEM"; ICP_DEPLOYER_PEM=""
fi
if [[ -z "${ICP_DEPLOYER_PEM:-}" && -n "${ICP_DEPLOYER_PEM_B64:-}" ]]; then
  ICP_DEPLOYER_PEM=$(printf '%s' "$ICP_DEPLOYER_PEM_B64" | tr -d ' \n\r' | base64 --decode) \
    || die "ICP_DEPLOYER_PEM_B64 is not valid base64"
fi
if [[ -n "${ICP_DEPLOYER_PEM:-}" ]]; then
  if ! icp identity list 2>/dev/null | grep -qw ployball-ci; then
    icp identity import ployball-ci --from-pem <(printf '%s\n' "$ICP_DEPLOYER_PEM") --storage plaintext >/dev/null
  fi
  icp identity default ployball-ci >/dev/null
fi

PRINCIPAL=$(icp identity principal)
# The anonymous identity can't control any canister; in CI this means the
# deploy key secret is missing, so stop before the slow build.
if [[ "$PRINCIPAL" == "2vxsx-fae" ]]; then
  die "no deploy identity: set ICP_DEPLOYER_PEM_B64 (in CI: the environment secret) or choose an identity with 'icp identity default <name>'"
fi
echo "Identity:  $(icp identity default) ($PRINCIPAL)"
echo "Cycles:    $(icp cycles balance -n ic 2>/dev/null || echo 'unknown')"
echo "Target:    $ENV on ICP mainnet"

if [[ "$ENV" == "production" && "$YES" != 1 ]]; then
  read -r -p "Deploy to PRODUCTION? Type 'yes' to continue: " answer
  [[ "$answer" == "yes" ]] || die "aborted"
fi

echo "Running backend tests..."
cargo test --quiet

# Custom domains are served by the asset canister once it lists them in
# /.well-known/ic-domains (DNS and registration steps are in DEPLOY.md).
if [[ ${#DOMAINS[@]} -gt 0 ]]; then
  mkdir -p frontend/public/.well-known
  printf '%s\n' "${DOMAINS[@]}" > frontend/public/.well-known/ic-domains
  echo "Wrote frontend/public/.well-known/ic-domains: ${DOMAINS[*]}"
fi

icp deploy -e "$ENV" $([[ "$YES" == 1 ]] && echo -y)

FRONTEND=$(canister_id frontend "$ENV")
BACKEND=$(canister_id backend "$ENV")
[[ -n "$FRONTEND" && -n "$BACKEND" ]] || die "could not read canister ids for $ENV"

# Only these hosts may appear in a sign-in message.
ALLOWED=("${FRONTEND}.icp0.io" "${FRONTEND}.ic0.app" ${DOMAINS[@]+"${DOMAINS[@]}"})
echo "Allowing sign-in from: ${ALLOWED[*]}"
icp canister call backend admin_update_settings \
  "(record { allowed_domains = opt $(candid_text_vec "${ALLOWED[@]}") })" -e "$ENV" >/dev/null

# Passkeys are bound to this WebAuthn RP id, so they keep working if the app
# moves between subdomains, and preview passkeys never mix with real ones.
# Without a matching --domain the canister falls back to the host the passkey
# is made on (the icp0.io address).
[[ "$ENV" == "production" ]] && RP_ID="ployball.fun" || RP_ID="preview.ployball.fun"
RP_SET=""
for d in ${DOMAINS[@]+"${DOMAINS[@]}"}; do
  [[ "$d" == "$RP_ID" || "$d" == *".$RP_ID" ]] && RP_SET="$RP_ID"
done
echo "Passkey RP id: ${RP_SET:-<origin host>}"
icp canister call backend admin_update_settings \
  "(record { passkey_rp_id = opt \"$RP_SET\" })" -e "$ENV" >/dev/null

cat <<MSG

Deployed $ENV.
  App:      https://${FRONTEND}.icp0.io/
  Backend:  ${BACKEND}
$(for d in ${DOMAINS[@]+"${DOMAINS[@]}"}; do echo "  Domain:   https://$d/ (after DNS + registration, see DEPLOY.md)"; done)
Check:      icp canister call backend health '()' -e $ENV --query
Top up:     icp canister top-up backend --amount 1T -e $ENV
Ids:        .icp/data/mappings/$ENV.ids.json (commit it after the first deploy)
MSG
