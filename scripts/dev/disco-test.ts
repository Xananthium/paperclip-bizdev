import "../../src/env";
import { discoverColleges } from "../../src/discovery/nces";
async function main() {
  const pa = await discoverColleges("PA");
  console.log(`PA colleges with websites: ${pa.length}`);
  const w = pa.find((c) => /waynesburg/i.test(c.name));
  console.log("Waynesburg check:", w ?? "not found");
  console.log("sample:", pa.slice(0, 3).map((c) => `${c.name} → ${c.websiteUrl}`));
}
main().catch((e) => { console.error(e); process.exit(1); });
