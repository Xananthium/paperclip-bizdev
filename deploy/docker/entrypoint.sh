#!/bin/sh
# Pursenda container entrypoint. The WEB service runs migrate + seed once (both
# idempotent) before starting; the WORKER waits for the schema to exist. Which
# role this container plays is set by RUN_ROLE (web|worker); default web.
set -e

ROLE="${RUN_ROLE:-web}"

echo "[entrypoint] waiting for database ..."
# Wait until Postgres answers (max ~60s).
i=0
until node -e "require('postgres')(process.env.DATABASE_URL,{idle_timeout:2})\`select 1\`.then(()=>process.exit(0)).catch(()=>process.exit(1))" 2>/dev/null; do
  i=$((i+1))
  if [ "$i" -ge 30 ]; then echo "[entrypoint] db not reachable, giving up"; exit 1; fi
  sleep 2
done
echo "[entrypoint] database is up."

if [ "$ROLE" = "web" ]; then
  echo "[entrypoint] running migrations + seed (idempotent) ..."
  pnpm db:migrate
  pnpm db:seed
fi

echo "[entrypoint] starting role: $ROLE"
exec "$@"
