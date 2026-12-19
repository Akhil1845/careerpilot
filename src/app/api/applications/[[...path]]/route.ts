import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, applicationEvents, opportunities, opportunityMatches, studentProfiles } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { fail, ok, parseJson, serverError } from "@/lib/http";
import { computeMatch } from "@/lib/agents/matching";
import { buildInterviewPrep, prepareApplication } from "@/lib/agents/application";

export const dynamic = "force-dynamic";

const STATUSES = ["saved", "preparing", "applied", "assessment", "interview", "selected", "rejected", "withdrawn"] as const;
const statusEnum = z.enum(STATUSES);

export async function GET(_req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const path = (await ctx.params).path ?? [];
  try {
    if (path.length === 0) {
      const rows = await db
        .select({ a: applications, o: opportunities, score: opportunityMatches.score })
        .from(applications)
        .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
        .leftJoin(opportunityMatches, and(eq(opportunityMatches.opportunityId, applications.opportunityId), eq(opportunityMatches.userId, user.id)))
        .where(eq(applications.userId, user.id))
        .orderBy(desc(applications.updatedAt))
        .limit(200);
      const counts: Record<string, number> = {};
      for (const s of STATUSES) counts[s] = 0;
      for (const r of rows) counts[r.a.status] = (counts[r.a.status] ?? 0) + 1;
      return ok({
        items: rows.map((r) => ({
          ...r.a,
          opportunity: { id: r.o.id, title: r.o.title, company: r.o.company, location: r.o.location, sourceName: r.o.sourceName, externalUrl: r.o.externalUrl, deadline: r.o.deadline, opportunityType: r.o.opportunityType, verificationStatus: r.o.verificationStatus },
          matchScore: r.score,
        })),
        counts,
      });
    }
    const id = Number(path[0]);
    if (!Number.isInteger(id) || id <= 0) return fail("Invalid application id.", 400);
    const rows = await db
      .select({ a: applications, o: opportunities })
      .from(applications)
      .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
      .where(and(eq(applications.id, id), eq(applications.userId, user.id)))
      .limit(1);
    const row = rows[0];
    if (!row) return fail("Application not found.", 404);
    const events = await db.select().from(applicationEvents).where(eq(applicationEvents.applicationId, id)).orderBy(desc(applicationEvents.createdAt)).limit(50);
    return ok({ application: row.a, opportunity: row.o, events });
  } catch (e) {
    return serverError("applications.GET", e);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const path = (await ctx.params).path ?? [];
  try {
    if (path[0] === "prepare") {
      const parsed = await parseJson(req, z.object({ opportunityId: z.number().int().positive() }));
      if (parsed.error) return parsed.error;
      const opp = (await db.select().from(opportunities).where(eq(opportunities.id, parsed.data.opportunityId)).limit(1))[0];
      if (!opp) return fail("Opportunity not found.", 404);
      const profile = (await db.select().from(studentProfiles).where(eq(studentProfiles.userId, user.id)).limit(1))[0];
      if (!profile) return fail("Complete your profile first.", 409);
      const match = computeMatch(profile, opp, null);
      const prep = await prepareApplication({ userId: user.id, fullName: user.fullName, email: user.email, profile, opp, match, triggeredBy: "user" });
      const interview = buildInterviewPrep(opp, match);
      return ok({ prep, interview });
    }

    if (path.length === 0) {
      const parsed = await parseJson(req, z.object({ opportunityId: z.number().int().positive(), status: statusEnum.optional(), notes: z.string().max(1500).optional() }));
      if (parsed.error) return parsed.error;
      const opp = (await db.select().from(opportunities).where(eq(opportunities.id, parsed.data.opportunityId)).limit(1))[0];
      if (!opp) return fail("Opportunity not found.", 404);
      const existing = (await db.select().from(applications).where(and(eq(applications.userId, user.id), eq(applications.opportunityId, opp.id))).limit(1))[0];
      if (existing) return fail("This opportunity is already in your tracker.", 409, { applicationId: existing.id });
      const created = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(applications)
          .values({ userId: user.id, opportunityId: opp.id, status: parsed.data.status ?? "saved", notes: parsed.data.notes ?? null, deadline: opp.deadline })
          .returning();
        await tx.insert(applicationEvents).values({ applicationId: row!.id, fromStatus: null, toStatus: row!.status, note: "Added to tracker" });
        return row!;
      });
      return ok({ application: created }, 201);
    }

    const id = Number(path[0]);
    if (!Number.isInteger(id) || id <= 0) return fail("Invalid application id.", 400);
    if (path[1] === "status") {
      const parsed = await parseJson(req, z.object({ status: statusEnum, note: z.string().max(500).optional() }));
      if (parsed.error) return parsed.error;
      const existing = (await db.select().from(applications).where(and(eq(applications.id, id), eq(applications.userId, user.id))).limit(1))[0];
      if (!existing) return fail("Application not found.", 404);
      const patch: Record<string, unknown> = { status: parsed.data.status, updatedAt: new Date() };
      if (parsed.data.status === "applied" && !existing.appliedAt) patch.appliedAt = new Date();
      await db.transaction(async (tx) => {
        await tx.update(applications).set(patch).where(and(eq(applications.id, id), eq(applications.userId, user.id)));
        await tx.insert(applicationEvents).values({ applicationId: id, fromStatus: existing.status, toStatus: parsed.data.status, note: parsed.data.note ?? null });
      });
      return ok({ ok: true, status: parsed.data.status });
    }
    return fail("Unknown application endpoint.", 404);
  } catch (e) {
    return serverError("applications.POST", e);
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const path = (await ctx.params).path ?? [];
  const id = Number(path[0]);
  if (!Number.isInteger(id) || id <= 0) return fail("Invalid application id.", 400);
  try {
    const parsed = await parseJson(
      req,
      z.object({
        status: statusEnum.optional(),
        notes: z.string().max(2000).nullable().optional(),
        coverLetter: z.string().max(8000).nullable().optional(),
        deadline: z.string().datetime().nullable().optional(),
      }),
    );
    if (parsed.error) return parsed.error;
    const existing = (await db.select().from(applications).where(and(eq(applications.id, id), eq(applications.userId, user.id))).limit(1))[0];
    if (!existing) return fail("Application not found.", 404);
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.notes !== undefined) patch.notes = parsed.data.notes;
    if (parsed.data.coverLetter !== undefined) patch.coverLetter = parsed.data.coverLetter;
    if (parsed.data.deadline !== undefined) patch.deadline = parsed.data.deadline ? new Date(parsed.data.deadline) : null;
    if (parsed.data.status !== undefined) {
      patch.status = parsed.data.status;
      if (parsed.data.status === "applied" && !existing.appliedAt) patch.appliedAt = new Date();
    }
    const updated = await db.transaction(async (tx) => {
      const rows = await tx.update(applications).set(patch).where(and(eq(applications.id, id), eq(applications.userId, user.id))).returning();
      if (parsed.data.status && parsed.data.status !== existing.status) {
        await tx.insert(applicationEvents).values({ applicationId: id, fromStatus: existing.status, toStatus: parsed.data.status, note: "Updated from tracker" });
      }
      return rows[0];
    });
    return ok({ application: updated });
  } catch (e) {
    return serverError("applications.PATCH", e);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const path = (await ctx.params).path ?? [];
  const id = Number(path[0]);
  if (!Number.isInteger(id) || id <= 0) return fail("Invalid application id.", 400);
  try {
    const deleted = await db.delete(applications).where(and(eq(applications.id, id), eq(applications.userId, user.id))).returning({ id: applications.id });
    if (deleted.length === 0) return fail("Application not found.", 404);
    return ok({ ok: true });
  } catch (e) {
    return serverError("applications.DELETE", e);
  }
}
