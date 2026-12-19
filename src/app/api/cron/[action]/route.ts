import { createHash, timingSafeEqual } from "node:crypto";
import { getSessionUser } from "@/lib/auth";
import { fail, ok, serverError } from "@/lib/http";
import { runCronTick, schedulerStatus } from "@/lib/scheduler";
import { automationState } from "@/lib/agents/orchestrator";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function secretMatches(provided: string | null | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

async function authorized(req: Request): Promise<boolean> {
  const secret = process.env.CRON_SECRET?.trim();
  const header = req.headers.get("x-cron-secret");
  const authHeader = req.headers.get("authorization");
  const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  if (secret && (secretMatches(header, secret) || secretMatches(bearer, secret))) return true;
  const user = await getSessionUser();
  return Boolean(user && user.role === "admin");
}

async function handleTick(req: Request) {
  if (!(await authorized(req))) return fail("A valid x-cron-secret / Bearer token or an administrator session is required.", 401);
  const url = new URL(req.url);
  try {
    const force = url.searchParams.get("force") === "1";
    const result = await runCronTick({ triggeredBy: force ? "cron-force" : "cron", force });
    return ok(result);
  } catch (e) {
    return serverError("cron.tick", e);
  }
}

export async function GET(req: Request, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  if (action === "tick") return handleTick(req);
  if (action !== "status") return fail("Unknown cron endpoint.", 404);
  const user = await getSessionUser();
  if (!user || user.role !== "admin") return fail("Administrator access required.", 403);
  try {
    return ok({ scheduler: schedulerStatus(), automation: await automationState() });
  } catch (e) {
    return serverError("cron.status", e);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  if (action !== "tick") return fail("Unknown cron endpoint.", 404);
  return handleTick(req);
}
