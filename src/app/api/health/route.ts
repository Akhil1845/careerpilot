import { sql } from "drizzle-orm";
import { db } from "@/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await db.execute(sql`select 1`);
    return Response.json(
      { status: "ok", service: "careerpilot", database: "reachable", timestamp: new Date().toISOString() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    console.error("[careerpilot:health] database check failed", e instanceof Error ? e.message : e);
    return Response.json({ status: "degraded", service: "careerpilot", database: "unreachable", timestamp: new Date().toISOString() }, { status: 503 });
  }
}
