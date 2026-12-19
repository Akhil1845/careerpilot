import "dotenv/config";
import { defineConfig } from "drizzle-kit";
import { normalizeDatabaseUrl } from "./src/lib/db-url";

const url = normalizeDatabaseUrl(process.env.DATABASE_URL ?? "postgresql://127.0.0.1:5432/app_db");

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  dbCredentials: {
    url,
  },
});
