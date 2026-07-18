/** Gmail OAuth provider (googleapis). Sends via the customer's own Gmail /
 * Google Workspace account so deliverability rides on their established
 * domain. Scopes: gmail.send + gmail.readonly (reply polling).
 * Refresh tokens are stored encrypted per connection. */
import { google } from "googleapis";
import type {
  EmailConnection,
  EmailProvider,
  GmailOauthCredentials,
  InboundReply,
  OutboundMessage,
  SendResult,
} from "./types";
import { decryptCredentials } from "./crypto";

export const GMAIL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
];

export function oauthClient() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not configured");
  }
  const baseUrl = process.env.APP_BASE_URL ?? "http://localhost:3200";
  return new google.auth.OAuth2(
    clientId,
    clientSecret,
    `${baseUrl}/api/oauth/google/callback`,
  );
}

function gmailFor(conn: EmailConnection) {
  const creds = decryptCredentials<GmailOauthCredentials>(conn.credentialsEncrypted);
  const auth = oauthClient();
  auth.setCredentials({ refresh_token: creds.refreshToken });
  return google.gmail({ version: "v1", auth });
}

function toBase64Url(input: string): string {
  return Buffer.from(input, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** RFC 2047 encoded-word for header values containing non-ASCII (em-dashes,
 * accented names…). Without this Gmail renders mojibake like "Ã¢Â€Â”". */
function encodeHeaderWord(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function buildRawMessage(conn: EmailConnection, msg: OutboundMessage): string {
  const boundary = `pc-${Date.now().toString(36)}`;
  const from = conn.fromName
    ? `"${encodeHeaderWord(conn.fromName.replace(/"/g, ""))}" <${conn.fromEmail}>`
    : conn.fromEmail;
  const headers: string[] = [
    `From: ${from}`,
    `To: ${msg.to}`,
    `Subject: ${encodeHeaderWord(msg.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  if (msg.inReplyTo) {
    headers.push(`In-Reply-To: ${msg.inReplyTo}`, `References: ${msg.inReplyTo}`);
  }
  for (const [k, v] of Object.entries(msg.headers ?? {})) {
    headers.push(`${k}: ${v}`);
  }
  const body = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "",
    msg.text,
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "",
    msg.html,
    `--${boundary}--`,
  ].join("\r\n");
  return `${headers.join("\r\n")}\r\n\r\n${body}`;
}

async function testConnection(
  conn: EmailConnection,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const gmail = gmailFor(conn);
    await gmail.users.getProfile({ userId: "me" });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function send(
  conn: EmailConnection,
  msg: OutboundMessage,
): Promise<SendResult> {
  const gmail = gmailFor(conn);
  const res = await gmail.users.messages.send({
    userId: "me",
    requestBody: { raw: toBase64Url(buildRawMessage(conn, msg)) },
  });
  const sentId = res.data.id ?? "";
  // Fetch the assigned Message-ID header for reply matching.
  let messageIdHeader = "";
  if (sentId) {
    const full = await gmail.users.messages.get({
      userId: "me",
      id: sentId,
      format: "metadata",
      metadataHeaders: ["Message-ID"],
    });
    messageIdHeader =
      full.data.payload?.headers?.find(
        (h) => h.name?.toLowerCase() === "message-id",
      )?.value ?? "";
  }
  return {
    providerMessageId: sentId,
    providerThreadId: res.data.threadId ?? undefined,
    messageIdHeader,
  };
}

async function pollReplies(
  conn: EmailConnection,
  since: Date,
): Promise<InboundReply[]> {
  const gmail = gmailFor(conn);
  const afterEpoch = Math.floor(since.getTime() / 1000);
  const list = await gmail.users.messages.list({
    userId: "me",
    q: `in:inbox after:${afterEpoch}`,
    maxResults: 50,
  });
  const replies: InboundReply[] = [];
  for (const m of list.data.messages ?? []) {
    if (!m.id) continue;
    const full = await gmail.users.messages.get({
      userId: "me",
      id: m.id,
      format: "metadata",
      metadataHeaders: ["From", "Subject", "In-Reply-To", "Date"],
    });
    const headers = full.data.payload?.headers ?? [];
    const header = (name: string) =>
      headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ??
      "";
    const inReplyTo = header("In-Reply-To").trim();
    if (!inReplyTo && !full.data.threadId) continue;
    replies.push({
      providerThreadId: full.data.threadId ?? undefined,
      inReplyToMessageId: inReplyTo || undefined,
      from: header("From"),
      subject: header("Subject") || undefined,
      snippet: full.data.snippet ?? "",
      receivedAt: header("Date") ? new Date(header("Date")) : new Date(),
    });
  }
  return replies;
}

export const gmailOauthProvider: EmailProvider = {
  type: "gmail_oauth",
  testConnection,
  send,
  pollReplies,
};
