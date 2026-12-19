import { z } from "zod";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { opportunities, opportunityMatches, resumes, studentProfiles } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { checkRateLimit, fail, ok, parseBoundedInt, parseJson, serverError, tooMany } from "@/lib/http";
import { aiStatus } from "@/lib/ai/provider";
import { analyzeResume } from "@/lib/agents/resume";
import { buildRoadmap, computeSkillGap, roleKeyFromTitle, runCareerGuidanceAgent } from "@/lib/agents/career";
import { buildInterviewPrep } from "@/lib/agents/application";
import { careerChat, chatHistory } from "@/lib/agents/chat";
import { computeMatch } from "@/lib/agents/matching";

export const dynamic = "force-dynamic";

async function profileFor(userId: number) {
  return (await db.select().from(studentProfiles).where(eq(studentProfiles.userId, userId)).limit(1))[0] ?? null;
}

async function topOpportunity(userId: number) {
  const rows = await db
    .select({ o: opportunities })
    .from(opportunityMatches)
    .innerJoin(opportunities, eq(opportunities.id, opportunityMatches.opportunityId))
    .where(
      and(
        eq(opportunityMatches.userId, userId),
        eq(opportunities.isActive, true),
        ne(opportunities.verificationStatus, "rejected"),
        ne(opportunities.verificationStatus, "expired"),
        sql`coalesce(${opportunities.deadline}, now() + interval '1 day') > now()`,
      ),
    )
    .orderBy(desc(opportunityMatches.score))
    .limit(1);
  return rows[0]?.o ?? null;
}

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const route = ((await ctx.params).path ?? []).join("/");
  const url = new URL(req.url);
  try {
    if (route === "status") {
      return ok({ ai: await aiStatus(true) });
    }
    if (route === "skills/analyze") {
      const profile = await profileFor(user.id);
      const report = await runCareerGuidanceAgent(profile?.technicalSkills ?? [], roleKeyFromTitle(profile?.targetRole ?? null), { userId: user.id, triggeredBy: "user" });
      return ok({ report });
    }
    if (route === "interview") {
      const oppId = parseBoundedInt(url.searchParams.get("opportunity"), 0, 0, 2_000_000_000);
      const profile = await profileFor(user.id);
      const opp = oppId > 0 ? (await db.select().from(opportunities).where(eq(opportunities.id, oppId)).limit(1))[0] : await topOpportunity(user.id);
      if (!opp) return fail("No opportunity available for interview preparation yet. Save or discover an opportunity first.", 404);
      const match = profile ? computeMatch(profile, opp, null) : null;
      return ok({ opportunity: { id: opp.id, title: opp.title, company: opp.company }, prep: buildInterviewPrep(opp, match) });
    }
    if (route === "career/chat") {
      const history = await chatHistory(user.id, 60);
      return ok({ messages: history, ai: await aiStatus() });
    }
    return fail("Unknown AI endpoint.", 404);
  } catch (e) {
    return serverError(`ai.GET ${route}`, e);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const route = ((await ctx.params).path ?? []).join("/");
  try {
    if (route === "resume/analyze") {
      const limited = await checkRateLimit(`ai-analyze:${user.id}`, 20, 60 * 60_000);
      if (!limited.allowed) return tooMany(limited.retryAfter);
      const parsed = await parseJson(req, z.object({ text: z.string().max(120_000).optional(), resumeId: z.number().int().positive().optional() }).partial());
      if (parsed.error) return parsed.error;
      let text = parsed.data.text;
      if (!text) {
        const rows = parsed.data.resumeId
          ? await db.select().from(resumes).where(and(eq(resumes.id, parsed.data.resumeId), eq(resumes.userId, user.id))).limit(1)
          : await db.select().from(resumes).where(and(eq(resumes.userId, user.id), eq(resumes.isActive, true))).orderBy(desc(resumes.createdAt)).limit(1);
        text = rows[0]?.extractedText;
      }
      if (!text) return fail("No resume text available. Upload a resume first.", 400);
      const analysis = await analyzeResume(text, { userId: user.id, triggeredBy: "user" });
      return ok({ analysis });
    }

    if (route === "roadmap") {
      const parsed = await parseJson(req, z.object({ days: z.union([z.literal(30), z.literal(60), z.literal(90)]).optional(), targetRole: z.string().max(100).optional() }).partial());
      if (parsed.error) return parsed.error;
      const profile = await profileFor(user.id);
      const roleKey = roleKeyFromTitle(parsed.data.targetRole ?? profile?.targetRole ?? null);
      const roadmap = buildRoadmap(profile?.technicalSkills ?? [], roleKey, parsed.data.days ?? 30);
      const gap = computeSkillGap(profile?.technicalSkills ?? [], roleKey);
      return ok({ roadmap, readiness: gap.readiness, targetRole: gap.targetRole });
    }

    if (route === "career/chat") {
      const limited = await checkRateLimit(`chat:${user.id}`, 30, 5 * 60_000);
      if (!limited.allowed) return tooMany(limited.retryAfter);
      const parsed = await parseJson(req, z.object({ message: z.string().trim().min(2).max(1500) }));
      if (parsed.error) return parsed.error;
      const result = await careerChat(user, parsed.data.message);
      return ok(result);
    }

    if (route === "skills/analyze") {
      const profile = await profileFor(user.id);
      const parsed = await parseJson(req, z.object({ targetRole: z.string().max(100).optional() }).partial());
      if (parsed.error) return parsed.error;
      const roleKey = roleKeyFromTitle(parsed.data.targetRole ?? profile?.targetRole ?? null);
      const report = await runCareerGuidanceAgent(profile?.technicalSkills ?? [], roleKey, { userId: user.id, triggeredBy: "user" });
      return ok({ report });
    }

    return fail("Unknown AI endpoint.", 404);
  } catch (e) {
    return serverError(`ai.POST ${route}`, e);
  }
}
