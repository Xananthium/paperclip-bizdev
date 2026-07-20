import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { verifyPassword } from "@/auth/password";
import { createSession } from "@/auth/session";
import { checkLoginRateLimit, getClientIp, resetLoginRateLimit } from "@/auth/login-rate-limit";

const bodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const { email, password } = parsed.data;
  const normalizedEmail = email.toLowerCase();
  const ip = getClientIp(req);

  // Rate limit BEFORE the DB lookup and, critically, before verifyPassword:
  // scrypt (src/auth/password.ts) costs ~100ms/~32MB per call, so an
  // unthrottled public login is a CPU/memory exhaustion vector even for an
  // attacker who never guesses a real password. See login-rate-limit.ts
  // for why IP and email are tracked as separate budgets.
  const { allowed } = checkLoginRateLimit(ip, normalizedEmail);
  if (!allowed) {
    // Same generic shape as the wrong-password / unknown-email response
    // below. A distinguishable "locked out" response — or even a
    // different status code — would itself leak whether this email has an
    // account, which is exactly what a login endpoint must not reveal.
    return NextResponse.json({ error: "invalid_credentials" }, { status: 401 });
  }

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, normalizedEmail));
  const ok = user ? await verifyPassword(password, user.passwordHash) : false;
  if (!user || !ok) {
    return NextResponse.json({ error: "invalid_credentials" }, { status: 401 });
  }

  resetLoginRateLimit(ip, normalizedEmail);
  await createSession(user.id);
  return NextResponse.json({ ok: true });
}
