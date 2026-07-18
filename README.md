# Paperclip (DXD-Sales)

White-label **Sales Intelligence & BizDev platform**. First vertical: esports/sim-racing
vendors selling to colleges and high schools.

The workflow, research engine, lead scoring, and CRM are the product. AI is a
replaceable component: [Needle](https://github.com/cactus-compute/needle) (a
self-hosted 26M-param tool router) handles function-call routing; everything
else is deterministic code. Any AI provider can be plugged in via
`src/adapters/ai/` (one file + one register call).

## Local dev

```sh
cp .env.example .env            # fill CREDENTIALS_KEY: openssl rand -hex 32
pnpm install
pnpm db:start                   # embedded Postgres on :5433 (leave running)
pnpm db:migrate && pnpm db:seed
pnpm dev                        # web on :3200
pnpm dev:worker                 # pipeline worker
```

Needle must be running at `NEEDLE_SERVICE_URL` (default `127.0.0.1:8484`) —
the pipeline works without it (deterministic fallback), but enrichment routing
decisions are logged to `needle_decisions` when it's up.

Seed login: `owner@dxd-sales.local` / password printed by `pnpm db:seed`.

## Pipeline

```
discover_schools → crawl_site → detect_signals → discover_contacts → score_lead
  → build_summary → draft_email → [HUMAN APPROVAL] → send_email → track_followup
```

No email is ever sent without explicit human approval. Suppression list is
enforced at the send step. Crawling honors robots.txt with per-domain delays.
