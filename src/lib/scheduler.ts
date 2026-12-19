import "server-only";
import { desc, sql } from "drizzle-orm";
import { db } from "@/db";
import { agentRuns, securityScans, sources } from "@/db/schema";
import { runManagerWorkflow } from "@/lib/agents/orchestrator";
import { acquireLeaseLock, releaseLeaseLock } from "@/lib/http";

type SchedGlobal = typeof globalThis & { __cpSchedulerStarted?: boolean; __cpSchedulerTimer?: NodeJS.Timeout; __cpTickBusy?: boolean; __cpLastTickAt?: number; __cpLastSecurityRun?: number };
const g = globalThis as SchedGlobal;

const minutes = (v: string | undefined, fallback: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export const SCHEDULER_CONFIG = {
  tickMinutes: () => minutes(process.env.SCHEDULER_TICK_MINUTES, 5, 1, 60),
  discoveryIntervalMinutes: () => minutes(process.env.DISCOVERY_INTERVAL_MINUTES, 180, 15, 1440),
  securityIntervalHours: () => minutes(process.env.SECURITY_SCAN_INTERVAL_HOURS, 24, 1, 720),
};

/**
 * Cron entry point shared by the in-process scheduler and `/api/cron/tick`.
 * Only work whose interval has elapsed is executed, so the endpoint can be
 * polled frequently without hammering external providers.
 */
export async function runCronTick(opts: { triggeredBy?: string; force?: boolean } = {}): Promise<{ ran: boolean; reason: string; discovery?: boolean; workflow?: Awaited<ReturnType<typeof runManagerWorkflow>> }> {
  if (g.__cpTickBusy) return { ran: false, reason: "A tick is already in progress." };
  const leaseAcquired = await acquireLeaseLock("cron_tick", 4 * 60_000);
  if (!leaseAcquired) return { ran: false, reason: "Another worker currently holds the cron lease lock." };
  g.__cpTickBusy = true;
  try {
    const lastSourceRun = await db.select({ lastRunAt: sources.lastRunAt }).from(sources);
    const mostRecent = lastSourceRun.reduce<Date | null>((acc, r) => (r.lastRunAt && (!acc || r.lastRunAt > acc) ? r.lastRunAt : acc), null);
    const discoveryDue = opts.force || !mostRecent || Date.now() - mostRecent.getTime() > SCHEDULER_CONFIG.discoveryIntervalMinutes() * 60_000;

    const recentManager = await db
      .select({ startedAt: agentRuns.startedAt })
      .from(agentRuns)
      .where(sql`${agentRuns.agent} = 'manager'`)
      .orderBy(desc(agentRuns.startedAt))
      .limit(1);
    const managerDue = opts.force || !recentManager[0] || Date.now() - recentManager[0].startedAt.getTime() > Math.max(30, SCHEDULER_CONFIG.tickMinutes() * 2) * 60_000;

    if (!discoveryDue && !managerDue) return { ran: false, reason: "Nothing is due yet." };

    const lastScan = await db.select({ startedAt: securityScans.startedAt }).from(securityScans).orderBy(desc(securityScans.startedAt)).limit(1);
    const securityDue = opts.force || !lastScan[0] || Date.now() - lastScan[0].startedAt.getTime() > SCHEDULER_CONFIG.securityIntervalHours() * 60 * 60_000;

    const workflow = await runManagerWorkflow({ triggeredBy: opts.triggeredBy ?? "scheduler", security: securityDue });
    g.__cpLastTickAt = Date.now();
    if (securityDue) g.__cpLastSecurityRun = Date.now();
    return { ran: true, reason: `Workflow executed (discovery=${discoveryDue}, security=${securityDue}).`, discovery: discoveryDue, workflow };
  } catch (e) {
    console.error("[careerpilot:scheduler] tick failed", e instanceof Error ? e.message : e);
    return { ran: false, reason: e instanceof Error ? e.message : "Unknown scheduler error" };
  } finally {
    g.__cpTickBusy = false;
    await releaseLeaseLock("cron_tick");
  }
}

/** Starts the in-process automation loop. Safe to call multiple times. */
export function startScheduler(): void {
  if (g.__cpSchedulerStarted) return;
  if (process.env.VERCEL === "1") {
    console.log("[careerpilot:scheduler] serverless runtime detected (VERCEL=1); scheduled ticks run via /api/cron/tick.");
    return;
  }
  if (process.env.ENABLE_SCHEDULER === "false") {
    console.log("[careerpilot:scheduler] disabled via ENABLE_SCHEDULER=false");
    return;
  }
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  g.__cpSchedulerStarted = true;
  const tickMs = SCHEDULER_CONFIG.tickMinutes() * 60_000;
  console.log(`[careerpilot:scheduler] started; tick every ${SCHEDULER_CONFIG.tickMinutes()} minute(s), discovery interval ${SCHEDULER_CONFIG.discoveryIntervalMinutes()} minute(s).`);

  // first tick shortly after boot so a fresh deployment discovers listings quickly
  const first = setTimeout(() => {
    void runCronTick({ triggeredBy: "scheduler" });
  }, 15_000);
  first.unref?.();

  const timer = setInterval(() => {
    void runCronTick({ triggeredBy: "scheduler" });
  }, tickMs);
  timer.unref?.();
  g.__cpSchedulerTimer = timer;
}

export function schedulerStatus() {
  return {
    started: Boolean(g.__cpSchedulerStarted),
    tickMs: SCHEDULER_CONFIG.tickMinutes() * 60_000,
    discoveryIntervalMinutes: SCHEDULER_CONFIG.discoveryIntervalMinutes(),
    securityIntervalHours: SCHEDULER_CONFIG.securityIntervalHours(),
    lastTickAt: g.__cpLastTickAt ?? null,
    lastSecurityRunAt: g.__cpLastSecurityRun ?? null,
    enabled: process.env.ENABLE_SCHEDULER !== "false",
  };
}
