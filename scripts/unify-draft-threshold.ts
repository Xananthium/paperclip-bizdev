/** One-time migration: collapse the two rival draft gates into one.
 *
 * `draftScoreThreshold` (default 30, Branding page) gated build_summary →
 * draft_email BEFORE `minLeadScoreToDraft` (default 0, Outreach page) ever
 * ran — so the visible, well-designed Outreach slider was inert below 30.
 * The code now reads only `minLeadScoreToDraft`; this script makes each
 * tenant's unified value equal to the strictest bar they were effectively
 * running (max of the two, counting draftScoreThreshold's implicit 30), so
 * no tenant's outreach gets looser or stricter by surprise.
 *
 * Idempotent: re-running after the key is removed changes nothing.
 * Usage: pnpm tsx scripts/unify-draft-threshold.ts
 */
import { db } from "@/db/client";
import { tenants } from "@/db/schema";
import { eq } from "drizzle-orm";
import { normalizeThreshold } from "@/scoring/threshold";

async function main() {
  const rows = await db.select().from(tenants);
  for (const tenant of rows) {
    const settings = tenant.settings as Record<string, unknown>;
    const legacy = settings.draftScoreThreshold;
    const legacyBar = normalizeThreshold(typeof legacy === "number" ? legacy : 30);
    const currentBar = normalizeThreshold(
      typeof settings.minLeadScoreToDraft === "number" ? settings.minLeadScoreToDraft : 0,
    );
    const unified = Math.max(legacyBar, currentBar);

    if (legacy === undefined && currentBar === unified) {
      console.log(`[skip] ${tenant.slug}: already unified at ${currentBar}`);
      continue;
    }

    const { draftScoreThreshold: _dropped, ...rest } = settings;
    await db
      .update(tenants)
      .set({ settings: { ...rest, minLeadScoreToDraft: unified } as typeof tenant.settings })
      .where(eq(tenants.id, tenant.id));
    console.log(
      `[unified] ${tenant.slug}: minLeadScoreToDraft=${unified} (was outreach=${currentBar}, legacy draftScoreThreshold=${String(legacy ?? "unset→30")})`,
    );
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
