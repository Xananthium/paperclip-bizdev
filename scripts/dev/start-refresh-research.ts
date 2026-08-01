/** Bootstrap the nightly research-refresh chain for one tenant.
 *
 * Only the FIRST link needs enqueuing by hand — every run schedules its own
 * successor. Nothing auto-starts on import, so a tenant opts in by having
 * this run once against them.
 *
 *   pnpm tsx scripts/dev/start-refresh-research.ts [tenant-slug] [--now]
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
import { jobs, tenants } from "../../src/db/schema";
import { nextDailyRun, resolveTimeZone } from "../../src/pipeline/steps/daily-discovery";
import {
  enqueueRefreshResearch,
  refreshResearchDedupeKey,
} from "../../src/pipeline/steps/refresh-research";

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
  let slot = startNow ? new Date() : nextDailyRun(new Date(), timeZone);

  // A key that already exists (e.g. today's link already ran as `done`)
  // would make this enqueue a silent onConflictDoNothing no-op and the
  // chain would stay dead — advance day by day until the key is free.
  for (let hops = 0; hops < 3; hops += 1) {
    const key = refreshResearchDedupeKey(tenant.id, slot, timeZone);
    const [existing] = await db.select({ status: jobs.status }).from(jobs).where(eq(jobs.dedupeKey, key));
    if (!existing) break;
    if (existing.status === "pending" || existing.status === "running") {
      console.log(`  chain already alive (${existing.status} job holds ${key}) — nothing to do.`);
      await sql.end();
      return;
    }
    console.log(`  ${key} already used (${existing.status}) — advancing a day.`);
    slot = nextDailyRun(slot, timeZone);
  }

  await enqueueRefreshResearch(tenant.id, slot, timeZone);

  console.log(`[refresh-research] tenant ${tenant.name} (${slug})`);
  console.log(`  timezone:   ${timeZone}${tenant.settings?.timezone ? "" : " (default — settings.timezone unset)"}`);
  console.log(`  first run:  ${slot.toISOString()}`);
  console.log(`  dedupe key: ${refreshResearchDedupeKey(tenant.id, slot, timeZone)}`);
  console.log("  the worker will pick it up and reschedule itself nightly from there.");

  await sql.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
