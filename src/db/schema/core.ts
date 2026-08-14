import {
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export interface TenantBranding {
  productName?: string;
  logoUrl?: string;
  primaryColor?: string;
  postalAddress?: string;
  /** White-label theme: CSS-variable overrides keyed WITHOUT the leading
   * "--" (e.g. { primary: "#ff4d00", teal: "#00e0ff" }). Injected by the
   * app layout; a future theme-builder GUI writes here. */
  theme?: Record<string, string>;
}

export interface TenantSettings {
  dailySendCap?: number;
  /** ≤N distinct FIRST-TOUCH recipients per day (follow-ups exempt) — the
   * blueprint's pilot deliverability rule. Absent = off; the Discnxt
   * launch default is 20. Enforced in the send gate alongside
   * dailySendCap. */
  dailyNewContactCap?: number;
  timezone?: string;
  /** Contact-title substrings treated as decision-maker evidence in scoring
   * (FIT_BUYING_ROLE_COVERAGE). Unset = built-in defaults (education +
   * sponsor roles, unchanged). A pack's config.decisionTitleKeywords seeds
   * this per tenant so business verticals (VP Ecommerce, Head of Industrial
   * Design…) score correctly. */
  decisionTitleKeywords?: string[];
  /** AI adapter id used for tool routing. Default "needle". */
  routingAdapter?: string;

  /* --- league-feed discovery (Settings → Discovery) --- */

  /** Master switch for the self-rescheduling `daily_discovery` chain.
   * `undefined` means enabled — tenants bootstrapped before this setting
   * existed must keep sweeping. Only an explicit `false` stops the chain. */
  dailyDiscoveryEnabled?: boolean;
  /** Cap on NEW institutions evaluated per daily sweep. */
  dailyDiscoveryLimit?: number;

  /* --- optional BYO AI key (Settings → AI) --- */

  /** Non-secret half of the AI config. The key itself lives AES-GCM
   * encrypted in `integrations` — never here, and never sent to a client. */
  aiProvider?: "openai" | "anthropic" | "openrouter" | "custom";
  aiModel?: string;
  aiBaseUrl?: string;
  /** Customer-declared monthly ceiling, in whole US dollars. Enforced
   * indirectly: every model call is metered in `ai_usage` and refused past
   * `aiDailyRequestBudget`, so daily spend is bounded even on paid keys. */
  aiSpendCapUsd?: number;
  /** Hard daily ceiling on model calls (drafts + judge passes). Default 200
   * — sized for free-tier providers. See src/adapters/ai/tenant.ts. */
  aiDailyRequestBudget?: number;

  /* --- REACH drafting (LLM layer over the template pipeline) --- */

  /** Master switch. Absent/false = drafting stays 100% deterministic
   * templates, exactly the pre-REACH behavior. */
  reachDraftingEnabled?: boolean;
  /** Pilot ceiling on the TOTAL number of REACH-drafted emails ever created
   * for this tenant. Once reached, new drafts fall back to templates until a
   * human raises the cap. Default 30. */
  reachPilotCap?: number;

  /* --- deals / commissions (Wave 2) --- */

  /** Basis points of collected revenue owed to the rep. Default 2000 = 20%.
   * NOT currently enforced by a drizzle column default since this lives in
   * jsonb — callers must fall back to 2000 when absent. */
  commissionRateBps?: number;
  /** US state codes (2-letter) a tenant is allowed to sell into.
   * `undefined` means national — all 50 states + DC. */
  territoryStates?: string[];
  /** CANONICAL territory grammar (see src/territory.ts): hyphenated =
   * ISO3166-2 subdivision ("US-PA"), bare 2 letters = ISO3166-1 country
   * ("DE"). Takes precedence over legacy territoryStates when set. */
  territoryCodes?: string[];
  /** How many territory areas the daily OSM sweep hunts per day (default 4,
   * staggered to keep the free Overpass mirrors polite). */
  dailyDiscoveryAreas?: number;

  /* --- outreach quality gate --- */

  /** Minimum lead score (0-100) that earns a draft. Leads below it stop at
   * `scored` and never reach the approvals queue. Absent or 0 = gate off.
   * See src/scoring/threshold.ts for why a number in the 70s is an outreach
   * freeze rather than high standards. */
  minLeadScoreToDraft?: number;

  /* --- entitlements (white-label upsell surface) --- */

  /** Per-tenant feature grants. Absent key = the default in
   * src/entitlements.ts (buyerIntent defaults OFF — it is sold, not
   * assumed). Read through `hasFeature`/`buyerIntentEnabled`, never
   * directly, so the default lives in exactly one place. */
  features?: {
    /** Demand-evidence scoring, the intent panel, and the with/without
     * intent lead filters. Off = fit-only prospecting, which is a complete
     * product, not a crippled one. */
    buyerIntent?: boolean;
    /** The Insights reporting/dashboards area (nav, pages, APIs, jobs). */
    insights?: boolean;
  };

  /** Beta-program tenant: gets every capability, permanently, and is immune
   * to every paywall including ones added later. Set for the reference
   * customer (crm-demo / Init Esports). See `isBetaTenant` — this is checked
   * BEFORE any per-feature flag, so a stray `false` can never take a
   * capability away from the customer who is proving the product works. */
  betaProgram?: boolean;
}

export const tenants = pgTable("tenants", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  branding: jsonb("branding").$type<TenantBranding>().notNull().default({}),
  settings: jsonb("settings").$type<TenantSettings>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    role: text("role", { enum: ["owner", "member"] }).notNull().default("member"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("memberships_user_tenant_ux").on(t.userId, t.tenantId)],
);

export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
