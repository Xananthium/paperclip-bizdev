import "../../src/env";
/** Read-only: how many gap schools have a minable athletics host in the
 * links we already stored? Answers "will the athletics tactic have a target"
 * before any crawling happens. */
import { sql } from "../../src/db/client";
import { rankAthleticsHosts } from "../../src/crawler/athletics";

async function main() {
  const slug = process.argv[2] ?? "crm-demo";
  const rows = await sql`
    SELECT s.name, s.crawl_status,
           regexp_replace(regexp_replace(s.website_url,'^https?://',''),'^www\.','') AS host
    FROM schools s JOIN tenants t ON t.id = s.tenant_id
    WHERE t.slug = ${slug} AND s.crawl_status IN ('exhausted','unreachable','blocked')`;

  let hits = 0;
  for (const r of rows) {
    const domain = String(r.host ?? "").replace(/\/.*$/, "");
    if (!domain) continue;
    const pages = await sql`SELECT links FROM pages WHERE domain = ${domain} LIMIT 200`;
    const links: { url: string; label?: string }[] = [];
    for (const p of pages) for (const l of (p.links ?? [])) links.push(l);
    const hosts = rankAthleticsHosts(links, domain);
    if (hosts.length) {
      hits++;
      console.log(`  ${r.name} (${domain}) -> ${hosts.join(", ")}`);
    }
  }
  console.log(`\n${hits} of ${rows.length} gap schools have a minable athletics host`);
  await sql.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
