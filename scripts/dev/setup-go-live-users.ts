import "../../src/env";
// One-off go-live user setup: adds Mal as owner on crm-demo and converts
// the demo@crm.local placeholder into JC's real account with a password.
// Idempotent. Prints the generated credentials once — record them.
import { randomBytes } from "node:crypto";
import { sql } from "../../src/db/client";
import { hashPassword } from "../../src/auth/password";

function genPassword() {
  return randomBytes(12).toString("base64url");
}

async function main() {
  const malEmail = "jamal@digitaldisconnections.com";
  const jcEmail = "JC.GR@initesports.com";

  const malPw = genPassword();
  const jcPw = genPassword();
  const malHash = await hashPassword(malPw);
  const jcHash = await hashPassword(jcPw);

  const tenants = await sql`SELECT id FROM tenants WHERE slug = 'crm-demo'`;
  const tenantId = tenants[0].id;

  const existingMal = await sql`SELECT id FROM users WHERE email = ${malEmail}`;
  let malId: string;
  if (existingMal.length) {
    malId = existingMal[0].id;
    await sql`UPDATE users SET password_hash = ${malHash} WHERE id = ${malId}`;
  } else {
    const ins =
      await sql`INSERT INTO users (email, name, password_hash) VALUES (${malEmail}, 'Mal', ${malHash}) RETURNING id`;
    malId = ins[0].id;
  }
  await sql`INSERT INTO memberships (user_id, tenant_id, role)
            SELECT ${malId}, ${tenantId}, 'owner'
            WHERE NOT EXISTS (SELECT 1 FROM memberships WHERE user_id = ${malId} AND tenant_id = ${tenantId})`;

  await sql`UPDATE users SET email = ${jcEmail}, name = 'JC', password_hash = ${jcHash} WHERE email = 'demo@crm.local'`;

  console.log(
    JSON.stringify(
      { mal: { email: malEmail, password: malPw }, jc: { email: jcEmail, password: jcPw } },
      null,
      2,
    ),
  );
  await sql.end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
