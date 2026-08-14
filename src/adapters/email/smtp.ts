/** Generic SMTP provider (nodemailer) — the universal fallback: works with
 * Yahoo, custom domains, Workspace app passwords, anything with SMTP.
 * Reply polling via IMAP (imapflow) when imap settings are configured. */
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import type {
  EmailConnection,
  EmailProvider,
  InboundReply,
  OutboundMessage,
  SendResult,
  SmtpCredentials,
} from "./types";
import { decryptCredentials } from "./crypto";
import { assertPublicHost } from "@/lib/net-guard";

/** Nodemailer's defaults wait ~2 minutes to establish a connection, which
 * turns a firewalled outbound port into a button that silently hangs. A
 * mail server that hasn't answered in 10s isn't going to. */
export function transportOptions(creds: SmtpCredentials) {
  return {
    host: creds.host,
    port: creds.port,
    secure: creds.secure,
    auth: { user: creds.user, pass: creds.pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  };
}

function transportFor(creds: SmtpCredentials) {
  return nodemailer.createTransport(transportOptions(creds));
}

async function testConnection(
  conn: EmailConnection,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const creds = decryptCredentials<SmtpCredentials>(conn.credentialsEncrypted);
    await assertPublicHost(creds.host);
    await transportFor(creds).verify();
    if (creds.imap) await verifyImap(creds);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** A typo'd IMAP host used to save as an "active" connection and only
 * surface later as a poller lastError — by which point reply tracking had
 * silently done nothing. Verify the IMAP login with the same fail-fast
 * budget as SMTP so the connect button reports it immediately. */
async function verifyImap(creds: SmtpCredentials): Promise<void> {
  const imap = creds.imap;
  if (!imap) return;
  await assertPublicHost(imap.host);
  const client = new ImapFlow({
    host: imap.host,
    port: imap.port,
    secure: imap.secure,
    auth: { user: creds.user, pass: creds.pass },
    logger: false,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  try {
    await client.connect(); // connects AND authenticates
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`IMAP (reply tracking): ${detail}`);
  } finally {
    await client.logout().catch(() => {});
  }
}

async function send(
  conn: EmailConnection,
  msg: OutboundMessage,
): Promise<SendResult> {
  const creds = decryptCredentials<SmtpCredentials>(conn.credentialsEncrypted);
  await assertPublicHost(creds.host);
  const transport = transportFor(creds);
  const info = await transport.sendMail({
    from: conn.fromName
      ? { name: conn.fromName, address: conn.fromEmail }
      : conn.fromEmail,
    to: msg.to,
    subject: msg.subject,
    text: msg.text,
    html: msg.html,
    headers: msg.headers,
    inReplyTo: msg.inReplyTo,
    references: msg.inReplyTo,
  });
  return {
    providerMessageId: info.messageId ?? "",
    messageIdHeader: info.messageId ?? "",
  };
}

async function pollReplies(
  conn: EmailConnection,
  since: Date,
): Promise<InboundReply[]> {
  const creds = decryptCredentials<SmtpCredentials>(conn.credentialsEncrypted);
  if (!creds.imap) return [];

  await assertPublicHost(creds.imap.host);
  const client = new ImapFlow({
    host: creds.imap.host,
    port: creds.imap.port,
    secure: creds.imap.secure,
    auth: { user: creds.user, pass: creds.pass },
    logger: false,
  });

  const replies: InboundReply[] = [];
  await client.connect();
  try {
    const lock = await client.getMailboxLock("INBOX");
    try {
      for await (const msg of client.fetch(
        { since },
        { envelope: true, bodyStructure: false, source: false },
      )) {
        const env = msg.envelope;
        if (!env) continue;
        const inReplyTo = env.inReplyTo?.trim();
        if (!inReplyTo) continue; // only threaded replies matter here
        replies.push({
          inReplyToMessageId: inReplyTo,
          from: env.from?.[0]?.address ?? "",
          subject: env.subject ?? undefined,
          snippet: env.subject ?? "",
          receivedAt: env.date ?? new Date(),
        });
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return replies;
}

export const smtpProvider: EmailProvider = {
  type: "smtp",
  testConnection,
  send,
  pollReplies,
};
