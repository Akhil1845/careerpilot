import { NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { ZodError, type ZodType } from "zod";
import { db } from "@/db";
import { rateLimits } from "@/db/schema";
export { parseBoundedInt } from "@/lib/url";

export function ok<T>(data: T, status = 200) {
  return NextResponse.json(data as object, { status, headers: { "Cache-Control": "no-store" } });
}

export function fail(error: string, status = 400, extra?: Record<string, unknown>) {
  return NextResponse.json({ error, ...(extra ?? {}) }, { status, headers: { "Cache-Control": "no-store" } });
}

/** Never leak stack traces or SQL details to the client. */
export function serverError(scope: string, err: unknown) {
  console.error(`[careerpilot:${scope}]`, err instanceof Error ? err.message : err);
  return fail("Something went wrong while processing the request.", 500);
}

export async function parseJson<T>(
  req: Request,
  schema: ZodType<T>,
): Promise<{ data: T; error?: undefined } | { data?: undefined; error: NextResponse }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return { error: fail("Request body must be valid JSON.", 400) };
  }
  try {
    const data = schema.parse(raw);
    return { data };
  } catch (e) {
    if (e instanceof ZodError) {
      const details = e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`);
      return { error: fail("Validation failed.", 422, { details }) };
    }
    return { error: fail("Invalid request body.", 400) };
  }
}

const IP_TOKEN_RE = /^[0-9a-fA-F:.]{3,45}$/;

export function clientIp(req: Request): string {
  const candidates = [
    req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim(),
    req.headers.get("cf-connecting-ip")?.trim(),
    req.headers.get("x-real-ip")?.trim(),
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim(),
  ];
  for (const c of candidates) {
    if (c && IP_TOKEN_RE.test(c)) return c;
  }
  return "unknown";
}

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

/** Small in-process fixed-window limiter. Good enough for a single Node server. */
export function rateLimit(key: string, limit: number, windowMs: number): { allowed: boolean; retryAfter: number } {
  const now = Date.now();
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (v.resetAt < now) buckets.delete(k);
  }
  const b = buckets.get(key);
  if (!b || b.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfter: 0 };
  }
  b.count += 1;
  if (b.count > limit) return { allowed: false, retryAfter: Math.ceil((b.resetAt - now) / 1000) };
  return { allowed: true, retryAfter: 0 };
}

/** Persistent PostgreSQL-backed rate limiter for serverless runtimes, with in-memory fallback. */
export async function checkRateLimit(key: string, limit: number, windowMs: number): Promise<{ allowed: boolean; retryAfter: number }> {
  const safeKey = key.slice(0, 180);
  const nextReset = new Date(Date.now() + windowMs).toISOString();
  try {
    const rows = await db
      .insert(rateLimits)
      .values({ key: safeKey, count: 1, resetAt: new Date(nextReset) })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          count: sql`case when ${rateLimits.resetAt} <= now() then 1 else ${rateLimits.count} + 1 end`,
          resetAt: sql`case when ${rateLimits.resetAt} <= now() then ${nextReset}::timestamptz else ${rateLimits.resetAt} end`,
        },
      })
      .returning({ count: rateLimits.count, resetAt: rateLimits.resetAt });
    const row = rows[0];
    if (!row) return rateLimit(safeKey, limit, windowMs);
    const allowed = row.count <= limit;
    const retryAfter = allowed ? 0 : Math.max(1, Math.ceil((row.resetAt.getTime() - Date.now()) / 1000));
    return { allowed, retryAfter };
  } catch {
    return rateLimit(safeKey, limit, windowMs);
  }
}

export function tooMany(retryAfter: number) {
  return fail("Too many requests. Please slow down.", 429, { retryAfter });
}

/** Acquires a cross-worker PostgreSQL TTL lease lock using rate_limits. Fails open only if DB is unreachable. */
export async function acquireLeaseLock(key: string, ttlMs: number): Promise<boolean> {
  const safeKey = `lock:${key}`.slice(0, 180);
  const nextReset = new Date(Date.now() + ttlMs);
  try {
    const rows = await db
      .insert(rateLimits)
      .values({ key: safeKey, count: 1, resetAt: nextReset })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: { count: 1, resetAt: nextReset },
        setWhere: sql`${rateLimits.resetAt} <= now()`,
      })
      .returning({ key: rateLimits.key });
    return rows.length > 0;
  } catch {
    return true;
  }
}

export async function releaseLeaseLock(key: string): Promise<void> {
  const safeKey = `lock:${key}`.slice(0, 180);
  await db.delete(rateLimits).where(eq(rateLimits.key, safeKey)).catch(() => undefined);
}
