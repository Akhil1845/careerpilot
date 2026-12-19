import "server-only";
import { and, desc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { applications, notifications, opportunities, opportunityMatches, preferences, users } from "@/db/schema";
import { withAgentRun } from "@/lib/agents/run";
import { activeEmailProvider, emailConfigured, sendEmail as deliverEmail } from "@/lib/email";

export { activeEmailProvider, emailConfigured };

export type NotifyInput = {
  userId: number;
  type: string;
  title: string;
  body: string;
  link?: string | null;
  severity?: "info" | "warning" | "critical";
  dedupeKey: string;
};

async function sendEmail(to: string, subject: string, text: string): Promise<boolean> {
  const res = await deliverEmail({ to, subject, text });
  return res.ok;
}

/** Notification Agent: writes an in-app notification (deduplicated) and emails if configured. */
export async function notify(input: NotifyInput): Promise<{ created: boolean; emailed: boolean }> {
  const prefRows = await db.select().from(preferences).where(eq(preferences.userId, input.userId)).limit(1);
  const pref = prefRows[0];
  if (pref && pref.inAppNotifications === false && !pref.emailNotifications) return { created: false, emailed: false };

  const inserted = await db
    .insert(notifications)
    .values({
      userId: input.userId,
      type: input.type,
      title: input.title.slice(0, 190),
      body: input.body.slice(0, 2000),
      link: input.link?.slice(0, 280) ?? null,
      severity: input.severity ?? "info",
      dedupeKey: input.dedupeKey.slice(0, 190),
    })
    .onConflictDoNothing()
    .returning({ id: notifications.id });

  let emailed = false;
  if (inserted.length > 0 && pref?.emailNotifications) {
    const userRows = await db.select({ email: users.email }).from(users).where(eq(users.id, input.userId)).limit(1);
    if (userRows[0]) emailed = await sendEmail(userRows[0].email, input.title, `${input.body}\n\n${input.link ? `Open CareerPilot: ${input.link}` : ""}`);
  }
  return { created: inserted.length > 0, emailed };
}

/** Checks notification delivery configuration (SMTP or Resend). */

/** Alerts students about fresh, high-scoring matches. Uses one notification per opportunity. */
export async function notifyHighMatches(userId: number, triggeredBy = "matching"): Promise<number> {
  const prefRows = await db.select().from(preferences).where(eq(preferences.userId, userId)).limit(1);
  const minScore = prefRows[0]?.notifyMinScore ?? 70;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const rows = await db
    .select({ match: opportunityMatches, opp: opportunities })
    .from(opportunityMatches)
    .innerJoin(opportunities, eq(opportunities.id, opportunityMatches.opportunityId))
    .where(
      and(
        eq(opportunityMatches.userId, userId),
        gte(opportunityMatches.score, minScore),
        gte(opportunityMatches.computedAt, since),
        eq(opportunities.isActive, true),
        ne(opportunities.verificationStatus, "rejected"),
        ne(opportunities.verificationStatus, "expired"),
        sql`coalesce(${opportunities.deadline}, now() + interval '1 day') > now()`,
      ),
    )
    .orderBy(desc(opportunityMatches.score))
    .limit(8);

  let sent = 0;
  for (const r of rows) {
    const res = await notify({
      userId,
      type: "new_match",
      title: `${Math.round(r.match.score)}% match: ${r.opp.title}${r.opp.company ? ` · ${r.opp.company}` : ""}`,
      body: `${r.opp.opportunityType === "internship" ? "Internship" : "Job"} discovered via ${r.opp.sourceName}${r.opp.location ? ` in ${r.opp.location}` : ""}. ${r.match.skillsMatched.length ? `Matched skills: ${r.match.skillsMatched.slice(0, 5).join(", ")}.` : ""} ${r.match.eligibility === "not_eligible" ? "⚠ One hard requirement appears unmet." : ""}`.trim(),
      link: `/opportunities/${r.opp.id}`,
      dedupeKey: `match:${r.opp.id}:${Math.round(r.match.score / 10)}`,
    });
    if (res.created) sent += 1;
  }
  if (sent > 0) console.log(`[careerpilot:notify] ${triggeredBy}: ${sent} high-match notification(s) for user #${userId}`);
  return sent;
}

/** Reminds students about tracked deadlines inside the next 7 days. */
export async function notifyDeadlines(): Promise<number> {
  const now = new Date();
  const soon = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const rows = await db
    .select({ app: applications, opp: opportunities })
    .from(applications)
    .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
    .where(and(inArray(applications.status, ["saved", "preparing"]), gte(opportunities.deadline, now), lte(opportunities.deadline, soon)));

  let sent = 0;
  for (const r of rows) {
    const day = r.opp.deadline!.toISOString().slice(0, 10);
    const res = await notify({
      userId: r.app.userId,
      type: "deadline",
      title: `Deadline in ${Math.max(0, Math.ceil((r.opp.deadline!.getTime() - now.getTime()) / 86400000))} day(s): ${r.opp.title}`,
      body: `Your tracked opportunity "${r.opp.title}"${r.opp.company ? ` at ${r.opp.company}` : ""} closes on ${day}. Current status: ${r.app.status}.`,
      link: "/applications",
      severity: "warning",
      dedupeKey: `deadline:${r.opp.id}:${day}`,
    });
    if (res.created) sent += 1;
  }
  return sent;
}

/** Scheduled: watches for critical security findings and tells administrators. */
export async function notifyAdmins(scanSummary: { critical: number; high: number; scanId: number }): Promise<number> {
  if (scanSummary.critical + scanSummary.high === 0) return 0;
  const admins = await db.select({ id: users.id, userId: preferences.userId, alerts: preferences.securityAlerts }).from(users).leftJoin(preferences, eq(preferences.userId, users.id)).where(eq(users.role, "admin"));
  let sent = 0;
  for (const a of admins) {
    if (a.alerts === false) continue;
    const res = await notify({
      userId: a.id,
      type: "security_alert",
      title: `Security scan #${scanSummary.scanId}: ${scanSummary.critical} critical / ${scanSummary.high} high finding(s)`,
      body: `Review the findings in the admin security dashboard. Evidence is redacted in notifications; open the dashboard for details and remediation steps.`,
      link: "/admin",
      severity: scanSummary.critical > 0 ? "critical" : "warning",
      dedupeKey: `security:${scanSummary.scanId}:${scanSummary.critical}:${scanSummary.high}`,
    });
    if (res.created) sent += 1;
  }
  return sent;
}

export async function runNotificationAgent(opts: { triggeredBy?: string } = {}) {
  const { result } = await withAgentRun("notification", { triggeredBy: opts.triggeredBy ?? "system" }, async (log) => {
    const deadlines = await notifyDeadlines();
    log(`Notification sweep: ${deadlines} deadline reminder(s) queued.`, { deadlines, emailConfigured: emailConfigured() });
    return { deadlines, emailConfigured: emailConfigured() };
  });
  return result;
}

export async function unreadCount(userId: number): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return rows[0]?.count ?? 0;
}
