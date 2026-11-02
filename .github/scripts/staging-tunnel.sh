#!/usr/bin/env bash
# Points staging.ployball.fun at this runner's local ICP network through a
# named Cloudflare tunnel, creating the tunnel and DNS record on first use.
#
# Usage: staging-tunnel.sh <frontend canister id>
# Env:   CLOUDFLARE_API_TOKEN  (Account: Cloudflare Tunnel Edit; Zone: Zone Read + DNS Edit on ployball.fun)
#        STAGING_HOST          default staging.ployball.fun
#        CLOUDFLARED           path to the cloudflared binary
# Starts cloudflared in the background and prints nothing secret.
set -euo pipefail
FRONTEND="${1:?frontend canister id}"
HOST="${STAGING_HOST:-staging.ployball.fun}"
ZONE_NAME="${HOST#*.}"
TUNNEL_NAME="ployball-staging"
API=https://api.cloudflare.com/client/v4
[[ -n "${CLOUDFLARE_API_TOKEN:-}" ]] || {
  echo "::error::CLOUDFLARE_API_TOKEN is not set. Add it as a repository secret (see v2/DEPLOY.md section 9)." >&2
  exit 1
}

cf() { # method path [json]
  local out
  out=$(curl -sS -X "$1" "$API$2" -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    -H "Content-Type: application/json" ${3:+--data "$3"})
  if [[ $(jq -r '.success' <<<"$out") != true ]]; then
    echo "Cloudflare API $1 $2 failed: $(jq -c '.errors' <<<"$out")" >&2
    exit 1
  fi
  printf '%s' "$out"
}

zone=$(cf GET "/zones?name=$ZONE_NAME")
ZONE_ID=$(jq -r '.result[0].id' <<<"$zone")
ACCOUNT_ID=$(jq -r '.result[0].account.id' <<<"$zone")
[[ "$ZONE_ID" != null ]] || { echo "zone $ZONE_NAME not found for this token" >&2; exit 1; }

TUNNEL_ID=$(cf GET "/accounts/$ACCOUNT_ID/cfd_tunnel?name=$TUNNEL_NAME&is_deleted=false" | jq -r '.result[0].id // empty')
if [[ -z "$TUNNEL_ID" ]]; then
  TUNNEL_ID=$(cf POST "/accounts/$ACCOUNT_ID/cfd_tunnel" \
    "$(jq -nc --arg n "$TUNNEL_NAME" '{name: $n, config_src: "cloudflare"}')" | jq -r '.result.id')
  echo "Created tunnel $TUNNEL_NAME ($TUNNEL_ID)"
fi

# The local gateway picks the canister from the host name, and it prefers the
# X-Forwarded-Host that cloudflared adds over Host. So the tunnel goes to a
# small proxy that sends every request as the frontend's local host name with
# no forwarding headers. /api/ calls on the same origin reach the backend
# through the same gateway.
PROXY_PORT="${STAGING_PROXY_PORT:-8001}"
nohup node "$(dirname "$0")/staging-proxy.mjs" "$PROXY_PORT" 8000 "$FRONTEND.localhost:8000" \
  > "${RUNNER_TEMP:-/tmp}/staging-proxy.log" 2>&1 &
cf PUT "/accounts/$ACCOUNT_ID/cfd_tunnel/$TUNNEL_ID/configurations" "$(jq -nc \
  --arg h "$HOST" --arg s "http://127.0.0.1:$PROXY_PORT" \
  '{config: {ingress: [{hostname: $h, service: $s}, {service: "http_status:404"}]}}')" >/dev/null

record=$(jq -nc --arg n "$HOST" --arg c "$TUNNEL_ID.cfargotunnel.com" \
  '{type: "CNAME", name: $n, content: $c, proxied: true, comment: "PR staging (GitHub Actions)"}')
REC_ID=$(cf GET "/zones/$ZONE_ID/dns_records?type=CNAME&name=$HOST" | jq -r '.result[0].id // empty')
if [[ -n "$REC_ID" ]]; then
  cf PUT "/zones/$ZONE_ID/dns_records/$REC_ID" "$record" >/dev/null
else
  cf POST "/zones/$ZONE_ID/dns_records" "$record" >/dev/null
  echo "Created DNS record $HOST"
fi

TUNNEL_TOKEN=$(cf GET "/accounts/$ACCOUNT_ID/cfd_tunnel/$TUNNEL_ID/token" | jq -r '.result')
echo "::add-mask::$TUNNEL_TOKEN"
TUNNEL_TOKEN="$TUNNEL_TOKEN" nohup "${CLOUDFLARED:-cloudflared}" tunnel --no-autoupdate run \
  > "${RUNNER_TEMP:-/tmp}/cloudflared.log" 2>&1 &
echo "Tunnel $TUNNEL_NAME started for https://$HOST"
