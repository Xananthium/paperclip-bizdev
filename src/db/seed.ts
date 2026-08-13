import "../env";
/**
 * Idempotent seed: global esports-simracing industry pack (signals +
 * templates) and a first tenant + owner user. Prints the owner password
 * on first creation only.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { eq, and, isNull } from "drizzle-orm";
import { db, sql } from "./client";
import {
  tenants,
  users,
  memberships,
  industryPacks,
  signalDefs,
  emailTemplates,
  type SignalBucket,
} from "./schema";
import { hashPassword } from "../auth/password";

interface PackFile {
  key: string;
  name: string;
  version: number;
  config: Record<string, unknown>;
  /** Buyer personas seeded insert-if-missing (tenant edits always win). */
  personas?: {
    key: string;
    name: string;
    roleTitle?: string;
    laneKey?: string;
    tier?: "primary" | "secondary";
    grouping?: string;
    goals?: string;
    challenges?: string;
    howWeHelp?: string;
    profile?: import("./schema/personas").PersonaProfile;
    titleKeywords?: string[];
  }[];
  signals: {
    key: string;
    label: string;
    defaultWeight: number;
    patterns: Record<string, unknown>;
    /** Optional pack-driven scoring. `strength` is a shorthand hand-authors
     * can use; explicit bucket/halfLifeDays/readiness override it. When none
     * are present the signal falls back to the hardcoded catalog (so the
     * esports pack is unchanged). */
    strength?: SignalStrength;
    bucket?: SignalBucket;
    halfLifeDays?: number;
    readiness?: "full" | "partial";
    evidencePhrase?: string;
    evidencePhrases?: string[];
  }[];
  templates: {
    key: string;
    /** Interchangeable wording of the same key; routing picks per lead. */
    variant?: number;
    requiredSlots: string[];
    subjectTemplate: string;
    bodyTemplate: string;
  }[];
}

type SignalStrength = "strong" | "trigger" | "weak";

/** Maps a simple strength choice onto the existing bucket model (caps
 * unchanged). Single source of truth for hand-authored packs. */
const STRENGTH_TO_SCORING: Record<
  SignalStrength,
  { bucket: SignalBucket; weight: number; halfLifeDays: number; readiness: "full" | "partial" | null }
> = {
  strong: { bucket: "FIRST_PARTY_DEMAND", weight: 15, halfLifeDays: 30, readiness: "full" },
  trigger: { bucket: "PUBLIC_TRIGGER", weight: 12, halfLifeDays: 45, readiness: "partial" },
  weak: { bucket: "LICENSED_ACCOUNT_INTENT", weight: 5, halfLifeDays: 21, readiness: null },
};

/** Resolve a signal's scoring fields: explicit > strength shorthand > null
 * (null bucket = catalog fallback in the scoring engine). */
function resolveScoring(s: PackFile["signals"][number]): {
  bucket: SignalBucket | null;
  weight: number;
  halfLifeDays: number | null;
  readiness: "full" | "partial" | null;
} {
  const base = s.strength ? STRENGTH_TO_SCORING[s.strength] : null;
  const bucket = s.bucket ?? base?.bucket ?? null;
  return {
    bucket,
    weight: bucket ? (s.defaultWeight || base?.weight || 0) : s.defaultWeight,
    halfLifeDays: s.halfLifeDays ?? base?.halfLifeDays ?? null,
    readiness: s.readiness ?? base?.readiness ?? null,
  };
}

async function main() {
  // Each instance runs one vertical: PACK_KEY selects the pack (default stays
  // esports-simracing so the live deployment needs no env change). PACKS_DIR
  // lets a bundle mount a custom pack without rebuilding the image.
  const PACK_KEY = process.env.PACK_KEY ?? "esports-simracing";
  const PACKS_DIR = process.env.PACKS_DIR ?? path.join(process.cwd(), "src/db/seed/packs");
  const packFile = JSON.parse(
    readFileSync(path.join(PACKS_DIR, `${PACK_KEY}.json`), "utf8"),
  ) as PackFile;

  // --- global pack ---
  let [pack] = await db
    .select()
    .from(industryPacks)
    .where(eq(industryPacks.key, packFile.key));
  if (!pack) {
    [pack] = await db
      .insert(industryPacks)
      .values({
        key: packFile.key,
        name: packFile.name,
        version: packFile.version,
        config: packFile.config,
      })
      .returning();
    console.log(`[seed] created pack ${pack.key}`);
  }
  let versionBumped = false;
  if (pack.version !== packFile.version) {
    // A version bump in the pack file is the author saying "existing installs
    // must pick this up" — config is replaced wholesale (it is pack-authored
    // truth; tenant overrides live in tenants.settings, never in here).
    [pack] = await db
      .update(industryPacks)
      .set({ name: packFile.name, version: packFile.version, config: packFile.config })
      .where(eq(industryPacks.id, pack.id))
      .returning();
    versionBumped = true;
    console.log(`[seed] updated pack ${pack.key} to version ${pack.version}`);
  }

  for (const s of packFile.signals) {
    const existing = await db
      .select({ id: signalDefs.id })
      .from(signalDefs)
      .where(and(eq(signalDefs.packId, pack.id), eq(signalDefs.key, s.key)));
    if (existing.length === 0) {
      const scoring = resolveScoring(s);
      await db.insert(signalDefs).values({
        packId: pack.id,
        key: s.key,
        label: s.label,
        patterns: s.patterns,
        defaultWeight: scoring.weight,
        bucket: scoring.bucket,
        halfLifeDays: scoring.halfLifeDays,
        readiness: scoring.readiness,
        evidencePhrase: s.evidencePhrase ?? null,
        evidencePhrases: s.evidencePhrases ?? null,
      });
    } else if (versionBumped) {
      // A version bump means the pack author changed the criteria themselves —
      // existing defs get the full refresh an insert would write. Detected
      // signals keep their def FK, so refreshed weights apply to existing
      // evidence on the next rescore: pack data is truth.
      const scoring = resolveScoring(s);
      await db
        .update(signalDefs)
        .set({
          label: s.label,
          patterns: s.patterns,
          defaultWeight: scoring.weight,
          bucket: scoring.bucket,
          halfLifeDays: scoring.halfLifeDays,
          readiness: scoring.readiness,
          evidencePhrase: s.evidencePhrase ?? null,
          evidencePhrases: s.evidencePhrases ?? null,
        })
        .where(eq(signalDefs.id, existing[0].id));
      console.log(`[seed] refreshed signal ${s.key}`);
    } else if (s.evidencePhrase || s.evidencePhrases) {
      // Existing installs pick up newly authored phrases on re-seed
      // (additive, never clears a phrase already in the DB).
      await db
        .update(signalDefs)
        .set({
          ...(s.evidencePhrase ? { evidencePhrase: s.evidencePhrase } : {}),
          ...(s.evidencePhrases ? { evidencePhrases: s.evidencePhrases } : {}),
        })
        .where(eq(signalDefs.id, existing[0].id));
    }
  }

  for (const t of packFile.templates) {
    const [existing] = await db
      .select({
        id: emailTemplates.id,
        subjectTemplate: emailTemplates.subjectTemplate,
        bodyTemplate: emailTemplates.bodyTemplate,
        requiredSlots: emailTemplates.requiredSlots,
      })
      .from(emailTemplates)
      .where(
        and(
          eq(emailTemplates.packId, pack.id),
          eq(emailTemplates.key, t.key),
          eq(emailTemplates.variant, t.variant ?? 0),
          isNull(emailTemplates.tenantId),
        ),
      );
    if (!existing) {
      await db.insert(emailTemplates).values({
        packId: pack.id,
        key: t.key,
        variant: t.variant ?? 0,
        subjectTemplate: t.subjectTemplate,
        bodyTemplate: t.bodyTemplate,
        requiredSlots: t.requiredSlots,
      });
    } else if (
      // Stock (global) template rows are the pack's source of truth — sync
      // them forward when the pack file changes so a fix here (e.g. a slot
      // rename) actually reaches already-seeded databases, not just fresh
      // ones. Tenant-scoped overrides are never touched.
      existing.subjectTemplate !== t.subjectTemplate ||
      existing.bodyTemplate !== t.bodyTemplate ||
      JSON.stringify(existing.requiredSlots) !== JSON.stringify(t.requiredSlots)
    ) {
      await db
        .update(emailTemplates)
        .set({
          subjectTemplate: t.subjectTemplate,
          bodyTemplate: t.bodyTemplate,
          requiredSlots: t.requiredSlots,
        })
        .where(eq(emailTemplates.id, existing.id));
      console.log(`[seed] updated stock template ${t.key}`);
    }
  }

  // --- first tenant + owner (env-driven for white-label bundles) ---
  // Unset env = today's dxd-sales defaults exactly; a Docker bundle sets
  // these per customer so the SAME image is every instance.
  const TENANT_SLUG = process.env.TENANT_SLUG ?? "dxd-sales";
  const TENANT_NAME = process.env.TENANT_NAME ?? "DXD Sales";
  const PRODUCT_NAME = process.env.NEXT_PUBLIC_PRODUCT_NAME ?? "Paperclip";
  const PRIMARY_COLOR = process.env.BRAND_PRIMARY_COLOR;
  const SECONDARY_COLOR = process.env.BRAND_SECONDARY_COLOR;
  const LOGO = process.env.BRAND_LOGO; // data: URI or URL; optional
  let [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.slug, TENANT_SLUG));
  if (!tenant) {
    [tenant] = await db
      .insert(tenants)
      .values({
        slug: TENANT_SLUG,
        name: TENANT_NAME,
        branding: {
          productName: PRODUCT_NAME,
          ...(PRIMARY_COLOR ? { primaryColor: PRIMARY_COLOR } : {}),
          ...(LOGO ? { logoUrl: LOGO } : {}),
          ...(PRIMARY_COLOR || SECONDARY_COLOR
            ? {
                theme: {
                  ...(PRIMARY_COLOR ? { primary: PRIMARY_COLOR } : {}),
                  ...(SECONDARY_COLOR ? { secondary: SECONDARY_COLOR } : {}),
                },
              }
            : {}),
        },
        settings: {
          dailySendCap: 25,
          minLeadScoreToDraft: 30,
          routingAdapter: "needle",
          // Pack-authored buyer map → scoring recognizes the vertical's own
          // decision-maker titles (unset = the built-in defaults).
          ...((packFile.config as { decisionTitleKeywords?: string[] })
            .decisionTitleKeywords?.length
            ? {
                decisionTitleKeywords: (
                  packFile.config as { decisionTitleKeywords: string[] }
                ).decisionTitleKeywords,
              }
            : {}),
        },
      })
      .returning();
    console.log(`[seed] created tenant ${tenant.slug}`);
  } else if (versionBumped) {
    // The pack-authored buyer map is this field's single source of truth (no
    // Settings UI edits it), so a pack version bump carries new titles to
    // existing installs. Every other setting is a tenant customization and
    // stays untouched.
    const packTitles = (packFile.config as { decisionTitleKeywords?: string[] })
      .decisionTitleKeywords;
    if (packTitles?.length) {
      [tenant] = await db
        .update(tenants)
        .set({ settings: { ...tenant.settings, decisionTitleKeywords: packTitles } })
        .where(eq(tenants.id, tenant.id))
        .returning();
      console.log(`[seed] refreshed tenant decisionTitleKeywords from pack`);
    }
  }

  const ownerEmail = process.env.OWNER_EMAIL ?? "owner@dxd-sales.local";
  let [owner] = await db.select().from(users).where(eq(users.email, ownerEmail));
  if (!owner) {
    // OWNER_PASSWORD lets a generated bundle set a known credential (written
    // into the customer's .env + RUN-ME) instead of burying a random one in
    // docker logs. Absent → random, printed once.
    const password = process.env.OWNER_PASSWORD || randomBytes(9).toString("base64url");
    [owner] = await db
      .insert(users)
      .values({
        email: ownerEmail,
        name: process.env.OWNER_NAME || "Mal",
        passwordHash: await hashPassword(password),
      })
      .returning();
    await db
      .insert(memberships)
      .values({ userId: owner.id, tenantId: tenant.id, role: "owner" });
    console.log(`[seed] created owner user:`);
    console.log(`  email:    ${ownerEmail}`);
    if (process.env.OWNER_PASSWORD) {
      console.log(`  password: (from OWNER_PASSWORD env)`);
    } else {
      console.log(`  password: ${password}`);
    }
  }

  // Buyer personas: insert-if-missing ONLY (a tenant's in-app edits always
  // win over later pack versions), then a one-shot backfill so contacts that
  // predate the personas get matched. Packs without a `personas` key skip
  // this entirely — no inserts, no backfill, no log lines.
  if (packFile.personas?.length) {
    const { personas } = await import("./schema");
    let seeded = 0;
    for (const p of packFile.personas) {
      const inserted = await db
        .insert(personas)
        .values({
          tenantId: tenant.id,
          packId: pack.id,
          key: p.key,
          name: p.name,
          roleTitle: p.roleTitle ?? null,
          laneKey: p.laneKey ?? null,
          tier: p.tier ?? "primary",
          grouping: p.grouping ?? null,
          goals: p.goals ?? null,
          challenges: p.challenges ?? null,
          howWeHelp: p.howWeHelp ?? null,
          profile: p.profile ?? null,
          titleKeywords: p.titleKeywords ?? [],
        })
        .onConflictDoNothing()
        .returning({ id: personas.id });
      seeded += inserted.length;
    }
    if (seeded > 0) console.log(`[seed] seeded ${seeded} persona(s)`);
    const { assignPersonasWhereEmpty } = await import("../personas/assign");
    const assigned = await assignPersonasWhereEmpty(tenant.id);
    if (assigned > 0) console.log(`[seed] matched ${assigned} contact(s) to personas`);
  }

  console.log("[seed] done");
  await sql.end();
}

main().catch((err) => {
  console.error("[seed] failed:", err);
  process.exit(1);
});
