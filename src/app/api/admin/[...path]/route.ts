import { z } from "zod";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { agentRuns, applications, opportunities, opportunityMatches, securityFindings, securityScans, sources, studentProfiles, users } from "@/db/schema";
import { getSessionUser, logAudit } from "@/lib/auth";
import { clientIp, fail, ok, parseJson, serverError } from "@/lib/http";
import { aiStatus } from "@/lib/ai/provider";
import { agentStats, automationState, runManagerWorkflow } from "@/lib/agents/orchestrator";
import { latestScan, listFindings, runSecurityScan } from "@/lib/agents/security";
import { databaseHealth } from "@/lib/agents/dbintel";
import { schedulerStatus } from "@/lib/scheduler";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function requireAdmin() {
  const user = await getSessionUser();
  if (!user) return { error: fail("Authentication required.", 401) };
  if (user.role !== "admin") return { error: fail("Administrator access required.", 403) };
  return { user };
}

export async function GET(_req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  const route = ((await ctx.params).path ?? []).join("/");
  try {
    if (route === "dashboard") {
      const [userCounts, oppCounts, appCounts, sourceRows, stats, failedRuns, scan, dbHealth, ai, automation] = await Promise.all([
        db
          .select({
            total: sql<number>`count(*)::int`,
            students: sql<number>`coalesce(sum(case when role = 'student' then 1 else 0 end), 0)::int`,
            admins: sql<number>`coalesce(sum(case when role = 'admin' then 1 else 0 end), 0)::int`,
            active: sql<number>`coalesce(sum(case when is_active then 1 else 0 end), 0)::int`,
          })
          .from(users),
        db
          .select({
            total: sql<number>`count(*)::int`,
            active: sql<number>`coalesce(sum(case when is_active then 1 else 0 end), 0)::int`,
            expired: sql<number>`coalesce(sum(case when verification_status = 'expired' then 1 else 0 end), 0)::int`,
            verified: sql<number>`coalesce(sum(case when verification_status = 'verified' then 1 else 0 end), 0)::int`,
            pending: sql<number>`coalesce(sum(case when verification_status in ('discovered','pending_verification') then 1 else 0 end), 0)::int`,
            suspicious: sql<number>`coalesce(sum(case when verification_status = 'suspicious' then 1 else 0 end), 0)::int`,
            today: sql<number>`coalesce(sum(case when first_seen_at > now() - interval '1 day' then 1 else 0 end), 0)::int`,
          })
          .from(opportunities),
        db
          .select({
            total: sql<number>`count(*)::int`,
            applied: sql<number>`coalesce(sum(case when status in ('applied','assessment','interview','selected') then 1 else 0 end), 0)::int`,
            preparing: sql<number>`coalesce(sum(case when status in ('saved','preparing') then 1 else 0 end), 0)::int`,
          })
          .from(applications),
        db.select().from(sources).orderBy(sources.id),
        agentStats(),
        db.select().from(agentRuns).where(eq(agentRuns.status, "error")).orderBy(desc(agentRuns.startedAt)).limit(10),
        latestScan(),
        databaseHealth(),
        aiStatus(),
        automationState(),
      ]);

      const openFindings = await db
        .select({ severity: securityFindings.severity, c: sql<number>`count(*)::int` })
        .from(securityFindings)
        .where(eq(securityFindings.status, "open"))
        .groupBy(securityFindings.severity);

      const profileCount = await db.select({ c: sql<number>`count(*)::int` }).from(studentProfiles);
      const matchCount = await db.select({ c: sql<number>`count(*)::int` }).from(opportunityMatches);

      return ok({
        users: { ...userCounts[0], profiles: profileCount[0]?.c ?? 0 },
        opportunities: oppCounts[0],
        applications: appCounts[0],
        matches: matchCount[0]?.c ?? 0,
        sources: sourceRows.map((s) => ({ key: s.key, name: s.name, kind: s.kind, enabled: s.enabled, status: s.status, statusDetail: s.statusDetail, lastRunAt: s.lastRunAt, lastSuccessAt: s.lastSuccessAt, lastError: s.lastError, fetchedTotal: s.fetchedTotal, acceptedTotal: s.acceptedTotal, rejectedTotal: s.rejectedTotal, duplicateTotal: s.duplicateTotal, consecutiveFailures: s.consecutiveFailures, authRequirement: s.authRequirement, requiredEnv: s.requiredEnv, docsUrl: s.docsUrl, permittedUseNote: s.permittedUseNote, avgDurationMs: s.avgDurationMs })),
        agents: stats,
        failedRuns,
        security: { latestScan: scan, openBySeverity: openFindings },
        database: dbHealth,
        ai,
        automation,
        scheduler: schedulerStatus(),
      });
    }

    if (route === "sources") {
      const rows = await db.select().from(sources).orderBy(sources.id);
      return ok({ sources: rows });
    }

    if (route === "agents") {
      const stats = await agentStats();
      const runs = await db.select().from(agentRuns).orderBy(desc(agentRuns.startedAt)).limit(60);
      return ok({ stats, runs });
    }

    if (route === "security") {
      const [scan, scans, findings] = await Promise.all([
        latestScan(),
        db.select().from(securityScans).orderBy(desc(securityScans.startedAt)).limit(20),
        listFindings(),
      ]);
      return ok({ latestScan: scan, scans, findings, ai: await aiStatus() });
    }

    if (route === "users") {
      const rows = await db
        .select({ id: users.id, email: users.email, fullName: users.fullName, role: users.role, isActive: users.isActive, createdAt: users.createdAt, lastLoginAt: users.lastLoginAt, completion: studentProfiles.completion })
        .from(users)
        .leftJoin(studentProfiles, eq(studentProfiles.userId, users.id))
        .orderBy(desc(users.createdAt))
        .limit(100);
      return ok({ users: rows });
    }

    return fail("Unknown admin endpoint.", 404);
  } catch (e) {
    return serverError(`admin.GET ${route}`, e);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  const route = ((await ctx.params).path ?? []).join("/");
  const ip = clientIp(req);
  try {
    if (route === "run") {
      const parsed = await parseJson(
        req,
        z.object({ sourceKeys: z.array(z.string().max(40)).max(20).optional(), security: z.boolean().optional(), matching: z.boolean().optional(), verificationLimit: z.number().int().min(1).max(100).optional() }).partial(),
      );
      if (parsed.error) return parsed.error;
      const result = await runManagerWorkflow({ triggeredBy: `admin:${auth.user!.id}`, sourceKeys: parsed.data.sourceKeys, security: parsed.data.security, matching: parsed.data.matching, verificationLimit: parsed.data.verificationLimit });
      await logAudit({ userId: auth.user!.id, action: "admin.workflow", target: "manager", ip, meta: { accepted: result.discovery.accepted } });
      return ok({ result });
    }

    if (route === "security/scan") {
      const parsed = await parseJson(req, z.object({ full: z.boolean().optional() }).partial());
      if (parsed.error) return parsed.error;
      const scan = await runSecurityScan({ triggeredBy: `admin:${auth.user!.id}`, full: parsed.data.full });
      await logAudit({ userId: auth.user!.id, action: "admin.security_scan", target: `scan:${scan.scanId}`, ip, meta: scan.summary });
      return ok({ scan });
    }

    return fail("Unknown admin endpoint.", 404);
  } catch (e) {
    return serverError(`admin.POST ${route}`, e);
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  const path = (await ctx.params).path ?? [];
  try {
    if (path[0] === "security" && path[1] === "findings") {
      const id = Number(path[2]);
      if (!Number.isInteger(id) || id <= 0) return fail("Invalid finding id.", 400);
      const parsed = await parseJson(req, z.object({ status: z.enum(["open", "acknowledged", "fixed", "false_positive"]) }));
      if (parsed.error) return parsed.error;
      const updated = await db.update(securityFindings).set({ status: parsed.data.status }).where(eq(securityFindings.id, id)).returning({ id: securityFindings.id, status: securityFindings.status });
      if (updated.length === 0) return fail("Finding not found.", 404);
      await logAudit({ userId: auth.user!.id, action: "admin.finding_status", target: `finding:${id}`, meta: { status: parsed.data.status } });
      return ok({ finding: updated[0] });
    }
    if (path[0] === "sources") {
      const key = path[1];
      if (!key) return fail("Missing source key.", 400);
      const parsed = await parseJson(req, z.object({ enabled: z.boolean() }));
      if (parsed.error) return parsed.error;
      const updated = await db.update(sources).set({ enabled: parsed.data.enabled }).where(eq(sources.key, key)).returning({ key: sources.key, enabled: sources.enabled });
      if (updated.length === 0) return fail("Source not found.", 404);
      return ok({ source: updated[0] });
    }
    return fail("Unknown admin endpoint.", 404);
  } catch (e) {
    return serverError("admin.PATCH", e);
  }
}
