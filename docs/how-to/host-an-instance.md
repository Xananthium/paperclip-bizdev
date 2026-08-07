# Host a Pursenda instance (bundle → server transfer runbook)

The same steps stand up an instance locally, and move it to a server. This
document IS the hosted-offer runbook: every hosted customer is one of these
bundles on our infrastructure. Proven 2026-08-06 by the Discnxt instance
(`/Users/mal/discnxt-crm` on the build Mac, port 3300).

## 1. Build (or pull) the image

```sh
cd <repo> && docker build -t pursenda:local .
# Publishing: docker tag pursenda:local ghcr.io/<org>/pursenda:<ver> && docker push …
# Instances then set PURSENDA_IMAGE to the registry ref and never build.
```

Notes learned the hard way:
- `pnpm-workspace.yaml` must allow-list every native build script
  (`@embedded-postgres/linux-*`, esbuild, sharp) or pnpm 11 hard-fails.
- The Next build's TypeScript pass needs headroom inside the Docker VM —
  the Dockerfile pins `NODE_OPTIONS=--max-old-space-size=6144`; below
  ~3GB it dies with SIGABRT.

## 2. Create the bundle

A bundle is one directory, three things:

```
<bundle>/
  docker-compose.yml      ← copy of deploy/docker/docker-compose.yml, unchanged
  .env                    ← the ONLY per-instance file (chmod 600)
  packs/<PACK_KEY>.json   ← the vertical pack, mounted read-only
```

Fill `.env` from `deploy/docker/.env.bundle.example`. Rules:
- **Fresh `CREDENTIALS_KEY` per instance** (`openssl rand -hex 32`). Never
  reuse or rotate a live one — rotating orphans every encrypted credential.
- Fresh `POSTGRES_PASSWORD`; `OWNER_PASSWORD` set so the credential is
  handed over, not buried in logs.
- `SENDING_ENABLED=false` until the launch checklist passes.
- `CONTACT_FORM_TENANT_SLUG` only if the instance serves a public inbound
  form; unset = endpoint 404s.
- `WEB_PORT` must not collide with anything on the host (the live launchd
  CRM owns 3200 on the build Mac; Discnxt uses 3300).

## 3. First boot

```sh
cd <bundle> && docker compose up -d && docker compose logs -f web
```

The web entrypoint waits for Postgres, then runs `db:migrate` + `db:seed`
(both idempotent): pack, tenant (from env), owner user. Then per-vertical
data seeds, e.g. Discnxt:

```sh
docker compose exec web pnpm tsx scripts/seed-discnxt.ts discnxt
```

## 4. Smoke (before anything else)

```sh
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:<WEB_PORT>/login   # 200
# inbound form (if enabled) — creates account + lead + audit + crawl job:
curl -s -X POST http://localhost:<WEB_PORT>/api/contact -H 'content-type: application/json' \
  -d '{"name":"Test","business":"Test Co","email":"t@example.com","currentUrl":"https://example.com"}'
docker compose exec db psql -U <user> -d <db> -c 'SELECT type,status FROM jobs;'
```

Then log in as the owner and connect a mailbox (Settings → Email) and an AI
key (Settings → AI) if REACH drafting is wanted.

## 5. Transfer to a server

1. Ship the image: `docker save pursenda:local | ssh <host> docker load`
   (or push/pull via GHCR once published).
2. `rsync -a <bundle>/ <host>:<bundle>/` — compose + `.env` + packs. The
   bundle directory is the whole instance except the database.
3. Data (skip for a fresh start):
   `docker compose exec db pg_dump -U <user> <db> | ssh <host> 'cd <bundle> && docker compose exec -T db psql -U <user> <db>'`
   (start the server compose first so `db` exists; stop `web`/`worker`
   during the restore).
4. `docker compose up -d` on the server.
5. Reverse proxy + TLS: a vhost for the instance domain →
   `localhost:<WEB_PORT>` (`deploy/Caddyfile` is the reference shape).
6. DNS for the app host; update `APP_BASE_URL` in `.env` and
   `docker compose up -d` again (it feeds unsubscribe/tracking links).
7. Deliverability, before enabling sends: SPF + DKIM + DMARC on the
   SENDING domain, Google Postmaster registration, send-to-self test,
   unsubscribe-link test.
8. Flip `SENDING_ENABLED=true` only when the launch checklist passes
   (human approval on every send, daily caps set, suppression verified).

## 6. Upgrades

New image → `docker compose pull` (or load) → `docker compose up -d`.
Migrations + seed re-run idempotently on web start; pack changes ship by
bumping the pack file's `version` (config is then synced wholesale).
`db-data` is a named volume — `docker compose down` without `-v` never
touches it.
