import "../src/env";
/**
 * Import schools from a CSV. The workhorse discovery source for a real
 * client engagement.
 *
 * Usage:
 *   pnpm import:csv path/to/schools.csv [--tenant dxd-sales] [--type high_school|college] [--run]
 *
 * CSV columns (header row required, extra columns ignored):
 *   name,website,city,state[,type][,nces_id]
 *
 * --run additionally enqueues a discover_schools job so the pipeline starts
 * crawling immediately.
 */
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { db, sql } from "../src/db/client";
import { tenants, schools } from "../src/db/schema";
import { enqueueJob } from "../src/worker/queue";

function parseCsv(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const parseLine = (line: string): string[] => {
    const cells: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          current += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        cells.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current);
    return cells.map((c) => c.trim());
  };
  const headers = parseLine(lines[0]).map((h) => h.toLowerCase());
  return lines.slice(1).map((line) => {
    const cells = parseLine(line);
    const row: Record<string, string> = {};
    headers.forEach((h, i) => (row[h] = cells[i] ?? ""));
    return row;
  });
}

function normalizeUrl(raw: string): string | null {
  if (!raw) return null;
  const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    return new URL(withProto).toString();
  } catch {
    return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const csvPath = args.find((a) => !a.startsWith("--"));
  if (!csvPath) {
    console.error("usage: pnpm import:csv <file.csv> [--tenant slug] [--type high_school|college] [--run]");
    process.exit(1);
  }
  const tenantSlug = args.includes("--tenant")
    ? args[args.indexOf("--tenant") + 1]
    : "dxd-sales";
  const defaultType = args.includes("--type")
    ? (args[args.indexOf("--type") + 1] as "high_school" | "college")
    : "high_school";

  const [tenant] = await db.select().from(tenants).where(eq(tenants.slug, tenantSlug));
  if (!tenant) {
    console.error(`tenant ${tenantSlug} not found (run pnpm db:seed first)`);
    process.exit(1);
  }

  const rows = parseCsv(readFileSync(csvPath, "utf8"));
  let imported = 0;
  for (const row of rows) {
    const name = row.name;
    if (!name) continue;
    const type =
      row.type === "college" || row.type === "high_school" ? row.type : defaultType;
    await db
      .insert(schools)
      .values({
        tenantId: tenant.id,
        name,
        type,
        city: row.city || null,
        state: row.state || null,
        websiteUrl: normalizeUrl(row.website ?? row.website_url ?? ""),
        ncesId: row.nces_id || null,
        source: "csv",
      })
      .onConflictDoNothing();
    imported += 1;
  }
  console.log(`[import:csv] imported ${imported} schools for ${tenantSlug}`);

  if (args.includes("--run")) {
    await enqueueJob(tenant.id, "discover_schools", {}, {
      dedupeKey: `discover_schools:${tenant.id}:${Date.now()}`,
    });
    console.log("[import:csv] pipeline kicked (discover_schools enqueued)");
  }
  await sql.end();
}

main().catch((err) => {
  console.error("[import:csv] failed:", err);
  process.exit(1);
});
