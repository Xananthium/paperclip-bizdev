import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { withOwner } from "@/auth/api";
import {
  oauthClient,
  GMAIL_SCOPES,
  OAUTH_STATE_COOKIE,
  OAUTH_VERIFIER_COOKIE,
  OAUTH_FLOW_TTL_MS,
} from "@/adapters/email/gmail-oauth";

export const GET = withOwner(async (req) => {
  let client;
  try {
    client = oauthClient();
  } catch {
    // The settings page hides this button when unconfigured; anyone landing
    // here anyway (stale tab, direct URL) gets a readable page, not raw JSON.
    return NextResponse.redirect(
      new URL("/settings/email?error=oauth_not_configured", req.url),
    );
  }

  const state = randomBytes(32).toString("base64url");
  const codeVerifier = randomBytes(48).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");

  const jar = await cookies();
  const cookieOpts = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: new Date(Date.now() + OAUTH_FLOW_TTL_MS),
  };
  jar.set(OAUTH_STATE_COOKIE, state, cookieOpts);
  jar.set(OAUTH_VERIFIER_COOKIE, codeVerifier, cookieOpts);

  const url = client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: GMAIL_SCOPES,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  } as Parameters<typeof client.generateAuthUrl>[0]);
  return NextResponse.redirect(url);
});
