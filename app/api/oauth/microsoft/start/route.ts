import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { withOwner } from "@/auth/api";
import { microsoftOauthConfig, MICROSOFT_SCOPES } from "@/adapters/email/microsoft-oauth";

/** Kick off the Microsoft 365 / Outlook consent flow. Mirrors the Google
 * start route: owner-only, `state` CSRF cookie, and PKCE S256 — the
 * callback refuses a code that doesn't carry the state back and the token
 * exchange proves possession of the verifier. */
export const GET = withOwner(async (req) => {
  let cfg;
  try {
    cfg = microsoftOauthConfig();
  } catch {
    // Mirrors the Google start route: the button is hidden when unconfigured,
    // so a direct hit gets sent back to the settings page with a notice.
    return NextResponse.redirect(
      new URL("/settings/email?error=oauth_not_configured", req.url),
    );
  }

  const state = randomBytes(32).toString("base64url");
  const codeVerifier = randomBytes(48).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");

  const url = new URL(cfg.authorizeUrl);
  url.searchParams.set("client_id", cfg.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", cfg.redirectUri);
  url.searchParams.set("response_mode", "query");
  url.searchParams.set("scope", MICROSOFT_SCOPES.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  // Force the consent screen so a refresh token is always issued.
  url.searchParams.set("prompt", "consent");

  const res = NextResponse.redirect(url.toString());
  const cookieOpts = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/api/oauth/microsoft",
    maxAge: 600,
  };
  res.cookies.set("ms_oauth_state", state, cookieOpts);
  res.cookies.set("ms_oauth_verifier", codeVerifier, cookieOpts);
  return res;
});
