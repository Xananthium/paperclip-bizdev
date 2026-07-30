/** Pluggable email delivery. Customers send from their own accounts/domains
 * (deliverability lives with them, not us). Adding a provider = one new
 * file + one registerEmailProvider call. */
import type { emailConnections } from "@/db/schema";

export type EmailConnection = typeof emailConnections.$inferSelect;

export type EmailProviderType = "gmail_oauth" | "smtp" | "microsoft_oauth";

export interface OutboundMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Extra headers, e.g. List-Unsubscribe. */
  headers?: Record<string, string>;
  /** Message-ID header of the message being replied to (follow-ups). */
  inReplyTo?: string;
}

export interface SendResult {
  providerMessageId: string;
  providerThreadId?: string;
  /** RFC 5322 Message-ID header of the sent mail — used for reply matching. */
  messageIdHeader: string;
}

export interface InboundReply {
  providerThreadId?: string;
  inReplyToMessageId?: string;
  from: string;
  subject?: string;
  snippet: string;
  receivedAt: Date;
}

/** Decrypted, provider-specific credential shapes. */
export interface SmtpCredentials {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  /** Optional IMAP settings for reply polling. */
  imap?: { host: string; port: number; secure: boolean };
}

export interface GmailOauthCredentials {
  refreshToken: string;
  accessToken?: string;
  accessTokenExpiry?: number;
}

/** Microsoft rotates refresh tokens on use — the adapter writes the rotated
 * token back to the connection row whenever the token endpoint returns one. */
export interface MicrosoftOauthCredentials {
  refreshToken: string;
}

export interface EmailProvider {
  readonly type: EmailProviderType;
  testConnection(conn: EmailConnection): Promise<{ ok: boolean; error?: string }>;
  send(conn: EmailConnection, msg: OutboundMessage): Promise<SendResult>;
  /** Poll for replies since `since`. Optional — SMTP without IMAP can't. */
  pollReplies?(conn: EmailConnection, since: Date): Promise<InboundReply[]>;
}
