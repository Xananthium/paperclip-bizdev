/** Turn /api/connections failure payloads into a sentence a person can act
 * on. The API returns either zod's flatten() object (400) or raw transport
 * error text (422) — neither is fit to render as-is. Pure, client-safe. */

interface ZodFlatten {
  formErrors?: string[];
  fieldErrors?: Record<string, string[]>;
}

function isZodFlatten(v: unknown): v is ZodFlatten {
  return (
    typeof v === "object" &&
    v !== null &&
    ("fieldErrors" in v || "formErrors" in v)
  );
}

export function describeConnectError(data: unknown): string {
  const fallback = "Failed to connect";
  if (typeof data !== "object" || data === null) return fallback;
  const { error, details } = data as { error?: unknown; details?: unknown };

  if (isZodFlatten(details)) {
    const fields = Object.entries(details.fieldErrors ?? {})
      .filter(([, msgs]) => msgs?.length)
      .map(([field, msgs]) => `${field}: ${msgs[0]}`);
    const all = [...(details.formErrors ?? []), ...fields];
    if (all.length) return all.join(" · ");
  }

  if (typeof details === "string" && details) {
    const raw = details;
    const lower = raw.toLowerCase();
    if (raw.startsWith("IMAP")) {
      // SMTP passed, IMAP didn't — the sending half is fine, so steer the
      // user at the reply-tracking fields specifically.
      if (/auth|login|credentials|535/.test(lower)) {
        return `Sending works, but the IMAP login for reply tracking was rejected — the app password should cover IMAP too; double-check the username. (${raw.slice(0, 120)})`;
      }
      return `Sending works, but the IMAP server for reply tracking couldn't be reached — check the IMAP host (e.g. imap.gmail.com) and port 993, or clear the IMAP fields to connect without reply tracking. (${raw.slice(0, 120)})`;
    }
    if (/etimedout|econnrefused|ehostunreach|enetunreach|greeting never received|connection timeout/.test(lower)) {
      return `Couldn't reach the mail server — the host may be wrong, or this server blocks outbound SMTP (ports 587/465). (${raw.slice(0, 120)})`;
    }
    if (/enotfound|eai_again|dns_failure/.test(lower)) {
      return `That SMTP host couldn't be found — check the hostname. (${raw.slice(0, 120)})`;
    }
    if (/535|invalid login|auth|username and password not accepted|credentials/.test(lower)) {
      return `The provider rejected the username/password — most providers need an app password here, not your normal one. (${raw.slice(0, 120)})`;
    }
    if (/wrong version number|starttls|ssl|tls/.test(lower)) {
      return `TLS mismatch — try port 587 with "TLS from start" off, or 465 with it on. (${raw.slice(0, 120)})`;
    }
    return raw;
  }

  if (typeof error === "string" && error) return error;
  return fallback;
}
