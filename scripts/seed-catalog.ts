import "../src/env";
/**
 * Init Esports product catalog — the school & library sim-racing bundles.
 *
 * Source of truth: the "Offline School/Library Bundles" sales flyer
 * (docs/product/init-bundles.md transcribes it). Prices, inclusions and the
 * price qualifiers ("+ tax and shipping") are copied verbatim from the
 * flyer — nothing here is inferred. Where the flyer quotes case by case
 * (white glove, championship entry) the price is 0 with a "quote" note
 * rather than an invented number.
 *
 * REAL data, not demo data: this lives in scripts/, not scripts/dev/, so
 * purge-demo-narrative.ts never touches it.
 *
 * IDEMPOTENT: upserts on (tenant_id, sku), so re-running after a price
 * change updates the row in place. Existing deal line items keep the price
 * they were quoted at — they snapshot it.
 *
 * Usage: pnpm tsx scripts/seed-catalog.ts [tenant-slug]   (default crm-demo)
 */
import { sql } from "../src/db/client";

interface CatalogRow {
  sku: string;
  name: string;
  kind:
    | "sim_bundle"
    | "computer_bundle"
    | "service"
    | "championship"
    | "accessory"
    | "discount";
  listPriceCents: number;
  priceNote: string;
  includes: string[];
  notes?: string;
  sortOrder: number;
}

const IRACING_NOTE = "One iRacing school account per computer bundle — unlimited students.";
const LEADERBOARD_NOTE = "Leaderboard software tracks student progress.";

const CATALOG: CatalogRow[] = [
  {
    sku: "ENTRY_BUNDLE",
    name: "Entry Bundle",
    kind: "sim_bundle",
    listPriceCents: 210_000,
    priceNote: "+ tax and shipping",
    includes: [
      "Moza R3 Bundle",
      "Next Level Racing Wheel Stand",
      "Leaderboard Software",
      "iRacing School Account",
    ],
    notes: `${LEADERBOARD_NOTE} ${IRACING_NOTE}`,
    sortOrder: 10,
  },
  {
    sku: "NOVICE_BUNDLE",
    name: "Novice Bundle",
    kind: "sim_bundle",
    listPriceCents: 250_000,
    priceNote: "+ tax and shipping",
    includes: [
      "Moza R5 Bundle",
      "NLR GT Lite Pro Mesh",
      "Free-Standing Monitor Stand",
      "Leaderboard Software",
      "iRacing School Account",
    ],
    notes: `${LEADERBOARD_NOTE} ${IRACING_NOTE}`,
    sortOrder: 20,
  },
  {
    sku: "PLUS_BUNDLE",
    name: "Plus Bundle",
    kind: "sim_bundle",
    listPriceCents: 310_000,
    priceNote: "+ tax and shipping",
    includes: [
      "Moza R5 Bundle",
      "NLR GT Racer 2.0",
      "Free-Standing Monitor Stand",
      "Leaderboard Software",
      "iRacing School Account",
    ],
    notes: `${LEADERBOARD_NOTE} ${IRACING_NOTE}`,
    sortOrder: 30,
  },
  {
    sku: "PRO_BUNDLE",
    name: "Pro Bundle",
    kind: "sim_bundle",
    listPriceCents: 440_000,
    priceNote: "+ tax and shipping",
    includes: [
      "Moza R9 V3 KS + CRP2 Pedals",
      "NLR GT PRO Formula",
      "Monitor Bracket",
      "Leaderboard Software",
      "iRacing School Account",
    ],
    notes: `${LEADERBOARD_NOTE} ${IRACING_NOTE}`,
    sortOrder: 40,
  },
  {
    sku: "COMPUTER_BUNDLE",
    name: "Computer Bundle",
    kind: "computer_bundle",
    listPriceCents: 150_000,
    priceNote: "+ free shipping",
    includes: [
      "Intel Core i7, 8th Gen",
      "1660TI",
      "16GB",
      "1TB + 256GB",
      "Windows 11 Pro",
      "32-in Monitor, Keyboard/Mouse, Headset",
    ],
    notes: `Supplied with Megabyte Gaming. ${IRACING_NOTE}`,
    sortOrder: 50,
  },
  {
    sku: "COMBO_DISCOUNT",
    name: "Sim Bundle + Computer Bundle bonus",
    kind: "discount",
    listPriceCents: -20_000,
    priceNote: "$200 off",
    includes: [],
    notes: "Flyer bonus: applies when a sim bundle and the computer bundle are on the same quote.",
    sortOrder: 60,
  },
  {
    sku: "WHITE_GLOVE",
    name: "Init White Glove Simulator Service",
    kind: "service",
    listPriceCents: 0,
    priceNote: "quote",
    includes: [
      "Consultation",
      "Professional On-site Set up",
      "Hands-on Training",
      "Follow-up Support",
      "Ordering & Logistics",
    ],
    notes: "An Init technician installs everything on site. Priced per engagement — ask JC.",
    sortOrder: 70,
  },
  {
    sku: "CHAMPIONSHIP_ENTRY",
    name: "National Championship participation",
    kind: "championship",
    listPriceCents: 0,
    priceNote: "quote",
    includes: [
      "National championship series entry",
      "Season race calendar",
      "Leaderboard tracking",
    ],
    notes:
      "PRICE NOT ON THE FLYER — set list_price_cents once JC confirms the season fee. " +
      "Commissionable like any other line (20% of collected revenue).",
    sortOrder: 80,
  },
];

async function main() {
  const slug = process.argv[2] ?? "crm-demo";
  const [tenant] = await sql`SELECT id, name FROM tenants WHERE slug = ${slug}`;
  if (!tenant) throw new Error(`tenant '${slug}' not found`);

  for (const row of CATALOG) {
    await sql`
      INSERT INTO products
        (tenant_id, sku, name, kind, list_price_cents, price_note, includes, notes, sort_order)
      VALUES (
        ${tenant.id}, ${row.sku}, ${row.name}, ${row.kind}, ${row.listPriceCents},
        ${row.priceNote}, ${JSON.stringify(row.includes)}::jsonb, ${row.notes ?? null},
        ${row.sortOrder}
      )
      ON CONFLICT (tenant_id, sku) DO UPDATE SET
        name = EXCLUDED.name,
        kind = EXCLUDED.kind,
        list_price_cents = EXCLUDED.list_price_cents,
        price_note = EXCLUDED.price_note,
        includes = EXCLUDED.includes,
        notes = EXCLUDED.notes,
        sort_order = EXCLUDED.sort_order,
        updated_at = now()`;
  }

  const [{ count }] = await sql`
    SELECT count(*)::int AS count FROM products WHERE tenant_id = ${tenant.id}`;
  console.log(`[catalog] ${CATALOG.length} rows upserted for ${tenant.name} (${count} total)`);
  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
