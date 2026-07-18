/**
 * Local-dev embedded Postgres. Boots a Postgres 18 instance in .pgdata/ on
 * port 5433 with user/db "paperclip" and stays in the foreground.
 * Production uses a real Postgres via DATABASE_URL instead.
 */
import EmbeddedPostgres from "embedded-postgres";
import { existsSync } from "node:fs";
import path from "node:path";

const dataDir = path.join(process.cwd(), ".pgdata");
const firstRun = !existsSync(path.join(dataDir, "PG_VERSION"));

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: "paperclip",
  password: "paperclip",
  port: 5433,
  persistent: true,
});

async function main() {
  if (firstRun) {
    console.log("[dev-db] initializing new cluster in .pgdata/ ...");
    await pg.initialise();
  }
  await pg.start();
  if (firstRun) {
    await pg.createDatabase("paperclip");
  }
  console.log(
    "[dev-db] Postgres ready at postgres://paperclip:paperclip@127.0.0.1:5433/paperclip",
  );
  console.log("[dev-db] Ctrl-C to stop.");

  const stop = async () => {
    console.log("\n[dev-db] stopping ...");
    await pg.stop();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((err) => {
  console.error("[dev-db] failed:", err);
  process.exit(1);
});
