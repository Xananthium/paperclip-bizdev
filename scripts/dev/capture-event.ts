import "../../src/env";
/**
 * Read a real event page and print what capture makes of it — the same code
 * path the "Read it" button uses, without the browser.
 *
 * Usage: pnpm tsx scripts/dev/capture-event.ts <url> [<url> …]
 */
import { fetchPage } from "../../src/crawler/fetch";
import { captureFromHtml } from "../../src/discovery/event-capture";

async function main() {
  const urls = process.argv.slice(2);
  if (urls.length === 0) throw new Error("give at least one URL");

  for (const url of urls) {
    console.log(`\n=== ${url}`);
    const fetched = await fetchPage(url, { maxAgeMs: 0, withHtml: true });
    if (!fetched.html) {
      console.log(`  no html — status ${fetched.statusCode}, ${fetched.failure ?? "unknown"}`);
      continue;
    }
    const c = captureFromHtml(fetched.html, url);
    console.log(`  via        ${c.via}`);
    console.log(`  name       ${c.name ?? "—"}`);
    console.log(`  dates      ${c.eventDate ?? "—"}${c.endDate ? ` → ${c.endDate}` : ""}`);
    console.log(`  venue      ${c.venue ?? "—"}`);
    console.log(`  place      ${[c.city, c.state].filter(Boolean).join(", ") || "—"}`);
    console.log(`  organizer  ${c.organizer ?? "—"}`);
    console.log(`  email      ${c.contactEmail ?? "—"}`);
    console.log(`  sponsors   ${c.sponsors.length}`);
    for (const s of c.sponsors.slice(0, 25)) {
      console.log(`    - ${s.name}${s.url ? `  →  ${s.url}` : ""}  [${s.via}]`);
    }
    if (c.sponsors.length > 25) console.log(`    … and ${c.sponsors.length - 25} more`);
    for (const w of c.warnings) console.log(`  ! ${w}`);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
