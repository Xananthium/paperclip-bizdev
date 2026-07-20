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

/** Outbound-email kill switch for customer demo instances exposed on the
 * internet. Fail closed: sending is enabled ONLY when SENDING_ENABLED is
 * exactly the string "true". Unset, empty, "1", "TRUE", or any typo all
 * block. Read fresh on every call (not cached) so it can't go stale within
 * a long-running worker process and so tests can flip it per-case. Shared
 * by the send-email pipeline step and the approvals UI so both read the
 * same gate. */
export function isSendingEnabled(): boolean {
  return process.env.SENDING_ENABLED === "true";
}
