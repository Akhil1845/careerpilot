import { and, asc, desc, eq, gte, inArray, isNotNull, lte, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { applications, notifications, opportunities, opportunityMatches, resumes, savedOpportunities, sources, studentProfiles } from "@/db/schema";
import { ensureProfile, getSessionUser } from "@/lib/auth";
import { fail, ok, serverError } from "@/lib/http";
import { computeCompletion, missingProfileFields } from "@/lib/profile";
import { computeSkillGap, roleKeyFromTitle } from "@/lib/agents/career";
import { DOMAIN_LABELS, SKILL_BY_KEY } from "@/lib/skills";
import { aiStatus } from "@/lib/ai/provider";
import { upcomingContests } from "@/lib/integrations";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  try {
    const profile = await ensureProfile(user.id);
    const skills = profile.technicalSkills ?? [];

    const [oppCounts, appCounts, appsByStatus, matchCounts, bestRows, trackedDeadlines, closingSoon, recentNotifications, savedCount, resumeCountRows, domainRows, weeklyRows, lastSource, ai] = await Promise.all([
      db
        .select({
          total: sql<number>`count(*)::int`,
          active: sql<number>`coalesce(sum(case when is_active and verification_status not in ('rejected','expired') and (deadline is null or deadline > now()) then 1 else 0 end), 0)::int`,
          newToday: sql<number>`coalesce(sum(case when first_seen_at > now() - interval '1 day' then 1 else 0 end), 0)::int`,
          internships: sql<number>`coalesce(sum(case when opportunity_type = 'internship' then 1 else 0 end), 0)::int`,
        })
        .from(opportunities),
      db
        .select({
          total: sql<number>`count(*)::int`,
          submitted: sql<number>`coalesce(sum(case when status in ('applied','assessment','interview','selected') then 1 else 0 end), 0)::int`,
          selected: sql<number>`coalesce(sum(case when status = 'selected' then 1 else 0 end), 0)::int`,
          rejected: sql<number>`coalesce(sum(case when status = 'rejected' then 1 else 0 end), 0)::int`,
        })
        .from(applications)
        .where(eq(applications.userId, user.id)),
      db.select({ status: applications.status, count: sql<number>`count(*)::int` }).from(applications).where(eq(applications.userId, user.id)).groupBy(applications.status),
      db
        .select({
          total: sql<number>`count(*)::int`,
          high: sql<number>`coalesce(sum(case when ${opportunityMatches.score} >= 70 then 1 else 0 end), 0)::int`,
          eligible: sql<number>`coalesce(sum(case when ${opportunityMatches.eligibility} in ('eligible','likely_eligible') then 1 else 0 end), 0)::int`,
          eligibleInternships: sql<number>`coalesce(sum(case when ${opportunityMatches.eligibility} in ('eligible','likely_eligible') and ${opportunities.opportunityType} = 'internship' then 1 else 0 end), 0)::int`,
        })
        .from(opportunityMatches)
        .innerJoin(opportunities, eq(opportunities.id, opportunityMatches.opportunityId))
        .where(
          and(
            eq(opportunityMatches.userId, user.id),
            eq(opportunities.isActive, true),
            ne(opportunities.verificationStatus, "rejected"),
            ne(opportunities.verificationStatus, "expired"),
            sql`coalesce(${opportunities.deadline}, now() + interval '1 day') > now()`,
          ),
        ),
      db
        .select({ m: opportunityMatches, o: opportunities })
        .from(opportunityMatches)
        .innerJoin(opportunities, eq(opportunities.id, opportunityMatches.opportunityId))
        .where(
          and(
            eq(opportunityMatches.userId, user.id),
            eq(opportunities.isActive, true),
            ne(opportunities.verificationStatus, "rejected"),
            ne(opportunities.verificationStatus, "expired"),
            sql`coalesce(${opportunities.deadline}, now() + interval '1 day') > now()`,
          ),
        )
        .orderBy(desc(opportunityMatches.score))
        .limit(6),
      db
        .select({ a: applications, o: opportunities })
        .from(applications)
        .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
        .where(and(eq(applications.userId, user.id), inArray(applications.status, ["saved", "preparing", "applied", "assessment", "interview"]), isNotNull(opportunities.deadline), gte(opportunities.deadline, new Date())))
        .orderBy(asc(opportunities.deadline))
        .limit(6),
      db
        .select({ c: sql<number>`count(*)::int` })
        .from(opportunityMatches)
        .innerJoin(opportunities, eq(opportunities.id, opportunityMatches.opportunityId))
        .where(and(eq(opportunityMatches.userId, user.id), isNotNull(opportunities.deadline), lte(opportunities.deadline, new Date(Date.now() + 7 * 86400000)), gte(opportunities.deadline, new Date()))),
      db.select().from(notifications).where(eq(notifications.userId, user.id)).orderBy(desc(notifications.createdAt)).limit(5),
      db.select({ c: sql<number>`count(*)::int` }).from(savedOpportunities).where(eq(savedOpportunities.userId, user.id)),
      db.select({ c: sql<number>`count(*)::int` }).from(resumes).where(eq(resumes.userId, user.id)),
      db
        .select({ domain: opportunities.domain, count: sql<number>`count(*)::int`, avgScore: sql<number>`coalesce(round(avg(${opportunityMatches.score})), 0)::int` })
        .from(opportunityMatches)
        .innerJoin(opportunities, eq(opportunities.id, opportunityMatches.opportunityId))
        .where(
          and(
            eq(opportunityMatches.userId, user.id),
            eq(opportunities.isActive, true),
            ne(opportunities.verificationStatus, "rejected"),
            ne(opportunities.verificationStatus, "expired"),
            sql`coalesce(${opportunities.deadline}, now() + interval '1 day') > now()`,
          ),
        )
        .groupBy(opportunities.domain)
        .orderBy(desc(sql`count(*)`))
        .limit(6),
      db.execute(sql`select to_char(date_trunc('day', first_seen_at), 'YYYY-MM-DD') as day, count(*)::int as count from opportunities where first_seen_at > now() - interval '7 days' group by 1 order by 1`),
      db.select({ at: sql<Date>`max(last_success_at)` }).from(sources),
      aiStatus(),
    ]);

    const gap = computeSkillGap(skills, roleKeyFromTitle(profile.targetRole ?? null));
    const categoryCounts = new Map<string, number>();
    for (const s of skills) {
      const cat = SKILL_BY_KEY.get(s.toLowerCase())?.category ?? "other";
      categoryCounts.set(cat, (categoryCounts.get(cat) ?? 0) + 1);
    }

    let contests: { platform: string; name: string; startTime: string; url: string; durationMinutes: number }[] = [];
    let contestsError: string | null = null;
    try {
      const c = await upcomingContests(false);
      if (c.ok) contests = c.data.contests.slice(0, 4);
      else contestsError = c.error;
    } catch (e) {
      contestsError = e instanceof Error ? e.message : "Contest providers unavailable";
    }

    const weeklyRaw = (weeklyRows as unknown as { rows?: { day: string; count: number }[] }).rows ?? (weeklyRows as unknown as { day: string; count: number }[]);
    const byDay = new Map((Array.isArray(weeklyRaw) ? weeklyRaw : []).map((r) => [r.day, Number(r.count)]));
    const weeklyDiscovery = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(Date.now() - (6 - i) * 86400000);
      const key = d.toISOString().slice(0, 10);
      return { day: key.slice(5), count: byDay.get(key) ?? 0 };
    });

    return ok({
      profile: {
        completion: computeCompletion(profile),
        missingFields: missingProfileFields(profile),
        skillsDetected: skills,
        targetRole: profile.targetRole,
        resumeUploaded: (resumeCountRows[0]?.c ?? 0) > 0,
      },
      opportunities: oppCounts[0],
      matches: matchCounts[0],
      applications: { ...appCounts[0], byStatus: appsByStatus, saved: savedCount[0]?.c ?? 0 },
      bestMatches: bestRows.map((r) => ({
        id: r.o.id,
        title: r.o.title,
        company: r.o.company,
        opportunityType: r.o.opportunityType,
        location: r.o.location,
        remoteType: r.o.remoteType,
        score: Math.round(r.m.score),
        eligibility: r.m.eligibility,
        skillsMatched: r.m.skillsMatched.slice(0, 5),
        skillsMissing: r.m.skillsMissing.slice(0, 5),
        sourceName: r.o.sourceName,
        externalUrl: r.o.externalUrl,
      })),
      deadlines: trackedDeadlines.map((r) => ({ id: r.o.id, applicationId: r.a.id, title: r.o.title, company: r.o.company, deadline: r.o.deadline, status: r.a.status })),
      closingSoonCount: closingSoon[0]?.c ?? 0,
      notifications: recentNotifications,
      skillGap: { readiness: gap.readiness, targetRole: gap.targetRole, gaps: gap.gaps.slice(0, 5).map((g) => ({ skill: g.skill, importance: g.importance })) },
      charts: {
        applicationsByStatus: appsByStatus,
        matchesByDomain: domainRows.map((d) => ({ domain: DOMAIN_LABELS[d.domain ?? "other"] ?? d.domain ?? "Other", count: d.count, avgScore: d.avgScore })),
        skillDistribution: [...categoryCounts.entries()].map(([category, count]) => ({ category, count })),
        weeklyDiscovery,
      },
      contests,
      contestsError,
      lastSourceSuccessAt: lastSource[0]?.at ?? null,
      ai,
      freshness: { generatedAt: new Date().toISOString() },
    });
  } catch (e) {
    return serverError("dashboard", e);
  }
}
