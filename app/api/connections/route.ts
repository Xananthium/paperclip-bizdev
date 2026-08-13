import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { emailConnections } from "@/db/schema";
import { withAuth, withOwner } from "@/auth/api";
import { encryptCredentials } from "@/adapters/email/crypto";
import { requireEmailProvider } from "@/adapters/email/registry";

export const GET = withAuth(async (_req, auth) => {
  const rows = await db
    .select({
      id: emailConnections.id,
      provider: emailConnections.provider,
      fromEmail: emailConnections.fromEmail,
      fromName: emailConnections.fromName,
      status: emailConnections.status,
      lastError: emailConnections.lastError,
      lastPolledAt: emailConnections.lastPolledAt,
      createdAt: emailConnections.createdAt,
    })
    .from(emailConnections)
    .where(eq(emailConnections.tenantId, auth.tenant.id));
  return NextResponse.json({ connections: rows });
});

const smtpSchema = z.object({
  provider: z.literal("smtp"),
  fromEmail: z.string().email(),
  fromName: z.string().max(100).optional(),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535),
  secure: z.boolean(),
  user: z.string().min(1),
  pass: z.string().min(1),
  imap: z
    .object({
      host: z.string().min(1),
      port: z.number().int().min(1).max(65535),
      secure: z.boolean(),
    })
    .optional(),
});

/** Create an SMTP connection (Gmail OAuth connections are created via the
 * /api/oauth/google flow instead). Verifies the connection before saving. */
export const POST = withOwner(async (req, auth) => {
  const parsed = smtpSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_request", details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const { fromEmail, fromName, ...creds } = parsed.data;

  const [connection] = await db
    .insert(emailConnections)
    .values({
      tenantId: auth.tenant.id,
      provider: "smtp",
      fromEmail,
      fromName,
      credentialsEncrypted: encryptCredentials({
        host: creds.host,
        port: creds.port,
        secure: creds.secure,
        user: creds.user,
        pass: creds.pass,
        imap: creds.imap,
      }),
    })
    .returning();

  const test = await requireEmailProvider("smtp").testConnection(connection);
  if (!test.ok) {
    // A connection that never worked is not worth keeping: the settings page
    // has no delete control, so a persisted error row would sit there forever
    // (and the customer doc promises failed connections aren't saved).
    await db.delete(emailConnections).where(eq(emailConnections.id, connection.id));
    return NextResponse.json(
      { error: "connection_test_failed", details: test.error },
      { status: 422 },
    );
  }
  return NextResponse.json({ ok: true, id: connection.id });
});
