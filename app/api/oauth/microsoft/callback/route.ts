import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { emailConnections } from "@/db/schema";
import { withOwner } from "@/auth/api";
import { encryptCredentials } from "@/adapters/email/crypto";
import { exchangeToken } from "@/adapters/email/microsoft-oauth";

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function cookieValue(req: Request, name: string): string | undefined {
  return req.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(`${name}=`))
    ?.split("=")[1];
}

/** Landing page for Microsoft's admin-consent redirect. The admin who
 * clicks Accept on login.microsoftonline.com/…/adminconsent is a customer's
 * M365 admin with no CRM session, so this must render without auth — it
 * only reports what Microsoft already put in the query string and changes
 * no state. */
function adminConsentPage(url: URL): Response {
  const granted = url.searchParams.get("admin_consent")?.toLowerCase() === "true";
  const detail = url.searchParams.get("error_description") ?? url.searchParams.get("error") ?? "";
  const body = granted
    ? `<h1>✅ Approval received</h1>
       <p>The <b>Init CRM Email</b> app is now approved for your organization.
       You can close this tab.</p>
       <p>Next step: the mailbox owner signs in with the
       <b>Connect Microsoft&nbsp;365 / Outlook</b> button in the CRM
       (Settings&nbsp;→&nbsp;Email).</p>`
    : `<h1>Approval not completed</h1>
       <p>Microsoft reported that consent was not granted.</p>
       ${detail ? `<p><code>${detail.replace(/</g, "&lt;").slice(0, 500)}</code></p>` : ""}
       <p>You can simply try the consent link again, or approve the request in the
       Microsoft&nbsp;365 admin center under
       <b>Enterprise applications&nbsp;→&nbsp;Admin consent requests</b>.</p>`;
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><title>Init CRM — app approval</title>
     <style>body{font:16px/1.6 -apple-system,"Helvetica Neue",Arial,sans-serif;color:#1a1a2e;
     max-width:38em;margin:12vh auto;padding:0 24px}h1{font-size:1.4em}code{font-size:.85em;
     color:#7a2d2d;word-break:break-all}</style></head><body>${body}</body></html>`,
    { status: granted ? 200 : 400, headers: { "Content-Type": "text/html; charset=utf-8" } },
  );
}

/** Complete the Microsoft consent flow: verify state (timing-safe), swap
 * the code + PKCE verifier for tokens, derive the mailbox address from
 * Graph, store only the (encrypted) refresh token. Mirrors the Google
 * callback. */
const completeOauth = withOwner(async (req, auth) => {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  if (!code) {
    return NextResponse.json(
      { error: "missing_code", detail: url.searchParams.get("error_description") ?? undefined },
      { status: 400 },
    );
  }

  const state = url.searchParams.get("state");
  const cookieState = cookieValue(req, "ms_oauth_state");
  if (!state || !cookieState || !safeEqual(state, cookieState)) {
    return NextResponse.json({ error: "state_mismatch" }, { status: 400 });
  }
  const codeVerifier = cookieValue(req, "ms_oauth_verifier");
  if (!codeVerifier) {
    return NextResponse.json({ error: "oauth_flow_expired" }, { status: 403 });
  }

  const tokens = await exchangeToken({ code, codeVerifier }).catch((err: Error) => err);
  if (tokens instanceof Error) {
    return NextResponse.json({ error: "token_exchange_failed", detail: tokens.message }, { status: 422 });
  }
  if (!tokens.refresh_token) {
    return NextResponse.json(
      { error: "no_refresh_token", hint: "offline_access scope missing or consent not granted" },
      { status: 422 },
    );
  }

  const meRes = await fetch("https://graph.microsoft.com/v1.0/me", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const me = (await meRes.json().catch(() => ({}))) as {
    mail?: string;
    userPrincipalName?: string;
    displayName?: string;
  };
  const fromEmail = me.mail ?? me.userPrincipalName;
  if (!meRes.ok || !fromEmail) {
    return NextResponse.json({ error: "no_profile_email" }, { status: 422 });
  }

  await db.insert(emailConnections).values({
    tenantId: auth.tenant.id,
    provider: "microsoft_oauth",
    fromEmail,
    fromName: me.displayName ?? null,
    credentialsEncrypted: encryptCredentials({ refreshToken: tokens.refresh_token }),
  });

  const baseUrl = process.env.APP_BASE_URL ?? "http://localhost:3200";
  const res = NextResponse.redirect(`${baseUrl}/settings/email?connected=1`);
  res.cookies.set("ms_oauth_state", "", { path: "/api/oauth/microsoft", maxAge: 0 });
  res.cookies.set("ms_oauth_verifier", "", { path: "/api/oauth/microsoft", maxAge: 0 });
  return res;
});

export async function GET(
  req: Request,
  ctx: { params: Promise<Record<string, string>> },
): Promise<Response> {
  const url = new URL(req.url);
  // Admin-consent redirects carry admin_consent (and never a code); the
  // per-user OAuth flow always carries a code. Route on that distinction so
  // the admin lands on a human page instead of a 401.
  if (url.searchParams.has("admin_consent") && !url.searchParams.has("code")) {
    return adminConsentPage(url);
  }
  return completeOauth(req, ctx);
}
