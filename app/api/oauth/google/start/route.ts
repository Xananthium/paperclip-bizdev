import { NextResponse } from "next/server";
import { withAuth } from "@/auth/api";
import { oauthClient, GMAIL_SCOPES } from "@/adapters/email/gmail-oauth";

export const GET = withAuth(async () => {
  let client;
  try {
    client = oauthClient();
  } catch {
    return NextResponse.json(
      { error: "google_oauth_not_configured" },
      { status: 501 },
    );
  }
  const url = client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: GMAIL_SCOPES,
  });
  return NextResponse.redirect(url);
});
