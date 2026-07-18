import "../../src/env";
// Ad-hoc dev query runner: pnpm tsx scripts/dev/query.ts "SELECT ..."
import { sql } from "../../src/db/client";
async function main() {
  const q = process.argv[2];
  if (!q) { console.error("usage: tsx scripts/dev/query.ts '<sql>'"); process.exit(1); }
  const rows = await sql.unsafe(q);
  console.log(JSON.stringify(rows, null, 1));
  await sql.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
