#!/usr/bin/env bash
# Browser scenarios (Playwright): database kokpit_e2e with the dev seed, a production server on port 57473 with a
# test password; each viewport (phone, computer) runs on a freshly seeded database. Needs a finished `next build`.
set -euo pipefail
cd "$(dirname "$0")/.."
source ~/.nvm/nvm.sh >/dev/null && nvm use 24 >/dev/null
PORT=57473
export DATABASE_URL=postgres://kokpit:kokpit@localhost:57470/kokpit_e2e
psql_() { docker exec -i kokpit-pg psql -U kokpit -d kokpit -v ON_ERROR_STOP=1 -q "$@"; }
psql_ -c "drop database if exists kokpit_e2e with (force)" -c "create database kokpit_e2e"
node scripts/migrate.ts >/dev/null
export E2E_PASSWORD="e2e-heslo-$(openssl rand -hex 6)"
export KOKPIT_PASSWORD_HASH="$(printf '%s' "$E2E_PASSWORD" | node scripts/hash-password.ts)"
export KOKPIT_TRUST_PROXY_HEADERS=1
export KOKPIT_LANG="${E2E_LANG:-cs}"   # before the first seed the server has no stored language
# push: throwaway VAPID keys for this run; plain http to a local fake push service is allowed only here
eval "$(node -e 'const k=require("web-push").generateVAPIDKeys();console.log(`export KOKPIT_VAPID_PUBLIC=${k.publicKey} KOKPIT_VAPID_PRIVATE=${k.privateKey}`)')"
export KOKPIT_PUSH_ALLOW_LOCAL=1
# quiet polls as on Vercel (src/lib/quiet.ts), here with the in-memory cache of the one server process
export KOKPIT_QUIET=1
# … and the visible page's polls rest while nothing was written (src/lib/newsGate.ts), as on Vercel
export KOKPIT_PAGE_QUIET=1
export KOKPIT_SESSION_SECRET="e2e-secret-$(openssl rand -hex 24)"
export E2E_BASE="http://localhost:$PORT"
OLD=$(ss -ltnp 2>/dev/null | grep ":$PORT " | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2 || true)
[ -n "$OLD" ] && kill "$OLD" && sleep 1
npx next start -p $PORT > /tmp/kokpit-e2e.log 2>&1 &
trap 'PID=$(ss -ltnp 2>/dev/null | grep ":'$PORT' " | grep -o "pid=[0-9]*" | head -1 | cut -d= -f2); [ -n "$PID" ] && kill $PID 2>/dev/null || true' EXIT
for i in $(seq 1 40); do curl -s -o /dev/null "$E2E_BASE/prihlaseni" && break; sleep 0.5; done
STATUS=0
for P in ${E2E_PROJECTS:-telefon pocitac}; do
  node scripts/seed-dev.ts >/dev/null
  psql_ -d kokpit_e2e -c "delete from login_attempts; delete from rate_buckets; update settings set appearance = jsonb_build_object('look', '${E2E_LOOK:-klasicky}', 'lang', '${E2E_LANG:-cs}')" >/dev/null 2>&1 || docker exec -i kokpit-pg psql -U kokpit -d kokpit_e2e -q -c "delete from login_attempts; delete from rate_buckets; update settings set appearance = jsonb_build_object('look', '${E2E_LOOK:-klasicky}', 'lang', '${E2E_LANG:-cs}')"
  # each size keeps its own traces: the next size's run would otherwise wipe the folder with a failure's trace in it
  npx playwright test -c e2e/playwright.config.ts "$@" --project "$P" --output "e2e/test-results/$P" || STATUS=1
done
exit $STATUS
