#!/bin/sh
# Pursenda container entrypoint. The WEB service runs migrate + seed once (both
# idempotent) before starting; the WORKER waits for the schema to exist. Which
# role this container plays is set by RUN_ROLE (web|worker); default web.
set -e

ROLE="${RUN_ROLE:-web}"

# CREDENTIALS_KEY must be 64 hex chars (AES-256 key). An unset or placeholder
# key doesn't fail at boot — it fails weeks later as a bare "internal_error"
# the first time someone connects a mailbox. Fail loudly here instead.
case "$CREDENTIALS_KEY" in
  *[!0-9a-fA-F]*|"")
    echo "[entrypoint] FATAL: CREDENTIALS_KEY must be 64 hex characters (openssl rand -hex 32); got '${CREDENTIALS_KEY:-<empty>}'" >&2
    exit 1 ;;
esac
if [ "${#CREDENTIALS_KEY}" -ne 64 ]; then
  echo "[entrypoint] FATAL: CREDENTIALS_KEY must be exactly 64 hex characters (openssl rand -hex 32); got ${#CREDENTIALS_KEY}" >&2
  exit 1
fi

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
