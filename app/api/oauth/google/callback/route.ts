import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { google } from "googleapis";
import { db } from "@/db/client";
import { emailConnections } from "@/db/schema";
import { withOwner } from "@/auth/api";
import { encryptCredentials } from "@/adapters/email/crypto";
import {
  oauthClient,
  OAUTH_STATE_COOKIE,
  OAUTH_VERIFIER_COOKIE,
} from "@/adapters/email/gmail-oauth";

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export const GET = withOwner(async (req, auth) => {
  const url = new URL(req.url);
  // A person (never an API client) lands here from Google's redirect, so
  // every failure goes back to the settings page as a readable notice.
  const settingsUrl = (error: string) =>
    NextResponse.redirect(new URL(`/settings/email?error=${error}`, req.url));

  const code = url.searchParams.get("code");
  if (!code) {
    // Google redirects with ?error=access_denied (and no code) when the
    // user cancels the consent screen.
    return settingsUrl(url.searchParams.get("error") ? "oauth_denied" : "oauth_state_mismatch");
  }

  const jar = await cookies();
  const expectedState = jar.get(OAUTH_STATE_COOKIE)?.value;
  const codeVerifier = jar.get(OAUTH_VERIFIER_COOKIE)?.value;
  jar.delete(OAUTH_STATE_COOKIE);
  jar.delete(OAUTH_VERIFIER_COOKIE);

  const returnedState = url.searchParams.get("state");
  if (!expectedState || !returnedState || !safeEqual(expectedState, returnedState)) {
    return settingsUrl("oauth_state_mismatch");
  }
  if (!codeVerifier) {
    return settingsUrl("oauth_state_mismatch");
  }

  const client = oauthClient();
  const { tokens } = await client.getToken({ code, codeVerifier });
  if (!tokens.refresh_token) {
    return settingsUrl("no_refresh_token");
  }
  client.setCredentials(tokens);
  const gmail = google.gmail({ version: "v1", auth: client });
  const profile = await gmail.users.getProfile({ userId: "me" });
  const fromEmail = profile.data.emailAddress;
  if (!fromEmail) {
    return settingsUrl("oauth_denied");
  }

  await db.insert(emailConnections).values({
    tenantId: auth.tenant.id,
    provider: "gmail_oauth",
    fromEmail,
    credentialsEncrypted: encryptCredentials({ refreshToken: tokens.refresh_token }),
  });

  const baseUrl = process.env.APP_BASE_URL ?? "http://localhost:3200";
  return NextResponse.redirect(`${baseUrl}/settings/email?connected=1`);
});
