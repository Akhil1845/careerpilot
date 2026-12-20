import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { normalizeDatabaseUrl } from "@/lib/db-url";

const rawUrl = process.env.DATABASE_URL;

if (!rawUrl) {
  throw new Error("DATABASE_URL is required");
}

const isServerless = Boolean(process.env.VERCEL);
const databaseUrl = normalizeDatabaseUrl(rawUrl, { preferTransactionPooler: isServerless });

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

export const pool =
  globalForDb.__arenaNextJsPostgresqlPool ??
  new Pool({
    connectionString: databaseUrl,
    max: isServerless ? 2 : 5,
    idleTimeoutMillis: isServerless ? 5_000 : 10_000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: true,
  });

globalForDb.__arenaNextJsPostgresqlPool = pool;

export const db = drizzle(pool);
