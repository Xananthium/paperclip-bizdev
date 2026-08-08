import "../../src/env";
// Reset a user's password: pnpm tsx scripts/dev/reset-password.ts <email> [password]
// Generates a random password when one isn't given. Prints the credentials once.
import { randomBytes } from "node:crypto";
import { sql } from "../../src/db/client";
import { hashPassword } from "../../src/auth/password";

async function main() {
  const email = process.argv[2]?.toLowerCase();
  if (!email) {
    console.error("usage: pnpm tsx scripts/dev/reset-password.ts <email> [password]");
    process.exit(1);
  }
  const password = process.argv[3] ?? randomBytes(12).toString("base64url");

  const rows = await sql`SELECT id, email FROM users WHERE lower(email) = ${email}`;
  if (!rows.length) {
    console.error(`no user with email ${email}`);
    process.exit(1);
  }
  const hash = await hashPassword(password);
  await sql`UPDATE users SET password_hash = ${hash} WHERE id = ${rows[0].id}`;

  console.log(JSON.stringify({ email: rows[0].email, password }, null, 2));
  await sql.end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
