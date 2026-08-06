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
  const code = url.searchParams.get("code");
  if (!code) {
    return NextResponse.json({ error: "missing_code" }, { status: 400 });
  }

  const jar = await cookies();
  const expectedState = jar.get(OAUTH_STATE_COOKIE)?.value;
  const codeVerifier = jar.get(OAUTH_VERIFIER_COOKIE)?.value;
  jar.delete(OAUTH_STATE_COOKIE);
  jar.delete(OAUTH_VERIFIER_COOKIE);

  const returnedState = url.searchParams.get("state");
  if (!expectedState || !returnedState || !safeEqual(expectedState, returnedState)) {
    return NextResponse.json({ error: "oauth_state_mismatch" }, { status: 403 });
  }
  if (!codeVerifier) {
    return NextResponse.json({ error: "oauth_flow_expired" }, { status: 403 });
  }

  const client = oauthClient();
  const { tokens } = await client.getToken({ code, codeVerifier });
  if (!tokens.refresh_token) {
    return NextResponse.json(
      { error: "no_refresh_token", hint: "Revoke prior access and retry with consent" },
      { status: 422 },
    );
  }
  client.setCredentials(tokens);
  const gmail = google.gmail({ version: "v1", auth: client });
  const profile = await gmail.users.getProfile({ userId: "me" });
  const fromEmail = profile.data.emailAddress;
  if (!fromEmail) {
    return NextResponse.json({ error: "no_profile_email" }, { status: 422 });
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
