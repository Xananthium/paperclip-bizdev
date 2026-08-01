import "../src/env";
/**
 * Provision a new tenant + user for a customer demo. There is currently NO
 * signup route in the app (app/api/auth/ only has login and logout), so
 * this script is the only way to create an account.
 *
 * Usage:
 *   pnpm create-tenant --name "Acme High School" --slug acme-hs --email demo@acme.test \
 *     [--role member] [--product-name "CRM"]
 *
 * Idempotent-safe: fails loudly if the slug or email already exists rather
 * than silently creating a duplicate or overwriting anything.
 */
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, sql } from "../src/db/client";
import { tenants, users, memberships } from "../src/db/schema";
import { hashPassword } from "../src/auth/password";

function getArg(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
}

async function main() {
  const args = process.argv.slice(2);
  const name = getArg(args, "--name");
  const slug = getArg(args, "--slug");
  const email = getArg(args, "--email");
  // NOTE: default role is "member", NOT "owner". This is intentional — the
  // "owner" role unlocks the AI settings page (app/api/settings/ai/route.ts),
  // which has an unguarded outbound-fetch sink. Only pass --role owner when
  // you actually need that surface.
  const role = (getArg(args, "--role") ?? "member") as "owner" | "member";
  const productName = getArg(args, "--product-name") ?? "CRM";

  if (!name || !slug || !email) {
    console.error(
      "usage: pnpm create-tenant --name <name> --slug <slug> --email <email> [--role owner|member] [--product-name <name>]",
    );
    process.exit(1);
  }
  if (role !== "owner" && role !== "member") {
    console.error(`invalid --role "${role}" (expected "owner" or "member")`);
    process.exit(1);
  }

  const [existingTenant] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, slug));
  if (existingTenant) {
    console.error(`[create-tenant] failed: tenant slug "${slug}" already exists`);
    process.exit(1);
  }

  const [existingUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email));
  if (existingUser) {
    console.error(`[create-tenant] failed: user email "${email}" already exists`);
    process.exit(1);
  }

  const [tenant] = await db
    .insert(tenants)
    .values({
      slug,
      name,
      branding: { productName },
      settings: { dailySendCap: 25, minLeadScoreToDraft: 30, routingAdapter: "needle" },
    })
    .returning();

  const password = randomBytes(18).toString("base64url");
  const [user] = await db
    .insert(users)
    .values({
      email,
      name,
      passwordHash: await hashPassword(password),
    })
    .returning();

  await db.insert(memberships).values({ userId: user.id, tenantId: tenant.id, role });

  console.log(`[create-tenant] created tenant "${tenant.slug}" (${tenant.id})`);
  console.log(`[create-tenant] created user "${user.email}" (${user.id}), role: ${role}`);
  console.log("");
  console.log("================================================================");
  console.log("  LOGIN CREDENTIALS — SAVE THIS NOW, IT WILL NOT BE SHOWN AGAIN");
  console.log("  There is no password-reset flow in this app.");
  console.log("================================================================");
  console.log(`  email:    ${email}`);
  console.log(`  password: ${password}`);
  console.log("================================================================");
  console.log("");

  await sql.end();
}

main().catch((err) => {
  console.error("[create-tenant] failed:", err);
  process.exit(1);
});
