# Bundle packs

The pack file named by `PACK_KEY` in the bundle's `.env` must exist here as
`<PACK_KEY>.json` — it is mounted read-only into both containers at
`/app/packs` and seeded on web start. Copy a pack from `src/db/seed/packs/`
or drop in a custom-authored one (no image rebuild needed).
