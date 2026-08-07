import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  jsonb,
  timestamp,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { tenants } from "./core";
import { deals } from "./deals";

/** What kind of thing a catalog row is. Drives grouping in the UI and the
 * combo-discount rule (a "sim_bundle" + a "computer_bundle" on the same
 * deal earn the flyer's $200 off). `discount` rows carry a NEGATIVE
 * listPriceCents so a quote is always a plain sum of its lines. */
export type ProductKind =
  | "sim_bundle"
  | "computer_bundle"
  | "service"
  | "championship"
  | "accessory"
  | "discount"
  // Discnxt merchant SKUs (blueprint §4)
  | "website"
  | "store"
  | "addendum";

export const PRODUCT_KINDS: ProductKind[] = [
  "sim_bundle",
  "computer_bundle",
  "service",
  "championship",
  "accessory",
  "discount",
  "website",
  "store",
  "addendum",
];

/** The tenant's sellable catalog — for crm-demo, the Init Esports school &
 * library bundles off the sales flyer. Tenant-scoped because the catalog is
 * part of the white-label surface: another tenant sells something else.
 *
 * Prices here are LIST prices. Every line item snapshots the price it was
 * quoted at (see dealLineItems.unitPriceCents), so re-pricing the catalog
 * never rewrites history on a deal already quoted or won. */
export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    /** Stable human-readable key ("ENTRY_BUNDLE"). The seed upserts on it,
     * so re-running the seed edits rather than duplicates. */
    sku: text("sku").notNull(),
    name: text("name").notNull(),
    kind: text("kind", {
      enum: [
        "sim_bundle",
        "computer_bundle",
        "service",
        "championship",
        "accessory",
        "discount",
        "website",
        "store",
        "addendum",
      ],
    }).notNull(),
    /** List price in cents. 0 means "quoted case by case" — pair it with a
     * priceNote rather than inventing a number. */
    listPriceCents: integer("list_price_cents").notNull().default(0),
    /** The qualifier printed next to the price on the flyer: "+ tax and
     * shipping", "+ free shipping", "quote". Shown verbatim in the UI so a
     * quote never over-promises what the price covers. */
    priceNote: text("price_note"),
    /** What's in the bundle, in flyer order. */
    includes: jsonb("includes").$type<string[]>().notNull().default([]),
    /** Flyer footnotes that qualify the line (e.g. one iRacing account per
     * computer bundle, unlimited students). */
    notes: text("notes"),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("products_tenant_active_ix").on(t.tenantId, t.active),
    uniqueIndex("products_tenant_sku_ux").on(t.tenantId, t.sku),
  ],
);

/** One quoted line on a deal. Name/sku/price are SNAPSHOTS taken when the
 * line was added — a line item is a record of what was quoted, not a live
 * view of the catalog. `productId` is nullable so a rep can quote a one-off
 * that isn't in the catalog, and survives a catalog row being retired. */
export const dealLineItems = pgTable(
  "deal_line_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    dealId: uuid("deal_id").notNull().references(() => deals.id),
    productId: uuid("product_id").references(() => products.id),
    sku: text("sku"),
    name: text("name").notNull(),
    kind: text("kind", {
      enum: [
        "sim_bundle",
        "computer_bundle",
        "service",
        "championship",
        "accessory",
        "discount",
        "website",
        "store",
        "addendum",
      ],
    }).notNull(),
    quantity: integer("quantity").notNull().default(1),
    unitPriceCents: integer("unit_price_cents").notNull().default(0),
    sortOrder: integer("sort_order").notNull().default(0),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("deal_line_items_tenant_deal_ix").on(t.tenantId, t.dealId),
    index("deal_line_items_deal_sort_ix").on(t.dealId, t.sortOrder),
  ],
);
