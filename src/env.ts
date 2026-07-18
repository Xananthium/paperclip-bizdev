/** Load .env for non-Next processes (worker, scripts). Next.js loads .env
 * itself; this is a no-op there. Import FIRST in every entrypoint. */
import { existsSync } from "node:fs";
import path from "node:path";

const envPath = path.join(process.cwd(), ".env");
try {
  if (existsSync(envPath)) process.loadEnvFile(envPath);
} catch {
  // best effort — explicit env vars still win
}
