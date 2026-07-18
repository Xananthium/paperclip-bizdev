import { NextResponse } from "next/server";
import { google } from "googleapis";
import { db } from "@/db/client";
import { emailConnections } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { encryptCredentials } from "@/adapters/email/crypto";
import { oauthClient } from "@/adapters/email/gmail-oauth";

export const GET = withAuth(async (req, auth) => {
  const code = new URL(req.url).searchParams.get("code");
  if (!code) {
    return NextResponse.json({ error: "missing_code" }, { status: 400 });
  }
  const client = oauthClient();
  const { tokens } = await client.getToken(code);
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
