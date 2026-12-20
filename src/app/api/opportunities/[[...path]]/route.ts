import { z } from "zod";
import { and, asc, desc, eq, ilike, inArray, isNotNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { applications, applicationEvents, opportunities, opportunityMatches, savedOpportunities, sources } from "@/db/schema";
import { ensureProfile, getSessionUser, logAudit } from "@/lib/auth";
import { MIN_DISCOVERY_COMPLETION, profileCompletionGate } from "@/lib/profile";
import { checkRateLimit, clientIp, fail, ok, parseBoundedInt, parseJson, serverError, tooMany } from "@/lib/http";
import { discoverOpportunities } from "@/lib/agents/discovery";
import { verifyOpportunities } from "@/lib/agents/verification";
import { getMatchFor, runMatchingAgent } from "@/lib/agents/matching";
import { notifyHighMatches } from "@/lib/agents/notification";
import { prepareApplication } from "@/lib/agents/application";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const APPLIED_STATUSES = ["applied", "assessment", "interview", "selected", "rejected"];

function applyState(opp: { deadline: Date | null; verificationStatus: string }, appStatus: string | null, saved: boolean) {
  if (opp.verificationStatus === "expired" || (opp.deadline && opp.deadline.getTime() < Date.now())) return "expired";
  if (appStatus && APPLIED_STATUSES.includes(appStatus)) return "submitted";
  if (appStatus === "preparing") return "ready";
  return saved ? "saved" : "apply_now";
}

function buildFilterConditions(url: URL, opts: { allowExpiredFilter?: boolean } = {}): SQL[] {
  const q = url.searchParams.get("q")?.trim().slice(0, 100) ?? "";
  const type = url.searchParams.get("type");
  const remote = url.searchParams.get("remote");
  const location = url.searchParams.get("location")?.trim().slice(0, 80) ?? "";
  const source = url.searchParams.get("source");
  const status = url.searchParams.get("status");
  const skill = url.searchParams.get("skill")?.trim().slice(0, 60) ?? "";
  const closing = url.searchParams.get("closing") === "1";

  const conds: SQL[] = [eq(opportunities.isActive, true), ne(opportunities.verificationStatus, "rejected")];
  if (!opts.allowExpiredFilter || status !== "expired") {
    conds.push(ne(opportunities.verificationStatus, "expired"));
    conds.push(sql`coalesce(${opportunities.deadline}, now() + interval '1 day') > now()`);
  }
  if (q) {
    const like = `%${q}%`;
    conds.push(or(ilike(opportunities.title, like), ilike(opportunities.company, like), ilike(opportunities.description, like))!);
  }
  if (type === "internship" || type === "job") conds.push(eq(opportunities.opportunityType, type));
  if (remote === "1") conds.push(eq(opportunities.remoteType, "remote"));
  if (location) conds.push(ilike(opportunities.location, `%${location}%`));
  if (source) conds.push(eq(opportunities.sourceKey, source.slice(0, 60)));
  if (status) conds.push(eq(opportunities.verificationStatus, status.slice(0, 30)));
  if (skill) conds.push(sql`${opportunities.requiredSkills}::text ilike ${"%" + skill + "%"}`);
  if (closing) conds.push(and(isNotNull(opportunities.deadline), lte(opportunities.deadline, new Date(Date.now() + 7 * 86400000)))!);
  return conds;
}

export async function GET(req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const path = (await ctx.params).path ?? [];
  const url = new URL(req.url);

  try {
    if (path.length === 0) {
      const sort = url.searchParams.get("sort") ?? "recent";
      const limit = parseBoundedInt(url.searchParams.get("limit"), 24, 1, 60);
      const page = parseBoundedInt(url.searchParams.get("page"), 1, 1, 500);
      const profile = user.role === "admin" ? null : await ensureProfile(user.id);
      const gate = profile ? profileCompletionGate(profile) : { allowed: true, completion: 100, required: MIN_DISCOVERY_COMPLETION, remaining: 0, missingFields: [] };
      if (!gate.allowed) {
        return ok({
          items: [],
          total: 0,
          page,
          limit,
          lastSourceSuccessAt: null,
          profileLocked: true,
          completion: gate.completion,
          requiredCompletion: gate.required,
          missingFields: gate.missingFields,
        });
      }
      const conds = buildFilterConditions(url, { allowExpiredFilter: true });

      const orderBy =
        sort === "match"
          ? [desc(sql`coalesce(${opportunityMatches.score}, 0)`), desc(opportunities.postedAt)]
          : sort === "deadline"
            ? [asc(sql`coalesce(${opportunities.deadline}, now() + interval '365 days')`), desc(opportunities.postedAt)]
            : [desc(sql`coalesce(${opportunities.postedAt}, ${opportunities.firstSeenAt})`)];

      const rows = await db
        .select({
          o: opportunities,
          matchScore: opportunityMatches.score,
          eligibility: opportunityMatches.eligibility,
          skillsMatched: opportunityMatches.skillsMatched,
          skillsMissing: opportunityMatches.skillsMissing,
          savedId: savedOpportunities.id,
          applicationStatus: applications.status,
        })
        .from(opportunities)
        .leftJoin(opportunityMatches, and(eq(opportunityMatches.opportunityId, opportunities.id), eq(opportunityMatches.userId, user.id)))
        .leftJoin(savedOpportunities, and(eq(savedOpportunities.opportunityId, opportunities.id), eq(savedOpportunities.userId, user.id)))
        .leftJoin(applications, and(eq(applications.opportunityId, opportunities.id), eq(applications.userId, user.id)))
        .where(and(...conds))
        .orderBy(...orderBy)
        .limit(limit)
        .offset((page - 1) * limit);

      const countRows = await db.select({ c: sql<number>`count(*)::int` }).from(opportunities).where(and(...conds));
      const lastScan = await db.select({ at: sql<Date>`max(last_success_at)` }).from(sources);

      return ok({
        items: rows.map((r) => ({
          ...r.o,
          matchScore: r.matchScore,
          eligibility: r.eligibility,
          skillsMatched: r.skillsMatched,
          skillsMissing: r.skillsMissing,
          saved: Boolean(r.savedId),
          applicationStatus: r.applicationStatus,
          applyState: applyState(r.o, r.applicationStatus, Boolean(r.savedId)),
        })),
        total: countRows[0]?.c ?? 0,
        page,
        limit,
        lastSourceSuccessAt: lastScan[0]?.at ?? null,
        profileLocked: false,
        completion: gate.completion,
        requiredCompletion: gate.required,
      });
    }

    if (path[0] === "recommendations") {
      const minScore = parseBoundedInt(url.searchParams.get("minScore"), 0, 0, 100);
      const onlyEligible = url.searchParams.get("eligible") === "1";
      const sort = url.searchParams.get("sort") ?? "match";
      const limit = parseBoundedInt(url.searchParams.get("limit"), 24, 1, 60);
      const page = parseBoundedInt(url.searchParams.get("page"), 1, 1, 500);
      const profile = user.role === "admin" ? null : await ensureProfile(user.id);
      const gate = profile ? profileCompletionGate(profile) : { allowed: true, completion: 100, required: MIN_DISCOVERY_COMPLETION, remaining: 0, missingFields: [] };
      if (!gate.allowed) {
        return ok({
          items: [],
          count: 0,
          total: 0,
          page,
          limit,
          lastSourceSuccessAt: null,
          profileLocked: true,
          completion: gate.completion,
          requiredCompletion: gate.required,
          missingFields: gate.missingFields,
        });
      }
      const conds: SQL[] = [eq(opportunityMatches.userId, user.id), ...buildFilterConditions(url, { allowExpiredFilter: false })];
      if (minScore > 0) conds.push(sql`${opportunityMatches.score} >= ${minScore}`);
      if (onlyEligible) conds.push(inArray(opportunityMatches.eligibility, ["eligible", "likely_eligible"]));

      const orderBy =
        sort === "deadline"
          ? [asc(sql`coalesce(${opportunities.deadline}, now() + interval '365 days')`), desc(opportunityMatches.score)]
          : sort === "recent"
            ? [desc(sql`coalesce(${opportunities.postedAt}, ${opportunities.firstSeenAt})`), desc(opportunityMatches.score)]
            : [desc(opportunityMatches.score), desc(opportunities.postedAt)];

      const rows = await db
        .select({ o: opportunities, m: opportunityMatches, savedId: savedOpportunities.id, applicationStatus: applications.status })
        .from(opportunityMatches)
        .innerJoin(opportunities, eq(opportunities.id, opportunityMatches.opportunityId))
        .leftJoin(savedOpportunities, and(eq(savedOpportunities.opportunityId, opportunities.id), eq(savedOpportunities.userId, user.id)))
        .leftJoin(applications, and(eq(applications.opportunityId, opportunities.id), eq(applications.userId, user.id)))
        .where(and(...conds))
        .orderBy(...orderBy)
        .limit(limit)
        .offset((page - 1) * limit);

      const countRows = await db
        .select({ c: sql<number>`count(*)::int` })
        .from(opportunityMatches)
        .innerJoin(opportunities, eq(opportunities.id, opportunityMatches.opportunityId))
        .where(and(...conds));
      const lastScan = await db.select({ at: sql<Date>`max(last_success_at)` }).from(sources);

      return ok({
        items: rows.map((r) => ({
          ...r.o,
          matchScore: r.m.score,
          eligibility: r.m.eligibility,
          eligibilityNotes: r.m.eligibilityNotes,
          skillsMatched: r.m.skillsMatched,
          skillsMissing: r.m.skillsMissing,
          breakdown: r.m.breakdown,
          explanation: r.m.explanation,
          computedAt: r.m.computedAt,
          saved: Boolean(r.savedId),
          applicationStatus: r.applicationStatus,
          applyState: applyState(r.o, r.applicationStatus, Boolean(r.savedId)),
        })),
        count: rows.length,
        total: countRows[0]?.c ?? rows.length,
        page,
        limit,
        lastSourceSuccessAt: lastScan[0]?.at ?? null,
        profileLocked: false,
        completion: gate.completion,
        requiredCompletion: gate.required,
      });
    }

    if (path[0] === "saved") {
      const rows = await db
        .select({ o: opportunities, saved: savedOpportunities, applicationStatus: applications.status })
        .from(savedOpportunities)
        .innerJoin(opportunities, eq(opportunities.id, savedOpportunities.opportunityId))
        .leftJoin(applications, and(eq(applications.opportunityId, opportunities.id), eq(applications.userId, user.id)))
        .where(eq(savedOpportunities.userId, user.id))
        .orderBy(desc(savedOpportunities.createdAt))
        .limit(60);
      return ok({ items: rows.map((r) => ({ ...r.o, saved: true, savedAt: r.saved.createdAt, applicationStatus: r.applicationStatus, applyState: applyState(r.o, r.applicationStatus, true) })) });
    }

    if (path[0] === "sources") {
      const rows = await db.select().from(sources).orderBy(asc(sources.id));
      return ok({
        sources: rows.map((s) => ({
          key: s.key,
          name: s.name,
          kind: s.kind,
          homepage: s.homepage,
          docsUrl: s.docsUrl,
          authRequirement: s.authRequirement,
          requiredEnv: s.requiredEnv,
          permittedUseNote: s.permittedUseNote,
          status: s.status,
          statusDetail: s.statusDetail,
          lastRunAt: s.lastRunAt,
          lastSuccessAt: s.lastSuccessAt,
          fetchedTotal: s.fetchedTotal,
          acceptedTotal: s.acceptedTotal,
          rejectedTotal: s.rejectedTotal,
          duplicateTotal: s.duplicateTotal,
          consecutiveFailures: s.consecutiveFailures,
        })),
      });
    }

    const id = Number(path[0]);
    if (!Number.isInteger(id) || id <= 0) return fail("Invalid opportunity id.", 400);
    if (path.length > 1 && path[1] !== "detail") return fail("Unknown opportunity endpoint.", 404);

    const rows = await db.select().from(opportunities).where(eq(opportunities.id, id)).limit(1);
    const opp = rows[0];
    if (!opp) return fail("Opportunity not found.", 404);
    const match = await getMatchFor(user.id, id);
    const saved = (await db.select().from(savedOpportunities).where(and(eq(savedOpportunities.userId, user.id), eq(savedOpportunities.opportunityId, id))).limit(1))[0] ?? null;
    const app = (await db.select().from(applications).where(and(eq(applications.userId, user.id), eq(applications.opportunityId, id))).limit(1))[0] ?? null;
    const events = app ? await db.select().from(applicationEvents).where(eq(applicationEvents.applicationId, app.id)).orderBy(desc(applicationEvents.createdAt)).limit(20) : [];
    const source = (await db.select().from(sources).where(eq(sources.key, opp.sourceKey)).limit(1))[0] ?? null;

    return ok({
      opportunity: opp,
      match: match ? { score: match.score, breakdown: match.breakdown, weights: match.weights, skillsMatched: match.skillsMatched, skillsMissing: match.skillsMissing, eligibility: match.eligibility, eligibilityNotes: match.eligibilityNotes, explanation: match.explanation, fitNotes: match.fitNotes } : null,
      saved: Boolean(saved),
      application: app,
      events,
      savedAt: saved?.createdAt ?? null,
      applyState: applyState(opp, app?.status ?? null, Boolean(saved)),
      authorizedSubmission: {
        available: false,
        reason: "No employer-authorised application API is configured for this listing. CareerPilot will not submit forms or bypass a site's controls; use the official application link instead.",
      },
      source: source ? { key: source.key, name: source.name, homepage: source.homepage, status: source.status, lastSuccessAt: source.lastSuccessAt, permittedUseNote: source.permittedUseNote } : null,
    });
  } catch (e) {
    return serverError("opportunities.GET", e);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const path = (await ctx.params).path ?? [];
  const ip = clientIp(req);

  try {
    if (path[0] === "discover") {
      if (user.role !== "admin") {
        const profile = await ensureProfile(user.id);
        const gate = profileCompletionGate(profile);
        if (!gate.allowed) {
          return fail(
            `Complete at least ${gate.required}% of your profile (currently ${gate.completion}%) before running job discovery.`,
            403,
            {
              code: "profile_incomplete",
              completion: gate.completion,
              requiredCompletion: gate.required,
              missingFields: gate.missingFields,
            },
          );
        }
      }
      const limited = await checkRateLimit(`discover:${user.id}`, 1, 4 * 60_000);
      if (!limited.allowed && user.role !== "admin") return tooMany(limited.retryAfter);
      const discovery = await discoverOpportunities({ triggeredBy: `user:${user.id}`, userId: user.id });
      const verification = await verifyOpportunities({ limit: 12, checkLinks: true, triggeredBy: `user:${user.id}` });
      let matches = 0;
      let notified = 0;
      try {
        matches = await runMatchingAgent(user.id, { triggeredBy: `user:${user.id}` });
        notified = await notifyHighMatches(user.id, "discovery");
      } catch (e) {
        console.error("[careerpilot:discover] matching failed", e instanceof Error ? e.message : e);
      }
      await logAudit({ userId: user.id, action: "opportunities.discover", target: "sources", ip, meta: { accepted: discovery.totalAccepted } });
      return ok({ discovery, verification, matches, notified });
    }

    const id = Number(path[0]);
    if (!Number.isInteger(id) || id <= 0) return fail("Invalid opportunity id.", 400);
    const action = path[1];
    const rows = await db.select().from(opportunities).where(eq(opportunities.id, id)).limit(1);
    const opp = rows[0];
    if (!opp) return fail("Opportunity not found.", 404);

    if (action === "save") {
      await db.insert(savedOpportunities).values({ userId: user.id, opportunityId: id }).onConflictDoNothing();
      return ok({ saved: true });
    }

    if (action === "prepare") {
      const profile = await ensureProfile(user.id);
      const match = await getMatchFor(user.id, id);
      const prep = await prepareApplication({ userId: user.id, fullName: user.fullName, email: user.email, profile, opp, match, triggeredBy: "user" });

      const existing = (await db.select().from(applications).where(and(eq(applications.userId, user.id), eq(applications.opportunityId, id))).limit(1))[0];
      const nextStatus = existing && APPLIED_STATUSES.includes(existing.status) ? existing.status : "preparing";
      const applicationId = await db.transaction(async (tx) => {
        let appId: number;
        if (existing) {
          await tx.update(applications).set({ coverLetter: prep.coverLetter, emailDraft: `${prep.emailDraft.subject}\n\n${prep.emailDraft.body}`, status: nextStatus, updatedAt: new Date() }).where(eq(applications.id, existing.id));
          appId = existing.id;
          if (existing.status !== nextStatus) {
            await tx.insert(applicationEvents).values({ applicationId: appId, fromStatus: existing.status, toStatus: nextStatus, note: "Application pack prepared" });
          }
        } else {
          const [created] = await tx
            .insert(applications)
            .values({ userId: user.id, opportunityId: id, status: "preparing", coverLetter: prep.coverLetter, emailDraft: `${prep.emailDraft.subject}\n\n${prep.emailDraft.body}`, deadline: opp.deadline })
            .returning({ id: applications.id });
          appId = created!.id;
          await tx.insert(applicationEvents).values({ applicationId: appId, fromStatus: null, toStatus: "preparing", note: "Application pack prepared" });
        }
        await tx.insert(savedOpportunities).values({ userId: user.id, opportunityId: id }).onConflictDoNothing();
        return appId;
      });
      return ok({ prep, applicationId, status: nextStatus });
    }

    if (action === "mark-applied") {
      const parsed = await parseJson(req, z.object({ reference: z.string().max(120).optional(), note: z.string().max(600).optional(), confirmed: z.literal(true) }));
      if (parsed.error) return parsed.error;
      const existing = (await db.select().from(applications).where(and(eq(applications.userId, user.id), eq(applications.opportunityId, id))).limit(1))[0];
      const applicationId = await db.transaction(async (tx) => {
        if (existing) {
          await tx.update(applications).set({ status: "applied", appliedAt: new Date(), submissionMethod: "external", externalReference: parsed.data.reference ?? null, notes: parsed.data.note ?? existing.notes, updatedAt: new Date() }).where(eq(applications.id, existing.id));
          await tx.insert(applicationEvents).values({ applicationId: existing.id, fromStatus: existing.status, toStatus: "applied", note: parsed.data.note ?? "Student confirmed the application was submitted on the employer's site." });
          return existing.id;
        }
        const [created] = await tx
          .insert(applications)
          .values({ userId: user.id, opportunityId: id, status: "applied", appliedAt: new Date(), submissionMethod: "external", externalReference: parsed.data.reference ?? null, notes: parsed.data.note ?? null, deadline: opp.deadline })
          .returning({ id: applications.id });
        await tx.insert(applicationEvents).values({ applicationId: created!.id, fromStatus: null, toStatus: "applied", note: "Student confirmed the application was submitted on the employer's site." });
        return created!.id;
      });
      await logAudit({ userId: user.id, action: "application.confirm_external", target: `opportunity:${id}`, ip });
      return ok({ applicationId, status: "applied" });
    }

    if (action === "auto-apply") {
      return fail("Authorised automated submission is not available for this listing.", 409, {
        code: "authorized_submission_unavailable",
        detail:
          "CareerPilot only submits applications through an employer-authorised API or integration. No such integration is configured for this source, and the platform never fills or bypasses third-party forms, CAPTCHAs or login walls.",
        nextSteps: [
          "Open the official application page from the Apply Now link.",
          "Use the prepared cover letter, email draft and tailored resume suggestions.",
          "After you submit on the employer's site, click 'I have submitted this application' so the tracker is accurate.",
        ],
      });
    }

    return fail("Unknown opportunity action.", 404);
  } catch (e) {
    return serverError("opportunities.POST", e);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const path = (await ctx.params).path ?? [];
  try {
    const id = Number(path[0]);
    if (!Number.isInteger(id) || id <= 0 || path[1] !== "save") return fail("Unknown opportunity endpoint.", 404);
    await db.delete(savedOpportunities).where(and(eq(savedOpportunities.userId, user.id), eq(savedOpportunities.opportunityId, id)));
    return ok({ saved: false });
  } catch (e) {
    return serverError("opportunities.DELETE", e);
  }
}
