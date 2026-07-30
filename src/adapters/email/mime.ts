/** Shared RFC 5322 MIME assembly for providers that send raw messages
 * (Gmail's messages.send, Microsoft Graph's MIME sendMail). One builder so
 * header encoding and multipart layout can't drift between providers. */
import type { EmailConnection, OutboundMessage } from "./types";

/** RFC 2047 encoded-word for header values containing non-ASCII (em-dashes,
 * accented names…). Without this Gmail renders mojibake like "Ã¢Â€Â”". */
export function encodeHeaderWord(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

/** Build the full raw message. `extraHeaders` lets a provider prepend
 * headers the generic path doesn't know about (e.g. an explicit Message-ID
 * when the provider API won't report the one it assigns). */
export function buildRawMessage(
  conn: EmailConnection,
  msg: OutboundMessage,
  extraHeaders: string[] = [],
): string {
  const boundary = `pc-${Date.now().toString(36)}`;
  const from = conn.fromName
    ? `"${encodeHeaderWord(conn.fromName.replace(/"/g, ""))}" <${conn.fromEmail}>`
    : conn.fromEmail;
  const headers: string[] = [
    ...extraHeaders,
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
