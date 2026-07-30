import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { withAuth } from "@/auth/api";
import { microsoftOauthConfig, MICROSOFT_SCOPES } from "@/adapters/email/microsoft-oauth";

/** Kick off the Microsoft 365 / Outlook consent flow. Mirrors the Google
 * start route, plus a `state` value pinned in an httpOnly cookie — the
 * callback refuses a code that doesn't carry it back (CSRF guard the Google
 * pair predates). */
export const GET = withAuth(async () => {
  let cfg;
  try {
    cfg = microsoftOauthConfig();
  } catch {
    return NextResponse.json({ error: "microsoft_oauth_not_configured" }, { status: 501 });
  }

  const state = randomBytes(16).toString("base64url");
  const url = new URL(cfg.authorizeUrl);
  url.searchParams.set("client_id", cfg.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", cfg.redirectUri);
  url.searchParams.set("response_mode", "query");
  url.searchParams.set("scope", MICROSOFT_SCOPES.join(" "));
  url.searchParams.set("state", state);
  // Force the consent screen so a refresh token is always issued.
  url.searchParams.set("prompt", "consent");

  const res = NextResponse.redirect(url.toString());
  res.cookies.set("ms_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/oauth/microsoft",
    maxAge: 600,
  });
  return res;
});
