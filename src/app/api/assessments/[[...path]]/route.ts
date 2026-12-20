import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { assessmentAttempts, studentProfiles } from "@/db/schema";
import { getSessionUser, logAudit } from "@/lib/auth";
import { checkRateLimit, clientIp, fail, ok, parseJson, serverError, tooMany } from "@/lib/http";
import {
  ASSESSMENT_CATEGORIES,
  generateAssessment,
  gradeAssessment,
  stripAssessmentAnswers,
  type AssessmentCategory,
  type AssessmentDifficulty,
} from "@/lib/assessments";

export const dynamic = "force-dynamic";

const generateSchema = z.object({
  category: z.enum(["mixed", "quant", "logical", "coding", "core_cs"]).default("mixed"),
  difficulty: z.enum(["mixed", "easy", "medium", "hard"]).default("mixed"),
  count: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(20)]).default(10),
  durationMinutes: z.number().int().min(0).max(90).optional(),
});

const submitSchema = z.object({
  answers: z.record(z.string().max(80), z.number().int().min(0).max(3)).default({}),
});

export async function GET(_req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const path = (await ctx.params).path ?? [];
  try {
    if (path.length === 0) {
      const rows = await db
        .select({
          id: assessmentAttempts.id,
          category: assessmentAttempts.category,
          difficulty: assessmentAttempts.difficulty,
          title: assessmentAttempts.title,
          status: assessmentAttempts.status,
          totalQuestions: assessmentAttempts.totalQuestions,
          durationMinutes: assessmentAttempts.durationMinutes,
          correctCount: assessmentAttempts.correctCount,
          score: assessmentAttempts.score,
          topicStats: assessmentAttempts.topicStats,
          startedAt: assessmentAttempts.startedAt,
          completedAt: assessmentAttempts.completedAt,
        })
        .from(assessmentAttempts)
        .where(eq(assessmentAttempts.userId, user.id))
        .orderBy(desc(assessmentAttempts.startedAt))
        .limit(20);

      const completed = rows.filter((r) => r.status === "completed");
      const avgScore = completed.length > 0 ? Math.round(completed.reduce((sum, r) => sum + r.score, 0) / completed.length) : null;
      return ok({
        categories: ASSESSMENT_CATEGORIES,
        stats: { totalCompleted: completed.length, avgScore },
        history: rows,
      });
    }

    if (path.length === 1) {
      const id = Number(path[0]);
      if (!Number.isInteger(id) || id <= 0) return fail("Invalid assessment id.", 400);
      const rows = await db
        .select()
        .from(assessmentAttempts)
        .where(and(eq(assessmentAttempts.id, id), eq(assessmentAttempts.userId, user.id)))
        .limit(1);
      const attempt = rows[0];
      if (!attempt) return fail("Assessment not found.", 404);

      if (attempt.status === "completed") {
        const graded = gradeAssessment(attempt.questionsJson, attempt.answersJson ?? {});
        return ok({
          attempt: {
            id: attempt.id,
            title: attempt.title,
            category: attempt.category,
            difficulty: attempt.difficulty,
            status: attempt.status,
            durationMinutes: attempt.durationMinutes,
            startedAt: attempt.startedAt,
            completedAt: attempt.completedAt,
          },
          graded,
        });
      }

      const remainingSeconds =
        attempt.durationMinutes > 0
          ? Math.max(0, Math.ceil((attempt.startedAt.getTime() + attempt.durationMinutes * 60_000 - Date.now()) / 1000))
          : null;

      return ok({
        attempt: {
          id: attempt.id,
          title: attempt.title,
          category: attempt.category,
          difficulty: attempt.difficulty,
          status: attempt.status,
          totalQuestions: attempt.totalQuestions,
          durationMinutes: attempt.durationMinutes,
          remainingSeconds,
          startedAt: attempt.startedAt,
          completedAt: null,
        },
        questions: stripAssessmentAnswers(attempt.questionsJson),
        savedAnswers: attempt.answersJson ?? {},
      });
    }

    return fail("Unknown assessments endpoint.", 404);
  } catch (e) {
    return serverError("assessments.GET", e);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const path = (await ctx.params).path ?? [];

  try {
    if (path.length === 1 && path[0] === "generate") {
      const limited = await checkRateLimit(`assess-gen:${user.id}`, 25, 60 * 60_000);
      if (!limited.allowed) return tooMany(limited.retryAfter);
      const parsed = await parseJson(req, generateSchema);
      if (parsed.error) return parsed.error;

      const profileRows = await db
        .select({ technicalSkills: studentProfiles.technicalSkills, targetRole: studentProfiles.targetRole })
        .from(studentProfiles)
        .where(eq(studentProfiles.userId, user.id))
        .limit(1);
      const profile = profileRows[0];

      const generated = generateAssessment({
        category: parsed.data.category as AssessmentCategory,
        difficulty: parsed.data.difficulty as AssessmentDifficulty,
        count: parsed.data.count,
        skills: profile?.technicalSkills ?? [],
        targetRole: profile?.targetRole ?? null,
      });

      const durationMinutes = parsed.data.durationMinutes ?? generated.durationMinutes;
      const inserted = await db
        .insert(assessmentAttempts)
        .values({
          userId: user.id,
          category: parsed.data.category,
          difficulty: parsed.data.difficulty,
          title: generated.title,
          status: "in_progress",
          totalQuestions: generated.questions.length,
          durationMinutes,
          questionsJson: generated.questions,
          answersJson: {},
        })
        .returning({
          id: assessmentAttempts.id,
          title: assessmentAttempts.title,
          category: assessmentAttempts.category,
          difficulty: assessmentAttempts.difficulty,
          totalQuestions: assessmentAttempts.totalQuestions,
          durationMinutes: assessmentAttempts.durationMinutes,
          startedAt: assessmentAttempts.startedAt,
        });

      const created = inserted[0]!;
      await logAudit({ userId: user.id, action: "assessment.generate", target: `attempt:${created.id}`, ip: clientIp(req) });
      return ok({ attempt: created, questions: stripAssessmentAnswers(generated.questions) }, 201);
    }

    if (path.length === 2 && path[1] === "submit") {
      const id = Number(path[0]);
      if (!Number.isInteger(id) || id <= 0) return fail("Invalid assessment id.", 400);
      const parsed = await parseJson(req, submitSchema);
      if (parsed.error) return parsed.error;

      const rows = await db
        .select()
        .from(assessmentAttempts)
        .where(and(eq(assessmentAttempts.id, id), eq(assessmentAttempts.userId, user.id)))
        .limit(1);
      const attempt = rows[0];
      if (!attempt) return fail("Assessment not found.", 404);

      if (attempt.status === "completed") {
        const alreadyGraded = gradeAssessment(attempt.questionsJson, attempt.answersJson ?? {});
        return ok({ attemptId: attempt.id, title: attempt.title, graded: alreadyGraded });
      }

      const graded = gradeAssessment(attempt.questionsJson, parsed.data.answers);
      const now = new Date();
      await db
        .update(assessmentAttempts)
        .set({
          status: "completed",
          answersJson: parsed.data.answers,
          correctCount: graded.correctCount,
          score: graded.score,
          topicStats: graded.topicStats,
          completedAt: now,
        })
        .where(and(eq(assessmentAttempts.id, id), eq(assessmentAttempts.userId, user.id)));

      await logAudit({
        userId: user.id,
        action: "assessment.submit",
        target: `attempt:${id}`,
        ip: clientIp(req),
        meta: { score: graded.score, correctCount: graded.correctCount, total: graded.totalQuestions },
      });
      return ok({ attemptId: id, title: attempt.title, completedAt: now.toISOString(), graded });
    }

    return fail("Unknown assessments endpoint.", 404);
  } catch (e) {
    return serverError("assessments.POST", e);
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const path = (await ctx.params).path ?? [];
  try {
    if (path.length === 1) {
      const id = Number(path[0]);
      if (!Number.isInteger(id) || id <= 0) return fail("Invalid assessment id.", 400);
      const parsed = await parseJson(req, submitSchema);
      if (parsed.error) return parsed.error;
      const rows = await db
        .select({ id: assessmentAttempts.id, status: assessmentAttempts.status })
        .from(assessmentAttempts)
        .where(and(eq(assessmentAttempts.id, id), eq(assessmentAttempts.userId, user.id)))
        .limit(1);
      const row = rows[0];
      if (!row) return fail("Assessment not found.", 404);
      if (row.status !== "in_progress") return fail("This assessment has already been submitted.", 409);
      await db
        .update(assessmentAttempts)
        .set({ answersJson: parsed.data.answers })
        .where(and(eq(assessmentAttempts.id, id), eq(assessmentAttempts.userId, user.id)));
      return ok({ ok: true });
    }
    return fail("Unknown assessments endpoint.", 404);
  } catch (e) {
    return serverError("assessments.PATCH", e);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const path = (await ctx.params).path ?? [];
  try {
    if (path.length === 1) {
      const id = Number(path[0]);
      if (!Number.isInteger(id) || id <= 0) return fail("Invalid assessment id.", 400);
      const deleted = await db
        .delete(assessmentAttempts)
        .where(and(eq(assessmentAttempts.id, id), eq(assessmentAttempts.userId, user.id)))
        .returning({ id: assessmentAttempts.id });
      if (deleted.length === 0) return fail("Assessment not found.", 404);
      return ok({ ok: true, deletedId: id });
    }
    return fail("Unknown assessments endpoint.", 404);
  } catch (e) {
    return serverError("assessments.DELETE", e);
  }
}
