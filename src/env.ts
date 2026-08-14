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

/** Demo auto-login gate for temporary, unattended customer demo exposure
 * (e.g. a few-hour Cloudflare tunnel) where handing out credentials isn't
 * an option. When DEMO_AUTO_LOGIN_EMAIL is set to a non-empty value,
 * getAuth() (src/auth/session.ts) resolves any request with no valid
 * session cookie to that pre-existing user's membership instead of
 * bouncing to /login — tenant scoping and role checks still apply
 * unchanged, this only skips the password step.
 *
 * Fail closed: unset or empty means completely normal, unmodified auth
 * behavior. This MUST be unset in any real deployment — while it's on,
 * anyone who can reach the app gets that one user's tenant access with no
 * credentials at all. Read fresh on every call (not cached), matching
 * isSendingEnabled above, so it can't go stale in a long-running process
 * and so tests can flip it per-case. */
export function demoAutoLoginEmail(): string | null {
  const value = process.env.DEMO_AUTO_LOGIN_EMAIL;
  return value && value.trim() !== "" ? value : null;
}

/** Whether the Google OAuth mailbox flow can work on this deployment. The
 * settings page uses this to render the "Connect Gmail / Google Workspace"
 * button only when clicking it can succeed — an unconfigured deployment
 * otherwise dead-ends the user at a 501. Presence-only check (the adapter
 * still validates values when the flow runs); read fresh like the gates
 * above. */
export function isGoogleOauthConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

/** Same as isGoogleOauthConfigured, for the Microsoft 365 / Outlook flow. */
export function isMicrosoftOauthConfigured(): boolean {
  return Boolean(process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET);
}
