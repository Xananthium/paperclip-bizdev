import { pgTable, uuid, text, timestamp, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";
import { tenants } from "./core";
import { industryPacks } from "./packs";

/** The structured buyer-persona profile — the HubSpot-style card fields.
 * Every field optional; the card renders only the sections that exist. */
export interface PersonaProfile {
  ageRange?: string;
  education?: string;
  industry?: string;
  socialNetworks?: string[];
  preferredChannels?: string[];
  /** "Their job is measured by" */
  measuredBy?: string[];
  responsibilities?: string[];
  goals?: string[];
  reportsTo?: string;
  challenges?: string[];
  toolsNeeded?: string[];
  /** "They gain information by" */
  infoSources?: string[];
  /** Representative quote — the persona in their own words. */
  quote?: string;
  /** "When X happens, help me Y" statements. */
  jobsToBeDone?: string[];
  /** Events that put this persona in a buying window. */
  purchaseTriggers?: string[];
  /** Likely objections, each with the response that answers it. */
  objections?: string[];
  /** The one-sentence value proposition for this persona. */
  positioning?: string;
  /** The headline that resonates. */
  messagingHeadline?: string;
  /** The strongest call to action. */
  bestCta?: string;
  /** What "reached value" concretely looks like for this persona. */
  successExperience?: string;
}

/** Buyer personas — the "who are we actually talking to" cards (HubSpot-
 * style), tuned per vertical. Tenant-scoped and editable in-app; seeded
 * from the pack's `personas` list on first boot (insert-if-missing only, so
 * a tenant's edits always win over later pack versions).
 *
 * Contacts auto-match to a persona by title keywords (same substring
 * technique as scoring's decisionTitleKeywords); a manual pick on the
 * contact is never overwritten by automation. */
export const personas = pgTable(
  "personas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    /** Provenance: which pack seeded this card (null = created in-app). */
    packId: uuid("pack_id").references(() => industryPacks.id),
    key: text("key").notNull(),
    /** Display name of the card, e.g. "Megan Mitchell — Marketing Manager". */
    name: text("name").notNull(),
    /** Representative real-world titles, e.g. "VP of Sales, RevOps Lead". */
    roleTitle: text("role_title"),
    /** Which targeting lane this persona buys in (pack config.lanes key). */
    laneKey: text("lane_key"),
    tier: text("tier", { enum: ["primary", "secondary"] }).notNull().default("primary"),
    /** Free-text section header the personas page groups cards under —
     * supplied by the pack or the operator ("B2B buyers", "Merchants" …).
     * Null = ungrouped. Free text, not an enum: what personas group by is
     * vertical vocabulary, and vocabulary belongs to packs, not the engine. */
    grouping: text("grouping"),
    goals: text("goals"),
    challenges: text("challenges"),
    howWeHelp: text("how_we_help"),
    /** The structured buyer-persona card (demographics, KPIs, tools …). */
    profile: jsonb("profile").$type<PersonaProfile>(),
    /** Lowercased title fragments for auto-matching contacts. */
    titleKeywords: jsonb("title_keywords").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("personas_tenant_key_ux").on(t.tenantId, t.key),
    index("personas_tenant_ix").on(t.tenantId),
  ],
);
