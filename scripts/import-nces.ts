import "../src/env";
/**
 * Import schools from NCES bulk data files (free federal directories):
 *  - Public schools: CCD "Directory" flat file (https://nces.ed.gov/ccd/files.asp)
 *  - Colleges: IPEDS "HD" institutional characteristics file (https://nces.ed.gov/ipeds/use-the-data)
 *
 * Download the CSV yourself (they're large), then:
 *   pnpm import:nces path/to/ccd_directory.csv --kind ccd [--state TX] [--tenant dxd-sales]
 *   pnpm import:nces path/to/hd2023.csv --kind ipeds [--state TX]
 *
 * Column mapping (case-insensitive; NCES names vary by year):
 *   ccd:   SCH_NAME, LCITY, LSTATE / STATENAME, WEBSITE, NCESSCH
 *   ipeds: INSTNM, CITY, STABBR, WEBADDR, UNITID
 * Note: NCES website fields are often stale — expect unreachable domains;
 * the pipeline marks those and moves on.
 */
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { eq } from "drizzle-orm";
import { db, sql } from "../src/db/client";
import { tenants, schools } from "../src/db/schema";

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') inQuotes = false;
      else current += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      cells.push(current);
      current = "";
    } else current += ch;
  }
  cells.push(current);
  return cells.map((c) => c.trim());
}

function normalizeUrl(raw: string): string | null {
  if (!raw || raw === "†" || raw === "‡") return null;
  const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    return new URL(withProto).toString();
  } catch {
    return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const filePath = args.find((a) => !a.startsWith("--"));
  const kind = args.includes("--kind") ? args[args.indexOf("--kind") + 1] : null;
  if (!filePath || (kind !== "ccd" && kind !== "ipeds")) {
    console.error("usage: pnpm import:nces <file.csv> --kind ccd|ipeds [--state XX] [--tenant slug]");
    process.exit(1);
  }
  /** Accepts one code or a comma-separated list ("--state IL,IN,IA"), so a
   * whole sales territory imports in one pass instead of twelve. */
  const stateFilter = args.includes("--state")
    ? new Set(
        args[args.indexOf("--state") + 1]
          .toUpperCase()
          .split(",")
          .map((code) => code.trim())
          .filter(Boolean),
      )
    : null;
  const tenantSlug = args.includes("--tenant")
    ? args[args.indexOf("--tenant") + 1]
    : "dxd-sales";

  const [tenant] = await db.select().from(tenants).where(eq(tenants.slug, tenantSlug));
  if (!tenant) {
    console.error(`tenant ${tenantSlug} not found`);
    process.exit(1);
  }

  const cols =
    kind === "ccd"
      ? { name: ["sch_name"], city: ["lcity", "mcity"], state: ["lstate", "statename"], website: ["website"], id: ["ncessch"] }
      : { name: ["instnm"], city: ["city"], state: ["stabbr"], website: ["webaddr"], id: ["unitid"] };
  const type = kind === "ccd" ? ("high_school" as const) : ("college" as const);

  let headers: string[] | null = null;
  let imported = 0;
  let skipped = 0;

  const rl = createInterface({
    input: createReadStream(filePath),
    crlfDelay: Infinity,
  });
  const pick = (row: Record<string, string>, keys: string[]) => {
    for (const key of keys) {
      if (row[key]) return row[key];
    }
    return "";
  };

  for await (const line of rl) {
    if (!line.trim()) continue;
    if (!headers) {
      headers = splitCsvLine(line).map((h) => h.toLowerCase());
      continue;
    }
    const cells = splitCsvLine(line);
    const row: Record<string, string> = {};
    headers.forEach((h, i) => (row[h] = cells[i] ?? ""));

    const state = pick(row, cols.state).toUpperCase();
    if (stateFilter && !stateFilter.has(state)) {
      skipped++;
      continue;
    }
    const name = pick(row, cols.name);
    if (!name) continue;

    await db
      .insert(schools)
      .values({
        tenantId: tenant.id,
        name,
        type,
        city: pick(row, cols.city) || null,
        state: state || null,
        websiteUrl: normalizeUrl(pick(row, cols.website)),
        ncesId: pick(row, cols.id) || null,
        source: "nces",
      })
      .onConflictDoNothing();
    imported++;
    if (imported % 500 === 0) console.log(`[import:nces] ${imported}…`);
  }

  console.log(`[import:nces] imported ${imported}, filtered out ${skipped}`);
  await sql.end();
}

main().catch((err) => {
  console.error("[import:nces] failed:", err);
  process.exit(1);
});
