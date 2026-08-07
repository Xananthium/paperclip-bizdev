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
} from "./schema";
import { hashPassword } from "../auth/password";

interface PackFile {
  key: string;
  name: string;
  version: number;
  config: Record<string, unknown>;
  signals: {
    key: string;
    label: string;
    defaultWeight: number;
    patterns: Record<string, unknown>;
  }[];
  templates: {
    key: string;
    requiredSlots: string[];
    subjectTemplate: string;
    bodyTemplate: string;
  }[];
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

  for (const s of packFile.signals) {
    const existing = await db
      .select({ id: signalDefs.id })
      .from(signalDefs)
      .where(and(eq(signalDefs.packId, pack.id), eq(signalDefs.key, s.key)));
    if (existing.length === 0) {
      await db.insert(signalDefs).values({
        packId: pack.id,
        key: s.key,
        label: s.label,
        patterns: s.patterns,
        defaultWeight: s.defaultWeight,
      });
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
          isNull(emailTemplates.tenantId),
        ),
      );
    if (!existing) {
      await db.insert(emailTemplates).values({
        packId: pack.id,
        key: t.key,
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

  // --- first tenant + owner ---
  let [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.slug, "dxd-sales"));
  if (!tenant) {
    [tenant] = await db
      .insert(tenants)
      .values({
        slug: "dxd-sales",
        name: "DXD Sales",
        branding: { productName: "Paperclip" },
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
  }

  const ownerEmail = "owner@dxd-sales.local";
  let [owner] = await db.select().from(users).where(eq(users.email, ownerEmail));
  if (!owner) {
    const password = randomBytes(9).toString("base64url");
    [owner] = await db
      .insert(users)
      .values({
        email: ownerEmail,
        name: "Mal",
        passwordHash: await hashPassword(password),
      })
      .returning();
    await db
      .insert(memberships)
      .values({ userId: owner.id, tenantId: tenant.id, role: "owner" });
    console.log(`[seed] created owner user:`);
    console.log(`  email:    ${ownerEmail}`);
    console.log(`  password: ${password}`);
  }

  console.log("[seed] done");
  await sql.end();
}

main().catch((err) => {
  console.error("[seed] failed:", err);
  process.exit(1);
});
