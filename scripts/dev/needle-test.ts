import "../../src/env";
import { enrichmentToolSpecs } from "../../src/pipeline/tools";
import { needleAdapter } from "../../src/adapters/ai/needle";

async function main() {
  const q = process.argv[2] ?? "find staff contact emails for Washington College (Fixture)";
  const started = Date.now();
  const result = await needleAdapter.routeTools(q, enrichmentToolSpecs);
  console.log(JSON.stringify(result), `${Date.now() - started}ms`);
}
main();
