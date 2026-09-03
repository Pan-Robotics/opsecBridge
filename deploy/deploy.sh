#!/usr/bin/env bash
#
# deploy.sh: build locally, rsync dist/ to the cryptoopsec VPS, smoke-test.
# Matches how DYOR/OpsecSite are hosted (nginx on one box), not Cloudflare Pages.
#
# Usage:
#   deploy/deploy.sh                 # uses ssh host alias "cryptoopsec"
#   BRIDGE_SSH_HOST=root@1.2.3.4 deploy/deploy.sh
#   deploy/deploy.sh --dry-run       # print plan, change nothing
#
# One-time on the VPS: mkdir -p /var/www/bridge.cryptoopsec.com, install
# deploy/nginx-bridge.conf, run certbot, add the DNS record (see README).
set -euo pipefail

HOST="${BRIDGE_SSH_HOST:-cryptoopsec}"
DEST="/var/www/bridge.cryptoopsec.com"
URL="https://bridge.cryptoopsec.com"
cd "$(dirname "$0")/.."

log(){ echo "[deploy $(date -u +%H:%M:%S)] $*"; }

if [ "${1:-}" = "--dry-run" ]; then
  cat <<PLAN
[deploy] DRY RUN, would:
  1. npm ci && npm run typecheck && npm run test:unit
  2. npm run build   (VITE_* from .env.production if present)
  3. rsync -az --delete dist/ $HOST:$DEST/
  4. curl $URL (expect 200) and run scripts/smoke-prod.ts
PLAN
  exit 0
fi

log "install + gates"
npm ci --no-audit --no-fund
npm run typecheck
npm run test:unit
log "build"
npm run build
log "rsync dist/ -> $HOST:$DEST"
ssh "$HOST" "mkdir -p $DEST"
rsync -az --delete --chown=root:root dist/ "$HOST:$DEST/"
log "smoke"
code=$(curl -sS -o /dev/null -w '%{http_code}' "$URL" || echo 000)
log "$URL -> HTTP $code"
[ "$code" = "200" ] || { log "site not returning 200"; exit 1; }
SITE_URL="$URL" npx tsx scripts/smoke-prod.ts
log "SUCCESS"
