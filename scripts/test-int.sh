#!/usr/bin/env bash
# Integration tests: a fresh database `kokpit_test` in the local Postgres (kokpit-pg, port 57470), migrations, a
# production server on port 57472 with a test password and secret, then test/int/*.test.ts against it.
# Needs a finished `next build` (npm run build).
set -euo pipefail
cd "$(dirname "$0")/.."
source ~/.nvm/nvm.sh >/dev/null && nvm use 24 >/dev/null
PORT=57472
ADMIN=postgres://kokpit:kokpit@localhost:57470/kokpit
export DATABASE_URL=postgres://kokpit:kokpit@localhost:57470/kokpit_test
psql_() { docker exec -i kokpit-pg psql -U kokpit -d kokpit -v ON_ERROR_STOP=1 -q "$@"; }
psql_ -c "drop database if exists kokpit_test with (force)" -c "create database kokpit_test"
node scripts/migrate.ts >/dev/null
export KOKPIT_TRUST_PROXY_HEADERS=1
export KOKPIT_LANG="${KOKPIT_LANG:-cs}"   # the checks read Czech texts
# push: throwaway VAPID keys for this run; plain http to a local fake push service is allowed only here
eval "$(node -e 'const k=require("web-push").generateVAPIDKeys();console.log(`export KOKPIT_VAPID_PUBLIC=${k.publicKey} KOKPIT_VAPID_PRIVATE=${k.privateKey}`)')"
export KOKPIT_PUSH_ALLOW_LOCAL=1
export KOKPIT_SESSION_SECRET="test-secret-$(openssl rand -hex 24)"
export KOKPIT_PASSWORD_HASH="$(printf '%s' 'integracni-test-heslo' | node scripts/hash-password.ts)"
export TEST_BASE="http://localhost:$PORT"
OLD=$(ss -ltnp 2>/dev/null | grep ":$PORT " | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2 || true)
[ -n "$OLD" ] && kill "$OLD" && sleep 1
npx next start -p $PORT > /tmp/kokpit-int.log 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true; PID=$(ss -ltnp 2>/dev/null | grep ":'$PORT' " | grep -o "pid=[0-9]*" | head -1 | cut -d= -f2); [ -n "$PID" ] && kill $PID 2>/dev/null || true' EXIT
for i in $(seq 1 40); do curl -s -o /dev/null "$TEST_BASE/prihlaseni" && break; sleep 0.5; done
node --test --test-concurrency=1 test/int/*.test.ts
