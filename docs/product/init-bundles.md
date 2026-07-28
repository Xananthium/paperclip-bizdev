# Init Esports — school & library sim-racing bundles

Transcription of the sales flyer ("Offline School/Library Bundles", supplied by Mal 2026-07-28).
This is the source of truth for `scripts/seed-catalog.ts`. Prices and inclusions are copied
verbatim — if the flyer changes, edit this file and the seed together, then re-run the seed.

Headline: **"Does your school or library want to join the exciting world of sim racing?"**
Positioning: "We provide the tools, support, and national championship opportunities you need to
start competing today."

Note that **libraries are a named target segment on the flyer itself**, alongside schools.

## Bundles

| SKU | Name | Price | Includes |
|---|---|---|---|
| `ENTRY_BUNDLE` | Entry Bundle | $2,100 + tax and shipping | Moza R3 Bundle · Next Level Racing Wheel Stand · Leaderboard Software · iRacing School Account |
| `NOVICE_BUNDLE` | Novice Bundle | $2,500 + tax and shipping | Moza R5 Bundle · NLR GT Lite Pro Mesh · Free-Standing Monitor Stand · Leaderboard Software · iRacing School Account |
| `PLUS_BUNDLE` | Plus Bundle | $3,100 + tax and shipping | Moza R5 Bundle · NLR GT Racer 2.0 · Free-Standing Monitor Stand · Leaderboard Software · iRacing School Account |
| `PRO_BUNDLE` | Pro Bundle | $4,400 + tax and shipping | Moza R9 V3 KS + CRP2 Pedals · NLR GT PRO Formula · Monitor Bracket · Leaderboard Software · iRacing School Account |
| `COMPUTER_BUNDLE` | Computer Bundle | $1,500 + free shipping | Intel Core i7 8th Gen · 1660TI · 16GB · 1TB + 256GB · Windows 11 Pro · 32-in Monitor, Keyboard/Mouse, Headset (Megabyte Gaming) |

**Bonus:** Sim Bundle + Computer Bundle = **$200 off** (`COMBO_DISCOUNT`). Implemented as an
ordinary discount line with a negative price, suggested by `comboDiscountEarned()` and applied by
the rep — never auto-inserted.

**Footnotes from the flyer:**
- \* One iRacing school account per computer bundle, unlimited students.
- \*\* Leaderboard software tracks student progress.

## Services

| SKU | Name | Price | Includes |
|---|---|---|---|
| `WHITE_GLOVE` | Init White Glove Simulator Service | quote | Consultation · Professional On-site Set up · Hands-on Training · Follow-up Support · Ordering & Logistics |
| `CHAMPIONSHIP_ENTRY` | National Championship participation | quote | Championship series entry · Season race calendar · Leaderboard tracking |

**Open:** neither the white-glove service nor championship entry carries a price on the flyer. Both
are seeded at `list_price_cents = 0` with a `"quote"` note rather than an invented number. Get the
real figures from JC and update the seed.

## Contact / links on the flyer

- sales@initesports.com
- www.initesports.gg/carsim
- SIM 4 STEM program: www.sim4stem.com

## How this maps into the CRM

- `products` — the catalog, tenant-scoped (white-label: another tenant sells something else).
- `deal_line_items` — what was quoted on a deal. Name, sku and unit price are **snapshots**, so
  re-pricing the catalog never rewrites a quote already given.
- `deals.dealValueCents` — recomputed from the line items on every change (`src/deals/quote.ts`).
- Commission is unchanged: 20% of **collected** revenue, net of tax/shipping, per the contract.
  A championship line is ordinary commissionable revenue, not a special case.
