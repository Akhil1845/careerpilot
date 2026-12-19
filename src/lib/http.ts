import { NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";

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

export function parseBoundedInt(raw: string | null | undefined, fallback: number, min: number, max: number): number {
  if (raw === null || raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return req.headers.get("x-real-ip") ?? "unknown";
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

export function tooMany(retryAfter: number) {
  return fail("Too many requests. Please slow down.", 429, { retryAfter });
}
