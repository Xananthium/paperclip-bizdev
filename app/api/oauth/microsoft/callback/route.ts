import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { emailConnections } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { encryptCredentials } from "@/adapters/email/crypto";
import { exchangeToken } from "@/adapters/email/microsoft-oauth";

/** Complete the Microsoft consent flow: verify state, swap the code for
 * tokens, derive the mailbox address from Graph, store only the (encrypted)
 * refresh token. Mirrors the Google callback, plus the state check. */
export const GET = withAuth(async (req, auth) => {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  if (!code) {
    return NextResponse.json(
      { error: "missing_code", detail: url.searchParams.get("error_description") ?? undefined },
      { status: 400 },
    );
  }

  const state = url.searchParams.get("state");
  const cookieState = req.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith("ms_oauth_state="))
    ?.split("=")[1];
  if (!state || !cookieState || state !== cookieState) {
    return NextResponse.json({ error: "state_mismatch" }, { status: 400 });
  }

  const tokens = await exchangeToken({ code }).catch((err: Error) => err);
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
  return res;
});
