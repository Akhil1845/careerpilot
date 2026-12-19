import "server-only";
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  agentRuns,
  applications,
  auditLogs,
  chatMessages,
  emailVerificationTokens,
  notifications,
  opportunities,
  opportunityMatches,
  passwordResetTokens,
  rateLimits,
  resumes,
  savedOpportunities,
  securityFindings,
  sessions,
  sources,
  studentProfiles,
  users,
} from "@/db/schema";
import { computeCompletion, missingProfileFields } from "@/lib/profile";
import { withAgentRun } from "@/lib/agents/run";

/**
 * Database Intelligence Agent.
 *
 * Security model applied here:
 *  - Every query is a parameterised Drizzle/pg query. No LLM-generated SQL, ever.
 *  - Student-scoped functions take the authenticated `userId` from the session and
 *    always filter by ownership; no caller-supplied e-mail or id is trusted.
 *  - Read-only retrieval for reporting. No credentials are passed to any model.
 */

export type StudentDataReport = {
  userId: number;
  generatedAt: string;
  counts: { resumes: number; matches: number; saved: number; applications: number; unreadNotifications: number };
  profileCompletion: number;
  missingFields: string[];
  consistency: { level: "info" | "warning"; message: string }[];
};

export async function studentDataReport(userId: number): Promise<StudentDataReport> {
  const [profileRows, resumeRows, matchRows, savedRows, appRows, unreadRows] = await Promise.all([
    db.select().from(studentProfiles).where(eq(studentProfiles.userId, userId)).limit(1),
    db.select({ c: sql<number>`count(*)::int` }).from(resumes).where(eq(resumes.userId, userId)),
    db.select({ c: sql<number>`count(*)::int` }).from(opportunityMatches).where(eq(opportunityMatches.userId, userId)),
    db.select({ c: sql<number>`count(*)::int` }).from(savedOpportunities).where(eq(savedOpportunities.userId, userId)),
    db.select({ c: sql<number>`count(*)::int` }).from(applications).where(eq(applications.userId, userId)),
    db.select({ c: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.userId, userId), isNull(notifications.readAt))),
  ]);

  const profile = profileRows[0];
  const consistency: StudentDataReport["consistency"] = [];
  if (!profile) consistency.push({ level: "warning", message: "No profile row exists for this account yet." });
  else {
    if ((profile.technicalSkills ?? []).length === 0) consistency.push({ level: "warning", message: "No technical skills stored — matching will fall back to neutral values." });
    if ((resumeRows[0]?.c ?? 0) === 0) consistency.push({ level: "info", message: "No resume uploaded yet." });
    if ((profile.projects ?? []).length === 0) consistency.push({ level: "info", message: "No projects listed — project evidence strengthens applications." });
  }
  if ((matchRows[0]?.c ?? 0) === 0) consistency.push({ level: "info", message: "No matches computed yet. Run a discovery + matching refresh." });

  // applications pointing at opportunities that expired
  const staleApps = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(applications)
    .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
    .where(and(eq(applications.userId, userId), inArray(applications.status, ["saved", "preparing"]), lt(opportunities.deadline, new Date())));
  if ((staleApps[0]?.c ?? 0) > 0) consistency.push({ level: "warning", message: `${staleApps[0]!.c} tracked application(s) point at opportunities whose deadline has passed.` });

  return {
    userId,
    generatedAt: new Date().toISOString(),
    counts: {
      resumes: resumeRows[0]?.c ?? 0,
      matches: matchRows[0]?.c ?? 0,
      saved: savedRows[0]?.c ?? 0,
      applications: appRows[0]?.c ?? 0,
      unreadNotifications: unreadRows[0]?.c ?? 0,
    },
    profileCompletion: profile ? computeCompletion(profile) : 0,
    missingFields: profile ? missingProfileFields(profile) : [],
    consistency,
  };
}

export type DatabaseHealth = {
  generatedAt: string;
  tables: Record<string, number>;
  opportunities: { total: number; active: number; expired: number; suspicious: number; pending: number; verified: number; missingSkills: number; duplicateFingerprints: number; staleListings: number };
  sources: { total: number; healthy: number; failing: number; unconfigured: number };
  integrity: { level: "info" | "warning" | "critical"; message: string }[];
  retention: { oldAgentRuns: number; oldNotifications: number };
};

/** Global, read-only health report for administrators. */
export async function databaseHealth(): Promise<DatabaseHealth> {
  const countOf = async (q: Promise<{ c: number }[]>) => (await q)[0]?.c ?? 0;

  const tables: Record<string, number> = {
    users: await countOf(db.select({ c: sql<number>`count(*)::int` }).from(users)),
    student_profiles: await countOf(db.select({ c: sql<number>`count(*)::int` }).from(studentProfiles)),
    resumes: await countOf(db.select({ c: sql<number>`count(*)::int` }).from(resumes)),
    opportunities: await countOf(db.select({ c: sql<number>`count(*)::int` }).from(opportunities)),
    opportunity_matches: await countOf(db.select({ c: sql<number>`count(*)::int` }).from(opportunityMatches)),
    saved_opportunities: await countOf(db.select({ c: sql<number>`count(*)::int` }).from(savedOpportunities)),
    applications: await countOf(db.select({ c: sql<number>`count(*)::int` }).from(applications)),
    notifications: await countOf(db.select({ c: sql<number>`count(*)::int` }).from(notifications)),
    chat_messages: await countOf(db.select({ c: sql<number>`count(*)::int` }).from(chatMessages)),
    security_findings: await countOf(db.select({ c: sql<number>`count(*)::int` }).from(securityFindings)),
  };

  const oppStats = await db
    .select({
      total: sql<number>`count(*)::int`,
      active: sql<number>`sum(case when is_active then 1 else 0 end)::int`,
      expired: sql<number>`sum(case when verification_status = 'expired' then 1 else 0 end)::int`,
      suspicious: sql<number>`sum(case when verification_status = 'suspicious' then 1 else 0 end)::int`,
      pending: sql<number>`sum(case when verification_status in ('discovered','pending_verification') then 1 else 0 end)::int`,
      verified: sql<number>`sum(case when verification_status = 'verified' then 1 else 0 end)::int`,
      missingSkills: sql<number>`sum(case when jsonb_array_length(required_skills) = 0 then 1 else 0 end)::int`,
      staleListings: sql<number>`sum(case when last_seen_at < now() - interval '14 days' and is_active then 1 else 0 end)::int`,
    })
    .from(opportunities);

  const dupRows = await db
    .select({ fingerprint: opportunities.fingerprint, c: sql<number>`count(*)::int` })
    .from(opportunities)
    .groupBy(opportunities.fingerprint)
    .having(sql`count(*) > 1`)
    .limit(200);

  const sourceRows = await db.select({ status: sources.status }).from(sources);
  const failing = sourceRows.filter((s) => s.status === "error" || s.status === "blocked" || s.status === "partial").length;
  const unconfigured = sourceRows.filter((s) => s.status === "unconfigured").length;

  const integrity: DatabaseHealth["integrity"] = [];
  if (dupRows.length > 0) integrity.push({ level: "warning", message: `${dupRows.length} fingerprint group(s) contain duplicate listings (same role from multiple sources). The verification agent flags these; nothing is deleted automatically.` });
  if ((oppStats[0]?.missingSkills ?? 0) > 0) integrity.push({ level: "info", message: `${oppStats[0]!.missingSkills} listing(s) have no extracted skills, so matching uses neutral skill values for them.` });
  if ((oppStats[0]?.staleListings ?? 0) > 0) integrity.push({ level: "warning", message: `${oppStats[0]!.staleListings} active listing(s) have not been seen in any feed for 14+ days; they may have been withdrawn upstream.` });
  if (failing > 0) integrity.push({ level: "warning", message: `${failing} source(s) are failing or blocked — see source health for details.` });
  if (integrity.length === 0) integrity.push({ level: "info", message: "No structural integrity problems detected in the current data set." });

  const oldCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const oldRuns = await countOf(db.select({ c: sql<number>`count(*)::int` }).from(agentRuns).where(lt(agentRuns.startedAt, oldCutoff)));
  const oldNotifications = await countOf(
    db
      .select({ c: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(isNotNull(notifications.readAt), lt(notifications.readAt, oldCutoff))),
  );

  return {
    generatedAt: new Date().toISOString(),
    tables,
    opportunities: {
      total: oppStats[0]?.total ?? 0,
      active: oppStats[0]?.active ?? 0,
      expired: oppStats[0]?.expired ?? 0,
      suspicious: oppStats[0]?.suspicious ?? 0,
      pending: oppStats[0]?.pending ?? 0,
      verified: oppStats[0]?.verified ?? 0,
      missingSkills: oppStats[0]?.missingSkills ?? 0,
      duplicateFingerprints: dupRows.length,
      staleListings: oppStats[0]?.staleListings ?? 0,
    },
    sources: { total: sourceRows.length, healthy: sourceRows.length - failing - unconfigured, failing, unconfigured },
    integrity,
    retention: { oldAgentRuns: oldRuns, oldNotifications },
  };
}

/**
 * Retention and closed-job cleanup used by the scheduler / orchestrator:
 *  - Deactivates opportunities whose deadline passed or that disappeared from feeds for 7+ days
 *  - Deletes closed/expired/7-day-stale opportunities that are not saved or applied to by any student
 *  - Keeps saved/applied opportunities deactivated (never cascading-deleting student history)
 */
export async function cleanupExpiredData(): Promise<{
  agentRuns: number;
  chatMessages: number;
  notifications: number;
  auditLogs: number;
  deactivatedOpportunities: number;
  deletedOpportunities: number;
}> {
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const archiveCutoff = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);

  const runs = await db.delete(agentRuns).where(lt(agentRuns.startedAt, cutoff)).returning({ id: agentRuns.id });
  const chats = await db.delete(chatMessages).where(lt(chatMessages.createdAt, archiveCutoff)).returning({ id: chatMessages.id });
  const readNotifs = await db
    .delete(notifications)
    .where(and(isNotNull(notifications.readAt), lt(notifications.readAt, cutoff)))
    .returning({ id: notifications.id });
  const oldAudits = await db.delete(auditLogs).where(lt(auditLogs.createdAt, archiveCutoff)).returning({ id: auditLogs.id });
  await db.delete(sessions).where(lt(sessions.expiresAt, now));
  await db.delete(passwordResetTokens).where(lt(passwordResetTokens.expiresAt, cutoff));
  await db.delete(emailVerificationTokens).where(lt(emailVerificationTokens.expiresAt, cutoff));
  await db.delete(rateLimits).where(lt(rateLimits.resetAt, now));

  const deactivated = await db
    .update(opportunities)
    .set({ isActive: false, verificationStatus: "expired" })
    .where(and(eq(opportunities.isActive, true), or(lt(opportunities.deadline, now), lt(opportunities.lastSeenAt, sevenDaysAgo))))
    .returning({ id: opportunities.id });

  const deleted = await db
    .delete(opportunities)
    .where(
      and(
        or(eq(opportunities.isActive, false), lt(opportunities.deadline, now), lt(opportunities.lastSeenAt, sevenDaysAgo)),
        sql`not exists (select 1 from ${savedOpportunities} where ${savedOpportunities.opportunityId} = ${opportunities.id})`,
        sql`not exists (select 1 from ${applications} where ${applications.opportunityId} = ${opportunities.id})`,
      ),
    )
    .returning({ id: opportunities.id });

  return {
    agentRuns: runs.length,
    chatMessages: chats.length,
    notifications: readNotifs.length,
    auditLogs: oldAudits.length,
    deactivatedOpportunities: deactivated.length,
    deletedOpportunities: deleted.length,
  };
}

export async function runDatabaseIntelAgent(userId: number, triggeredBy = "user") {
  const { result } = await withAgentRun("database_intelligence", { triggeredBy, userId }, async (log) => {
    const report = await studentDataReport(userId);
    log(`Student data report: ${report.counts.matches} match(es), ${report.counts.applications} application(s), profile ${report.profileCompletion}% complete.`, report.counts);
    return report;
  });
  return result;
}
