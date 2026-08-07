import "../src/env";
/**
 * Discnxt tenant seed — catalog SKUs, integration-registry truth rows, and
 * launch-mode settings, straight from the blueprint (§4 offer catalog, §10
 * registry, §19 launch defaults).
 *
 * Source of truth: Discnxt_Pursenda_CRM_Outbound_Ecommerce_Blueprint
 * (2026-08-06); price card verified 2026-07-22. Prices are copied verbatim.
 * STORE_AUTOMATED_POD is deliberately unquotable (price 0 + gate note) —
 * §4: "cannot quote until product owner flag is approved". CUSTOM_ADDENDUM
 * is scoped case by case, so price 0 + "scoped" note, never invented.
 *
 * REAL data, not demo data: lives in scripts/, not scripts/dev/.
 * IDEMPOTENT: products upsert on (tenant_id, sku); registry rows upsert on
 * (tenant_id, system); settings merge additively.
 *
 * Usage: pnpm tsx scripts/seed-discnxt.ts [tenant-slug]   (default discnxt)
 */
import { sql } from "../src/db/client";

const PRICE_CARD_NOTE = "price card verified 2026-07-22";

const CATALOG = [
  {
    sku: "SITE_NEW",
    name: "New standard owned site",
    kind: "website",
    listPriceCents: 50000,
    priceNote: `$500 setup + $195 per 3-year term ($695 first-term total); ${PRICE_CARD_NOTE}`,
    includes: [
      "Portable HTML/CSS/JS site — customer owns the published files",
      "Page count, domain treatment, and content readiness quoted per scope",
      "Routine active-term edits requested by email (human-reviewed)",
    ],
    notes: "Required quote fields: page count, domain treatment, content readiness, features, launch owner.",
    sortOrder: 10,
  },
  {
    sku: "SITE_MIGRATION",
    name: "Existing-site migration",
    kind: "website",
    listPriceCents: 70000,
    priceNote: `$700 setup + $195 first 3-year term ($895 first-term total); ${PRICE_CARD_NOTE}`,
    includes: [
      "Migration to portable HTML/CSS/JS with content/page inventory",
      "DNS ownership + redirect map + feature parity check",
      "May be quoted after teardown; human approves",
    ],
    notes: "Required quote fields: current platform, content/page inventory, DNS owner, redirect map, feature parity.",
    sortOrder: 20,
  },
  {
    sku: "STORE_STARTER",
    name: "Owned ecommerce starter",
    kind: "store",
    listPriceCents: 150000,
    priceNote: `$1,500 build + $400 per 3 years ecommerce hosting/support; ${PRICE_CARD_NOTE}`,
    includes: [
      "Portable static storefront with Saleor-backed catalog and checkout",
      "Merchant-owned Stripe payment relationship (card data stays with Stripe)",
      "Store scope and integrations must be quoted — human-scoped only",
    ],
    notes: "Required quote fields: product/variant count, provider, payment, tax, shipping, domain, policies, integrations, export boundary.",
    sortOrder: 30,
  },
  {
    sku: "STORE_AUTOMATED_POD",
    name: "Automated Printful/POD store (pilot only)",
    kind: "store",
    listPriceCents: 0,
    priceNote: "TBD — CANNOT QUOTE until fully_automated_claim_approved is set by the product owner (§11.6 launch gates)",
    includes: [
      "Everything in the starter, plus payment-to-provider order routing",
      "Margin, failure rules, approval gates, provider funding, order-volume caps — all pre-quote requirements",
    ],
    notes: "Blueprint §4: unquotable until the product-owner flag is approved after the commerce launch gates pass.",
    sortOrder: 40,
  },
  {
    sku: "CUSTOM_ADDENDUM",
    name: "Custom scope addendum",
    kind: "addendum",
    listPriceCents: 0,
    priceNote: "Scoped case by case — never a standard price",
    includes: [
      "Booking, login, database, large migration, custom integration/redesign",
      "Exact acceptance criteria, dependencies, ownership, and support quoted per scope",
    ],
    notes: "Human-scoped only.",
    sortOrder: 50,
  },
] as const;

/** §10.1 P0 systems. Statuses are HONEST: nothing is `passing` until its
 * connector's last test actually passed on this instance — claims naming a
 * system stay invisible until then (fail-closed in allowedClaims). */
const REGISTRY = [
  { system: "contact_form", object: "lead/request/utm", direction: "inbound", authKind: "public form + honeypot + rate limit", owner: "platform", status: "building", notes: "First-party request only; POST /api/contact behind CONTACT_FORM_TENANT_SLUG." },
  { system: "email_provider", object: "send/delivery/bounce/complaint/reply/unsubscribe", direction: "both", authKind: "OAuth (Gmail/Microsoft) or SMTP", owner: "operator", status: "building", notes: "Must support authentication + one-click unsubscribe; connect via Settings → Email." },
  { system: "reply_inbox", object: "replies/threads", direction: "inbound", authKind: "same as email_provider", owner: "operator", status: "building", notes: "Reply stops sequence (poller)." },
  { system: "crawler", object: "technical/public evidence", direction: "inbound", authKind: "none (public web, robots-respecting)", owner: "platform", status: "passing", notes: "Respects robots, rate limits, SSRF-guarded; hypothesis output, not accusations." },
  { system: "linkedin_manual", object: "verification/connection/message result", direction: "manual", authKind: "human only", owner: "seller", status: "passing", notes: "HUMAN TASK ONLY — no scraping or automated activity, ever (§14.2)." },
  { system: "arrow_intake", object: "magic link/brief/assets/completion", direction: "both", authKind: "single-use hashed token", owner: "platform", status: "planned", notes: "Transactional; project-scoped. Deferred — not launch-blocking for outbound." },
  { system: "saleor", object: "catalog/checkout/order/fulfillment status", direction: "both", authKind: "TBD", owner: "commerce", status: "planned", notes: "COMMERCE LANE — separate future plan. Store runtime, not outbound CRM." },
  { system: "stripe", object: "PaymentIntent/transaction/refund/dispute", direction: "inbound", authKind: "merchant-owned account", owner: "commerce", status: "planned", notes: "COMMERCE LANE — separate future plan. PCI-sensitive data remains with Stripe." },
  { system: "printful", object: "product mapping/order/hold/failure/shipment", direction: "both", authKind: "merchant-funded provider account", owner: "commerce", status: "planned", notes: "Per blueprint — commerce lane is a separate future plan; nothing built yet." },
] as const;

async function main() {
  const slug = process.argv[2] ?? "discnxt";
  const [tenant] = await sql`SELECT id, slug, settings FROM tenants WHERE slug = ${slug}`;
  if (!tenant) {
    console.error(`[seed-discnxt] tenant '${slug}' not found — create it first (seed or create-tenant)`);
    process.exit(1);
  }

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
  console.log(`[seed-discnxt] upserted ${CATALOG.length} catalog SKUs`);

  for (const r of REGISTRY) {
    await sql`
      INSERT INTO integration_registry
        (tenant_id, system, object, direction, auth_kind, owner, status, notes)
      VALUES (${tenant.id}, ${r.system}, ${r.object}, ${r.direction}, ${r.authKind}, ${r.owner}, ${r.status}, ${r.notes})
      ON CONFLICT (tenant_id, system) DO UPDATE SET
        object = EXCLUDED.object,
        direction = EXCLUDED.direction,
        auth_kind = EXCLUDED.auth_kind,
        owner = EXCLUDED.owner,
        notes = EXCLUDED.notes,
        updated_at = now()`;
    // Status is NOT overwritten on re-seed: a passing test result recorded on
    // the instance must never be reset to 'planned' by re-running the seed.
  }
  console.log(`[seed-discnxt] upserted ${REGISTRY.length} integration-registry rows`);

  // §19 launch defaults, merged additively into tenant settings.
  const settings = {
    ...(tenant.settings as Record<string, unknown>),
    dailySendCap: 20,
    dailyNewContactCap: 20,
    minLeadScoreToDraft: 30,
  };
  await sql`UPDATE tenants SET settings = ${JSON.stringify(settings)}::jsonb WHERE id = ${tenant.id}`;
  console.log(`[seed-discnxt] settings: dailySendCap=20, dailyNewContactCap=20, minLeadScoreToDraft=30`);

  console.log("[seed-discnxt] done");
  await sql.end();
}

main().catch((err) => {
  console.error("[seed-discnxt] failed:", err);
  process.exit(1);
});
