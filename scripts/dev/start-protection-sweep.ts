/** Bootstrap the nightly protected-accounts sweep chain for one tenant.
 *
 * Only the FIRST link needs enqueuing by hand — every run schedules its own
 * successor. Nothing auto-starts on import, so a tenant opts in by having
 * this run once against them.
 *
 *   pnpm tsx scripts/dev/start-protection-sweep.ts [tenant-slug] [--now]
 *
 *   --now   run the first sweep immediately instead of waiting for the
 *           next 06:00 local (the chain still lands on 06:00 after that)
 *
 * Re-running is harmless: the slot's dedupe key already exists, so a second
 * bootstrap for the same slot is a silent no-op rather than a second chain.
 */
import "../../src/env";
import { eq } from "drizzle-orm";
import { db, sql } from "../../src/db/client";
import { tenants } from "../../src/db/schema";
import { nextDailyRun, resolveTimeZone } from "../../src/pipeline/steps/daily-discovery";
import {
  enqueueProtectionSweep,
  protectionSweepDedupeKey,
} from "../../src/pipeline/steps/protection-sweep";

async function main() {
  const args = process.argv.slice(2);
  const slug = args.find((a) => !a.startsWith("--")) ?? "crm-demo";
  const startNow = args.includes("--now");

  const [tenant] = await db.select().from(tenants).where(eq(tenants.slug, slug));
  if (!tenant) {
    console.error(`no tenant with slug "${slug}"`);
    process.exit(1);
  }

  const timeZone = resolveTimeZone(tenant.settings?.timezone);
  const slot = startNow ? new Date() : nextDailyRun(new Date(), timeZone);

  await enqueueProtectionSweep(tenant.id, slot, timeZone);

  console.log(`[protection-sweep] tenant ${tenant.name} (${slug})`);
  console.log(`  timezone:   ${timeZone}${tenant.settings?.timezone ? "" : " (default — settings.timezone unset)"}`);
  console.log(`  first run:  ${slot.toISOString()}`);
  console.log(`  dedupe key: ${protectionSweepDedupeKey(tenant.id, slot, timeZone)}`);
  console.log("  the worker will pick it up and reschedule itself nightly from there.");

  await sql.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
