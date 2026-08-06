/** Microsoft 365 / Outlook OAuth provider (Graph REST, no SDK dependency).
 * Sends via the customer's own mailbox so deliverability rides on their
 * domain, exactly like the Gmail provider.
 *
 * Two Microsoft-specific decisions worth knowing:
 *
 * 1. We send RAW MIME through `POST /me/sendMail`, not the JSON message
 *    shape. Graph's JSON path rejects any custom internetMessageHeader that
 *    doesn't start with "x-" — which would silently strip List-Unsubscribe
 *    and List-Unsubscribe-Post, the headers that keep cold outreach
 *    CAN-SPAM-clean and out of spam folders. MIME keeps full header control
 *    AND lets us mint our own Message-ID, so reply matching never depends on
 *    a lookup succeeding.
 *
 * 2. Microsoft ROTATES refresh tokens. Every token refresh may return a new
 *    one, and the old one eventually dies. The adapter writes the rotated
 *    token back to the connection row — skipping that write is a connection
 *    that mysteriously needs re-auth in ~90 days. This is the one place an
 *    email adapter touches the database, and this comment is the apology.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { emailConnections } from "@/db/schema";
import type {
  EmailConnection,
  EmailProvider,
  InboundReply,
  MicrosoftOauthCredentials,
  OutboundMessage,
  SendResult,
} from "./types";
import { decryptCredentials, encryptCredentials } from "./crypto";
import { buildRawMessage } from "./mime";

const GRAPH = "https://graph.microsoft.com/v1.0";

export const MICROSOFT_SCOPES = [
  "https://graph.microsoft.com/Mail.Send",
  "https://graph.microsoft.com/Mail.Read",
  "https://graph.microsoft.com/User.Read",
  "offline_access",
];

export function microsoftOauthConfig() {
  const clientId = process.env.MICROSOFT_CLIENT_ID;
  const clientSecret = process.env.MICROSOFT_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("MICROSOFT_CLIENT_ID / MICROSOFT_CLIENT_SECRET not configured");
  }
  const tenant = process.env.MICROSOFT_TENANT_ID || "common";
  const baseUrl = process.env.APP_BASE_URL ?? "http://localhost:3200";
  return {
    clientId,
    clientSecret,
    authorizeUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
    tokenUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    redirectUri: `${baseUrl}/api/oauth/microsoft/callback`,
  };
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  error_description?: string;
}

export async function exchangeToken(
  grant: { code: string; codeVerifier?: string } | { refreshToken: string },
): Promise<TokenResponse> {
  const cfg = microsoftOauthConfig();
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    scope: MICROSOFT_SCOPES.join(" "),
    ...("code" in grant
      ? {
          grant_type: "authorization_code",
          code: grant.code,
          redirect_uri: cfg.redirectUri,
          ...(grant.codeVerifier ? { code_verifier: grant.codeVerifier } : {}),
        }
      : { grant_type: "refresh_token", refresh_token: grant.refreshToken }),
  });
  const res = await fetch(cfg.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || !data.access_token) {
    throw new Error(`Microsoft token endpoint: ${data.error_description ?? `HTTP ${res.status}`}`);
  }
  return data;
}

/** Refresh the access token for a connection, persisting a rotated refresh
 * token when Microsoft hands one back. */
async function accessTokenFor(conn: EmailConnection): Promise<string> {
  const creds = decryptCredentials<MicrosoftOauthCredentials>(conn.credentialsEncrypted);
  const tokens = await exchangeToken({ refreshToken: creds.refreshToken });
  if (tokens.refresh_token && tokens.refresh_token !== creds.refreshToken) {
    await db
      .update(emailConnections)
      .set({ credentialsEncrypted: encryptCredentials({ refreshToken: tokens.refresh_token }) })
      .where(eq(emailConnections.id, conn.id));
  }
  return tokens.access_token!;
}

async function graphFetch(
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  return fetch(`${GRAPH}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(60_000),
  });
}

async function testConnection(conn: EmailConnection): Promise<{ ok: boolean; error?: string }> {
  try {
    const token = await accessTokenFor(conn);
    const res = await graphFetch(token, "/me");
    if (!res.ok) return { ok: false, error: `Graph /me: HTTP ${res.status}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function send(conn: EmailConnection, msg: OutboundMessage): Promise<SendResult> {
  const token = await accessTokenFor(conn);

  // Mint the Message-ID ourselves so reply matching holds even if the
  // sent-items lookup below ever misses (Graph's sendMail returns 202 with
  // an empty body — it reports no id of any kind).
  const domain = conn.fromEmail.split("@")[1] ?? "paperclip.local";
  const messageIdHeader = `<pc-${randomUUID()}@${domain}>`;
  const raw = buildRawMessage(conn, msg, [`Message-ID: ${messageIdHeader}`]);

  const sendRes = await graphFetch(token, "/me/sendMail", {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: Buffer.from(raw, "utf8").toString("base64"),
  });
  if (!sendRes.ok) {
    const detail = await sendRes.text().catch(() => "");
    throw new Error(`Graph sendMail: HTTP ${sendRes.status} ${detail.slice(0, 300)}`);
  }

  // 202 Accepted means accepted, not delivered (blueprint rule). Recover the
  // Graph ids for threading; on a miss, our own Message-ID still carries
  // reply matching.
  let providerMessageId = "";
  let providerThreadId: string | undefined;
  try {
    const lookup = await graphFetch(
      token,
      `/me/messages?$filter=internetMessageId eq '${encodeURIComponent(messageIdHeader)}'&$select=id,conversationId&$top=1`,
    );
    if (lookup.ok) {
      const body = (await lookup.json()) as { value?: { id?: string; conversationId?: string }[] };
      providerMessageId = body.value?.[0]?.id ?? "";
      providerThreadId = body.value?.[0]?.conversationId ?? undefined;
    }
  } catch {
    // Lookup is best-effort by design.
  }

  return { providerMessageId, providerThreadId, messageIdHeader };
}

interface GraphMessage {
  internetMessageId?: string;
  conversationId?: string;
  subject?: string;
  bodyPreview?: string;
  receivedDateTime?: string;
  from?: { emailAddress?: { name?: string; address?: string } };
  internetMessageHeaders?: { name?: string; value?: string }[];
}

async function pollReplies(conn: EmailConnection, since: Date): Promise<InboundReply[]> {
  const token = await accessTokenFor(conn);
  const filter = `receivedDateTime ge ${since.toISOString()}`;
  const select =
    "internetMessageId,conversationId,subject,bodyPreview,receivedDateTime,from,internetMessageHeaders";
  const res = await graphFetch(
    token,
    `/me/mailFolders/inbox/messages?$filter=${encodeURIComponent(filter)}&$select=${select}&$top=50`,
  );
  if (!res.ok) throw new Error(`Graph inbox list: HTTP ${res.status}`);
  const body = (await res.json()) as { value?: GraphMessage[] };

  const replies: InboundReply[] = [];
  for (const m of body.value ?? []) {
    const inReplyTo = m.internetMessageHeaders
      ?.find((h) => h.name?.toLowerCase() === "in-reply-to")
      ?.value?.trim();
    // Same rule as the other providers: without a thread handle of some kind
    // this is unsolicited inbound, not a reply to us.
    if (!inReplyTo && !m.conversationId) continue;
    const fromAddr = m.from?.emailAddress;
    replies.push({
      providerThreadId: m.conversationId ?? undefined,
      inReplyToMessageId: inReplyTo || undefined,
      from: fromAddr?.name ? `${fromAddr.name} <${fromAddr.address ?? ""}>` : (fromAddr?.address ?? ""),
      subject: m.subject || undefined,
      snippet: m.bodyPreview ?? "",
      receivedAt: m.receivedDateTime ? new Date(m.receivedDateTime) : new Date(),
    });
  }
  return replies;
}

export const microsoftOauthProvider: EmailProvider = {
  type: "microsoft_oauth",
  testConnection,
  send,
  pollReplies,
};
