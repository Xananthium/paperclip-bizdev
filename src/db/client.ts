import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgres://paperclip:paperclip@127.0.0.1:5433/paperclip";

// Reuse one connection pool across Next.js hot reloads.
const globalForDb = globalThis as unknown as {
  __pcSql?: ReturnType<typeof postgres>;
};

export const sql =
  globalForDb.__pcSql ?? postgres(DATABASE_URL, { max: 10, onnotice: () => {} });
globalForDb.__pcSql = sql;

export const db = drizzle(sql, { schema });

export type Db = typeof db;
