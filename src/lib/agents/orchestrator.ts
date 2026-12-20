import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { agentRuns, securityScans, sources, studentProfiles, users } from "@/db/schema";
import { withAgentRun } from "@/lib/agents/run";
import { discoverOpportunities } from "@/lib/agents/discovery";
import { verifyOpportunities } from "@/lib/agents/verification";
import { runMatchingAgent } from "@/lib/agents/matching";
import { notifyHighMatches, runNotificationAgent } from "@/lib/agents/notification";
import { runSecurityScan } from "@/lib/agents/security";
import { cleanupExpiredData } from "@/lib/agents/dbintel";
import { acquireLeaseLock, releaseLeaseLock } from "@/lib/http";
import { MIN_DISCOVERY_COMPLETION, profileCompletionGate } from "@/lib/profile";

type GlobalSched = typeof globalThis & { __cpManagerBusy?: boolean; __cpLastCleanup?: number; __cpLastSecurity?: number; __cpLastManager?: number };
const g = globalThis as GlobalSched;

export type WorkflowOptions = {
  triggeredBy?: string;
  sourceKeys?: string[];
  security?: boolean;
  matching?: boolean;
  verificationLimit?: number;
  maxStudents?: number;
};

export type WorkflowResult = {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  discovery: { accepted: number; fetched: number; sourcesRun: number };
  verification: { checked: number; verified: number; suspicious: number; expired: number };
  matching: { studentsProcessed: number; notificationsSent: number };
  notifications: { deadlines: number };
  security: { scanId: number; critical: number; high: number } | null;
  skipped: string | null;
};

/**
 * Manager / Orchestrator Agent.
 *
 * Runs the deterministic pipeline (LangGraph-style state machine implemented as
 * an explicit sequential workflow): discovery → verification → matching →
 * notification → optional security audit. Only the agents required for the
 * trigger are invoked, and a single-flight guard prevents overlapping runs.
 */
export async function runManagerWorkflow(opts: WorkflowOptions = {}): Promise<WorkflowResult> {
  const skipped = (reason: string): WorkflowResult => ({
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: 0,
    discovery: { accepted: 0, fetched: 0, sourcesRun: 0 },
    verification: { checked: 0, verified: 0, suspicious: 0, expired: 0 },
    matching: { studentsProcessed: 0, notificationsSent: 0 },
    notifications: { deadlines: 0 },
    security: null,
    skipped: reason,
  });
  if (g.__cpManagerBusy) return skipped("Another automation workflow is already running.");
  const leaseAcquired = await acquireLeaseLock("manager_workflow", 5 * 60_000);
  if (!leaseAcquired) return skipped("Another automation workflow holds the database lease lock.");
  g.__cpManagerBusy = true;
  try {
    const isAdminTrigger = Boolean(opts.triggeredBy?.startsWith("admin"));
    const studentRows = await db
      .select({ id: users.id, profile: studentProfiles })
      .from(users)
      .innerJoin(studentProfiles, eq(studentProfiles.userId, users.id))
      .where(and(eq(users.role, "student"), eq(users.isActive, true)))
      .limit(Math.max(opts.maxStudents ?? 100, 100));
    const eligibleStudents = studentRows.filter((s) => profileCompletionGate(s.profile).allowed);
    if (!isAdminTrigger && eligibleStudents.length === 0) {
      return skipped(`No active student profile has reached ${MIN_DISCOVERY_COMPLETION}% completion yet.`);
    }

    const { result } = await withAgentRun("manager", { triggeredBy: opts.triggeredBy ?? "scheduler" }, async (log) => {
      const startedAt = Date.now();
      const discovery = await discoverOpportunities({ triggeredBy: opts.triggeredBy ?? "manager", sourceKeys: opts.sourceKeys });
      const verification = await verifyOpportunities({ limit: opts.verificationLimit ?? 60, checkLinks: true, triggeredBy: "manager" });

      let studentsProcessed = 0;
      let notificationsSent = 0;
      if (opts.matching !== false) {
        for (const s of eligibleStudents.slice(0, opts.maxStudents ?? 100)) {
          try {
            await runMatchingAgent(s.id, { triggeredBy: "manager" });
            notificationsSent += await notifyHighMatches(s.id, "manager");
            studentsProcessed += 1;
          } catch (e) {
            console.error(`[careerpilot:manager] matching failed for user #${s.id}`, e instanceof Error ? e.message : e);
          }
        }
      }

      const notif = await runNotificationAgent({ triggeredBy: "manager" });

      let security: WorkflowResult["security"] = null;
      if (opts.security) {
        try {
          const scan = await runSecurityScan({ triggeredBy: "manager", full: false });
          security = { scanId: scan.scanId, critical: scan.summary.critical ?? 0, high: scan.summary.high ?? 0 };
        } catch (e) {
          console.error("[careerpilot:manager] security scan failed", e instanceof Error ? e.message : e);
        }
      }

      // clean up closed/expired/7-day-stale listings and expired tokens on every workflow run
      const nowMs = Date.now();
      try {
        await cleanupExpiredData();
        g.__cpLastCleanup = nowMs;
      } catch (e) {
        console.error("[careerpilot:manager] cleanup failed", e instanceof Error ? e.message : e);
      }

      const result: WorkflowResult = {
        startedAt: new Date(startedAt).toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        discovery: { accepted: discovery.totalAccepted, fetched: discovery.totalFetched, sourcesRun: discovery.sourcesRun },
        verification: { checked: verification.checked, verified: verification.verified, suspicious: verification.suspicious, expired: verification.expired },
        matching: { studentsProcessed, notificationsSent },
        notifications: { deadlines: notif.deadlines },
        security,
        skipped: null,
      };
      g.__cpLastManager = nowMs;
      log(
        `Manager workflow complete: ${result.discovery.accepted} new/updated listings from ${result.discovery.sourcesRun} source(s), ${result.verification.checked} verified, ${studentsProcessed} student profile(s) re-matched, ${result.notifications.deadlines} deadline reminder(s).`,
        { ...result },
      );
      return result;
    });
    return result;
  } finally {
    g.__cpManagerBusy = false;
    await releaseLeaseLock("manager_workflow");
  }
}

export async function automationState() {
  const srcRows = await db.select({ lastRunAt: sources.lastRunAt }).from(sources);
  const lastRun = srcRows.reduce<Date | null>((acc, r) => (r.lastRunAt && (!acc || r.lastRunAt > acc) ? r.lastRunAt : acc), null);
  const scanRows = await db.select({ startedAt: securityScans.startedAt }).from(securityScans).orderBy(desc(securityScans.startedAt)).limit(1);
  const runRows = await db.select({ startedAt: agentRuns.startedAt, agent: agentRuns.agent }).from(agentRuns).orderBy(desc(agentRuns.startedAt)).limit(1);
  return {
    lastDiscoveryAt: lastRun,
    lastScanAt: scanRows[0]?.startedAt ?? null,
    lastAgentRunAt: runRows[0]?.startedAt ?? null,
    lastAgent: runRows[0]?.agent ?? null,
    busy: Boolean(g.__cpManagerBusy),
    schedulerStarted: Boolean((globalThis as { __cpSchedulerStarted?: boolean }).__cpSchedulerStarted),
  };
}

export async function agentStats() {
  const rows = await db
    .select({
      agent: agentRuns.agent,
      runs: sql<number>`count(*)::int`,
      successes: sql<number>`sum(case when status = 'success' then 1 else 0 end)::int`,
      errors: sql<number>`sum(case when status = 'error' then 1 else 0 end)::int`,
      avgDurationMs: sql<number>`coalesce(round(avg(duration_ms)), 0)::int`,
      lastRunAt: sql<Date>`max(started_at)`,
    })
    .from(agentRuns)
    .groupBy(agentRuns.agent)
    .orderBy(sql`max(started_at) desc`);
  return rows;
}
