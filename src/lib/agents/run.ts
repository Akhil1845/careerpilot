import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { agentRuns } from "@/db/schema";

/**
 * Wraps an agent execution and records it in `agent_runs`.
 * Errors are recorded and re-thrown so callers decide how to degrade.
 */
export async function withAgentRun<T>(
  agent: string,
  opts: { triggeredBy?: string; userId?: number | null },
  fn: (log: (summary: string, metrics?: Record<string, unknown>) => void) => Promise<T>,
): Promise<{ result: T; runId: number }> {
  const startedAt = Date.now();
  const [row] = await db
    .insert(agentRuns)
    .values({ agent, triggeredBy: opts.triggeredBy ?? "system", userId: opts.userId ?? null, status: "running" })
    .returning({ id: agentRuns.id });
  const runId = row?.id ?? 0;
  let summary: string | null = null;
  let metrics: Record<string, unknown> = {};
  const log = (s: string, m?: Record<string, unknown>) => {
    summary = s;
    if (m) metrics = m;
  };
  try {
    const result = await fn(log);
    await db
      .update(agentRuns)
      .set({
        status: "success",
        summary: summary ? String(summary).slice(0, 2000) : null,
        metrics,
        durationMs: Date.now() - startedAt,
        finishedAt: new Date(),
      })
      .where(eq(agentRuns.id, runId));
    return { result, runId };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown agent error";
    await db
      .update(agentRuns)
      .set({
        status: "error",
        summary: summary ? String(summary).slice(0, 2000) : null,
        metrics,
        error: message.slice(0, 1000),
        durationMs: Date.now() - startedAt,
        finishedAt: new Date(),
      })
      .where(eq(agentRuns.id, runId));
    throw e;
  }
}

export function trimError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  return raw.replace(/(sk-|api[_-]?key["'\s:=]+)[A-Za-z0-9_\-]{6,}/gi, "$1[REDACTED]").slice(0, 400);
}
