import { register } from "node:module";

process.env.DATABASE_URL ??= "postgresql://127.0.0.1:5432/careerpilot_test";

register("./ts-alias-loader.mjs", import.meta.url);
