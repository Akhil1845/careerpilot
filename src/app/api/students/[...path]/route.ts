import { NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, assessmentAttempts, notifications, opportunities, preferences, resumes, savedOpportunities, studentProfiles, users } from "@/db/schema";
import { ensureProfile, getSessionUser, logAudit } from "@/lib/auth";
import { checkRateLimit, clientIp, fail, ok, parseJson, serverError, tooMany } from "@/lib/http";
import { cleanStringList, computeCompletion, MIN_DISCOVERY_COMPLETION, PROJECT_LIMITS, recomputeSkills } from "@/lib/profile";
import { MAX_RESUME_BYTES, ResumeParseError, parseResume } from "@/lib/resume-parser";
import { isSafeHttpUrl } from "@/lib/url";
import { analyzeResume } from "@/lib/agents/resume";
import { runDatabaseIntelAgent } from "@/lib/agents/dbintel";
import { runMatchingAgent } from "@/lib/agents/matching";
import { normalizeWeights } from "@/lib/weights";

export const dynamic = "force-dynamic";

const urlField = z
  .string()
  .trim()
  .max(400)
  .optional()
  .nullable()
  .transform((v) => (v && v.length > 0 ? v : null))
  .refine((v) => v === null || isSafeHttpUrl(v), "Must be a valid http(s) URL");

const optionalHttpUrlField = z
  .string()
  .trim()
  .max(400)
  .optional()
  .nullable()
  .transform((v) => (v && v.length > 0 ? v : undefined))
  .refine((v) => v === undefined || isSafeHttpUrl(v), "Must be a valid http(s) URL");

const projectItemSchema = z.object({
  title: z.string().trim().min(1).max(PROJECT_LIMITS.titleMaxChars),
  description: z.string().trim().max(PROJECT_LIMITS.descriptionMaxChars).default(""),
  technologies: z.array(z.string().trim().max(PROJECT_LIMITS.techItemMaxChars)).max(PROJECT_LIMITS.techMaxItems).default([]),
  link: optionalHttpUrlField,
  deploymentUrl: optionalHttpUrlField,
});

const profileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(30).optional().nullable(),
  college: z.string().trim().max(180).optional().nullable(),
  degree: z.string().trim().max(120).optional().nullable(),
  branch: z.string().trim().max(120).optional().nullable(),
  graduationYear: z.number().int().min(1990).max(2040).optional().nullable(),
  cgpa: z.number().min(0).max(10).optional().nullable(),
  location: z.string().trim().max(140).optional().nullable(),
  preferredLocations: z.array(z.string().trim().max(80)).max(20).optional(),
  workModes: z.array(z.enum(["remote", "hybrid", "onsite"])).max(3).optional(),
  preferredDomains: z.array(z.string().trim().max(60)).max(12).optional(),
  technicalSkills: z.array(z.string().trim().max(60)).max(80).optional(),
  softSkills: z.array(z.string().trim().max(60)).max(30).optional(),
  projects: z.array(projectItemSchema).max(PROJECT_LIMITS.maxProjects).optional(),
  certifications: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(160),
        issuer: z.string().trim().max(120).optional(),
        year: z.string().trim().max(10).optional(),
        url: optionalHttpUrlField,
      }),
    )
    .max(20)
    .optional(),
  experience: z
    .array(
      z.object({
        company: z.string().trim().min(1).max(160),
        role: z.string().trim().min(1).max(140),
        period: z.string().trim().max(60).optional(),
        description: z.string().trim().max(700).optional(),
      }),
    )
    .max(15)
    .optional(),
  achievements: z.array(z.string().trim().max(300)).max(20).optional(),
  githubUrl: urlField,
  linkedinUrl: urlField,
  leetcodeUrl: urlField,
  portfolioUrl: urlField,
  otherProfileUrl: urlField,
  targetRole: z.string().trim().max(100).optional().nullable(),
  yearsExperience: z.number().min(0).max(50).optional(),
  headline: z.string().trim().max(160).optional().nullable(),
});

const preferencesSchema = z.object({
  inAppNotifications: z.boolean().optional(),
  emailNotifications: z.boolean().optional(),
  notifyMinScore: z.number().int().min(0).max(100).optional(),
  securityAlerts: z.boolean().optional(),
  discoveryIntervalMinutes: z.number().int().min(15).max(1440).optional(),
  pausedDiscovery: z.boolean().optional(),
  matchWeights: z
    .object({
      skills: z.number().min(0).max(100),
      experience: z.number().min(0).max(100),
      education: z.number().min(0).max(100),
      keywords: z.number().min(0).max(100),
    })
    .optional(),
});

const nullable = (v: unknown) => (v === undefined ? undefined : typeof v === "string" ? v.trim() || null : v ?? null);

export async function GET(_req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const route = ((await ctx.params).path ?? []).join("/");
  try {
    if (route === "profile") {
      const profile = await ensureProfile(user.id);
      const pref = (await db.select().from(preferences).where(eq(preferences.userId, user.id)).limit(1))[0];
      return ok({
        user: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
          emailVerified: user.emailVerified,
          hasPassword: user.hasPassword,
        },
        profile: { ...profile, completion: computeCompletion(profile) },
        preferences: pref ?? null,
      });
    }
    if (route === "preferences") {
      const pref = (await db.select().from(preferences).where(eq(preferences.userId, user.id)).limit(1))[0];
      return ok({ preferences: pref ?? null });
    }
    if (route === "resume") {
      const history = await db
        .select({ id: resumes.id, filename: resumes.filename, score: resumes.score, isActive: resumes.isActive, createdAt: resumes.createdAt, mimeType: resumes.mimeType, sizeBytes: resumes.sizeBytes })
        .from(resumes)
        .where(eq(resumes.userId, user.id))
        .orderBy(desc(resumes.createdAt))
        .limit(15);
      const active = await db.select().from(resumes).where(and(eq(resumes.userId, user.id), eq(resumes.isActive, true))).orderBy(desc(resumes.createdAt)).limit(1);
      return ok({ active: active[0] ?? null, history });
    }
    if (route === "db-report") {
      const report = await runDatabaseIntelAgent(user.id, "user");
      return ok({ report });
    }
    if (route === "export") {
      const [userRows, profileRows, prefRows, resumeRows, savedRows, appRows, notifRows, assessRows] = await Promise.all([
        db
          .select({
            id: users.id,
            email: users.email,
            fullName: users.fullName,
            role: users.role,
            hasPassword: users.hasPassword,
            emailVerifiedAt: users.emailVerifiedAt,
            createdAt: users.createdAt,
            lastLoginAt: users.lastLoginAt,
          })
          .from(users)
          .where(eq(users.id, user.id))
          .limit(1),
        db.select().from(studentProfiles).where(eq(studentProfiles.userId, user.id)).limit(1),
        db.select().from(preferences).where(eq(preferences.userId, user.id)).limit(1),
        db
          .select({
            id: resumes.id,
            filename: resumes.filename,
            mimeType: resumes.mimeType,
            sizeBytes: resumes.sizeBytes,
            extractedText: resumes.extractedText,
            analysis: resumes.analysis,
            score: resumes.score,
            isActive: resumes.isActive,
            createdAt: resumes.createdAt,
          })
          .from(resumes)
          .where(eq(resumes.userId, user.id))
          .orderBy(desc(resumes.createdAt)),
        db
          .select({
            opportunityId: savedOpportunities.opportunityId,
            savedAt: savedOpportunities.createdAt,
            title: opportunities.title,
            company: opportunities.company,
            externalUrl: opportunities.externalUrl,
          })
          .from(savedOpportunities)
          .innerJoin(opportunities, eq(opportunities.id, savedOpportunities.opportunityId))
          .where(eq(savedOpportunities.userId, user.id)),
        db
          .select({
            id: applications.id,
            status: applications.status,
            notes: applications.notes,
            coverLetter: applications.coverLetter,
            emailDraft: applications.emailDraft,
            appliedAt: applications.appliedAt,
            deadline: applications.deadline,
            updatedAt: applications.updatedAt,
            title: opportunities.title,
            company: opportunities.company,
            externalUrl: opportunities.externalUrl,
          })
          .from(applications)
          .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
          .where(eq(applications.userId, user.id)),
        db
          .select({ id: notifications.id, type: notifications.type, title: notifications.title, body: notifications.body, link: notifications.link, createdAt: notifications.createdAt, readAt: notifications.readAt })
          .from(notifications)
          .where(eq(notifications.userId, user.id))
          .orderBy(desc(notifications.createdAt))
          .limit(100),
        db
          .select({
            id: assessmentAttempts.id,
            title: assessmentAttempts.title,
            category: assessmentAttempts.category,
            difficulty: assessmentAttempts.difficulty,
            status: assessmentAttempts.status,
            totalQuestions: assessmentAttempts.totalQuestions,
            correctCount: assessmentAttempts.correctCount,
            score: assessmentAttempts.score,
            topicStats: assessmentAttempts.topicStats,
            startedAt: assessmentAttempts.startedAt,
            completedAt: assessmentAttempts.completedAt,
          })
          .from(assessmentAttempts)
          .where(eq(assessmentAttempts.userId, user.id))
          .orderBy(desc(assessmentAttempts.startedAt))
          .limit(100),
      ]);
      const exportPayload = {
        exportedAt: new Date().toISOString(),
        account: userRows[0] ?? null,
        profile: profileRows[0] ?? null,
        preferences: prefRows[0] ?? null,
        resumes: resumeRows,
        bookmarks: savedRows,
        applications: appRows,
        notifications: notifRows,
        assessments: assessRows,
      };
      await logAudit({ userId: user.id, action: "student.data_export", target: `user:${user.id}` });
      return new NextResponse(JSON.stringify(exportPayload, null, 2), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": 'attachment; filename="careerpilot-data-export.json"',
          "Cache-Control": "no-store",
        },
      });
    }
    return fail("Unknown student endpoint.", 404);
  } catch (e) {
    return serverError(`students.GET ${route}`, e);
  }
}

export async function PUT(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const route = ((await ctx.params).path ?? []).join("/");
  try {
    if (route === "profile") {
      const parsed = await parseJson(req, profileSchema);
      if (parsed.error) return parsed.error;
      const input = parsed.data;
      await ensureProfile(user.id);
      const normalized = recomputeSkills({ technicalSkills: input.technicalSkills, softSkills: input.softSkills });

      const patch: Record<string, unknown> = { updatedAt: new Date() };
      const setIf = (key: string, value: unknown) => {
        if (value !== undefined) patch[key] = value;
      };
      setIf("phone", nullable(input.phone));
      setIf("college", nullable(input.college));
      setIf("degree", nullable(input.degree));
      setIf("branch", nullable(input.branch));
      if (input.graduationYear !== undefined) patch.graduationYear = input.graduationYear;
      if (input.cgpa !== undefined) patch.cgpa = input.cgpa;
      setIf("location", nullable(input.location));
      if (input.preferredLocations) patch.preferredLocations = cleanStringList(input.preferredLocations, 20);
      if (input.workModes) patch.workModes = input.workModes;
      if (input.preferredDomains) patch.preferredDomains = cleanStringList(input.preferredDomains, 12);
      if (input.technicalSkills) patch.technicalSkills = normalized.technicalSkills;
      if (input.softSkills) patch.softSkills = normalized.softSkills;
      if (input.projects) patch.projects = input.projects.map((p) => ({ ...p, technologies: recomputeSkills({ technicalSkills: p.technologies }).technicalSkills }));
      if (input.certifications) patch.certifications = input.certifications;
      if (input.experience) patch.experience = input.experience;
      if (input.achievements) patch.achievements = cleanStringList(input.achievements, 20);
      if (input.githubUrl !== undefined) patch.githubUrl = input.githubUrl;
      if (input.linkedinUrl !== undefined) patch.linkedinUrl = input.linkedinUrl;
      if (input.leetcodeUrl !== undefined) patch.leetcodeUrl = input.leetcodeUrl;
      if (input.portfolioUrl !== undefined) patch.portfolioUrl = input.portfolioUrl;
      if (input.otherProfileUrl !== undefined) patch.otherProfileUrl = input.otherProfileUrl;
      setIf("targetRole", nullable(input.targetRole));
      if (input.yearsExperience !== undefined) patch.yearsExperience = input.yearsExperience;
      setIf("headline", nullable(input.headline));

      const { profile, completion } = await db.transaction(async (tx) => {
        if (input.fullName) {
          await tx.update(users).set({ fullName: input.fullName, updatedAt: new Date() }).where(eq(users.id, user.id));
        }
        const updated = await tx.update(studentProfiles).set(patch).where(eq(studentProfiles.userId, user.id)).returning();
        const nextProfile = updated[0]!;
        const nextCompletion = computeCompletion(nextProfile);
        await tx.update(studentProfiles).set({ completion: nextCompletion }).where(eq(studentProfiles.userId, user.id));
        return { profile: nextProfile, completion: nextCompletion };
      });
      await logAudit({ userId: user.id, action: "profile.update", target: `user:${user.id}`, ip: clientIp(req) });
      let matchesUpdated = 0;
      try {
        matchesUpdated = await runMatchingAgent(user.id, { triggeredBy: "profile_update" });
      } catch (e) {
        console.error("[careerpilot:profile_match]", e instanceof Error ? e.message : e);
      }
      return ok({
        profile: { ...profile, completion },
        matchesUpdated,
        requiredCompletion: MIN_DISCOVERY_COMPLETION,
        discoveryUnlocked: completion >= MIN_DISCOVERY_COMPLETION,
      });
    }

    if (route === "preferences") {
      const parsed = await parseJson(req, preferencesSchema);
      if (parsed.error) return parsed.error;
      const input = parsed.data;
      await db.insert(preferences).values({ userId: user.id }).onConflictDoNothing();
      const patch: Record<string, unknown> = { updatedAt: new Date() };
      for (const key of ["inAppNotifications", "emailNotifications", "notifyMinScore", "securityAlerts", "discoveryIntervalMinutes", "pausedDiscovery"] as const) {
        if (input[key] !== undefined) patch[key] = input[key];
      }
      if (input.matchWeights) patch.matchWeights = normalizeWeights(input.matchWeights);
      const updated = await db.update(preferences).set(patch).where(eq(preferences.userId, user.id)).returning();
      let matchesUpdated = 0;
      if (input.matchWeights) {
        try {
          matchesUpdated = await runMatchingAgent(user.id, { triggeredBy: "preferences_update" });
        } catch (e) {
          console.error("[careerpilot:prefs_match]", e instanceof Error ? e.message : e);
        }
      }
      return ok({ preferences: updated[0], matchesUpdated });
    }

    return fail("Unknown student endpoint.", 405);
  } catch (e) {
    return serverError(`students.PUT ${route}`, e);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const route = ((await ctx.params).path ?? []).join("/");
  const ip = clientIp(req);

  try {
    if (route === "resume") {
      const limited = await checkRateLimit(`resume:${user.id}`, 12, 60 * 60_000);
      if (!limited.allowed) return tooMany(limited.retryAfter);
      const contentType = req.headers.get("content-type") ?? "";
      let buffer: Buffer;
      let filename = "resume";
      let mimeType = "application/pdf";
      if (contentType.includes("multipart/form-data")) {
        const form = await req.formData().catch(() => null);
        if (!form) return fail("Could not read the uploaded form.", 400);
        const file = form.get("file");
        if (!(file instanceof File)) return fail("Attach a PDF or DOCX file in the 'file' field.", 400);
        if (file.size === 0) return fail("The uploaded file is empty.", 422);
        if (file.size > MAX_RESUME_BYTES) return fail("File is larger than the 5 MB limit.", 422);
        filename = (file.name || "resume").replace(/[\r\n\0<>:"/\\|?*]+/g, "_").trim().slice(0, 180) || "resume";
        mimeType = file.type || "application/octet-stream";
        buffer = Buffer.from(await file.arrayBuffer());
      } else {
        const parsed = await parseJson(req, z.object({ text: z.string().min(120).max(120_000), filename: z.string().max(120).optional() }));
        if (parsed.error) return parsed.error;
        buffer = Buffer.from(parsed.data.text, "utf8");
        filename = (parsed.data.filename ?? "pasted-resume.txt").replace(/[\r\n\0<>:"/\\|?*]+/g, "_").trim().slice(0, 180) || "pasted-resume.txt";
        mimeType = "text/plain";
      }

      let text: string;
      let ocrUsed = false;
      if (mimeType === "text/plain" || filename.toLowerCase().endsWith(".txt")) {
        const sample = buffer.subarray(0, 4096);
        const hasBinaryBytes = sample.some((byte) => byte === 0 || (byte < 32 && byte !== 9 && byte !== 10 && byte !== 13));
        if (hasBinaryBytes) return fail("Plain-text resume uploads must not contain binary data.", 422);
        text = buffer.toString("utf8").slice(0, 120_000);
        if (text.trim().length < 80) return fail("The resume text is too short to analyse.", 422);
      } else {
        try {
          const parsedFile = await parseResume(buffer, mimeType, filename);
          text = parsedFile.text;
          ocrUsed = Boolean(parsedFile.ocrUsed);
        } catch (e) {
          if (e instanceof ResumeParseError) return fail(e.message, 422);
          throw e;
        }
      }

      const analysis = await analyzeResume(text, { userId: user.id, triggeredBy: "user" });
      if (ocrUsed) {
        analysis.notes = [
          ...analysis.notes,
          "Recovered text from scanned PDF images using OCR. Review every extracted field before applying.",
        ];
      }
      const saved = await db.transaction(async (tx) => {
        await tx.update(resumes).set({ isActive: false }).where(and(eq(resumes.userId, user.id), eq(resumes.isActive, true)));
        const [inserted] = await tx
          .insert(resumes)
          .values({
            userId: user.id,
            filename,
            mimeType,
            sizeBytes: buffer.byteLength,
            extractedText: text,
            analysis: analysis as unknown as Record<string, unknown>,
            score: analysis.score,
            isActive: true,
          })
          .returning();
        return inserted!;
      });
      await logAudit({ userId: user.id, action: "resume.upload", target: `resume:${saved.id}`, ip, meta: { score: analysis.score, ocrUsed } });
      return ok({ resume: { id: saved.id, filename: saved.filename, score: saved.score, createdAt: saved.createdAt }, analysis, ocrUsed }, 201);
    }

    const pathParts = (await ctx.params).path ?? [];
    if (pathParts.length === 3 && pathParts[0] === "resume" && pathParts[2] === "activate") {
      const resumeId = Number(pathParts[1]);
      if (!Number.isInteger(resumeId) || resumeId <= 0) return fail("Invalid resume id.", 400);
      const target = (await db.select().from(resumes).where(and(eq(resumes.id, resumeId), eq(resumes.userId, user.id))).limit(1))[0];
      if (!target) return fail("Resume not found.", 404);
      const active = await db.transaction(async (tx) => {
        await tx.update(resumes).set({ isActive: false }).where(and(eq(resumes.userId, user.id), eq(resumes.isActive, true)));
        const [activated] = await tx
          .update(resumes)
          .set({ isActive: true })
          .where(and(eq(resumes.id, resumeId), eq(resumes.userId, user.id)))
          .returning();
        return activated!;
      });
      await logAudit({ userId: user.id, action: "resume.activate", target: `resume:${resumeId}`, ip });
      return ok({ active });
    }

    if (route === "resume/apply") {
      const parsed = await parseJson(
        req,
        z.object({
          resumeId: z.number().int().positive().optional(),
          technicalSkills: z.array(z.string().max(60)).max(80).optional(),
          softSkills: z.array(z.string().max(60)).max(30).optional(),
          education: z
            .object({
              degree: z.string().max(120).nullable().optional(),
              branch: z.string().max(120).nullable().optional(),
              college: z.string().max(180).nullable().optional(),
              graduationYear: z.number().int().min(1990).max(2040).nullable().optional(),
              cgpa: z.number().min(0).max(10).nullable().optional(),
            })
            .optional(),
          projects: z.array(projectItemSchema).max(PROJECT_LIMITS.maxProjects).optional(),
          certifications: z.array(z.object({ name: z.string().max(160), issuer: z.string().max(120).nullable().optional(), url: optionalHttpUrlField })).max(20).optional(),
          experience: z.array(z.object({ company: z.string().max(160), role: z.string().max(140), period: z.string().max(60).nullable().optional() })).max(15).optional(),
          achievements: z.array(z.string().max(300)).max(20).optional(),
          githubUrl: urlField,
          linkedinUrl: urlField,
          leetcodeUrl: urlField,
        }),
      );
      if (parsed.error) return parsed.error;
      const input = parsed.data;
      await ensureProfile(user.id);
      const current = (await db.select().from(studentProfiles).where(eq(studentProfiles.userId, user.id)).limit(1))[0]!;
      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if (input.technicalSkills) {
        patch.technicalSkills = recomputeSkills({ technicalSkills: [...(current.technicalSkills ?? []), ...input.technicalSkills] }).technicalSkills;
      }
      if (input.softSkills) {
        patch.softSkills = recomputeSkills({ softSkills: [...(current.softSkills ?? []), ...input.softSkills] }).softSkills;
      }
      if (input.education) {
        const e = input.education;
        if (e.degree && !current.degree) patch.degree = e.degree;
        if (e.branch && !current.branch) patch.branch = e.branch;
        if (e.college && !current.college) patch.college = e.college;
        if (e.graduationYear && !current.graduationYear) patch.graduationYear = e.graduationYear;
        if (e.cgpa && !current.cgpa) patch.cgpa = e.cgpa;
      }
      if (input.projects) {
        const existing = current.projects ?? [];
        const titles = new Set(existing.map((p) => p.title.toLowerCase()));
        patch.projects = [...existing, ...input.projects.filter((p) => !titles.has(p.title.toLowerCase()))].slice(0, 15);
      }
      if (input.certifications) {
        const existing = current.certifications ?? [];
        const names = new Set(existing.map((c) => c.name.toLowerCase()));
        patch.certifications = [...existing, ...input.certifications.map((c) => ({ name: c.name, issuer: c.issuer ?? undefined, url: c.url })).filter((c) => !names.has(c.name.toLowerCase()))].slice(0, 20);
      }
      if (input.experience) {
        const existing = current.experience ?? [];
        const keys = new Set(existing.map((x) => `${x.company}|${x.role}`.toLowerCase()));
        patch.experience = [...existing, ...input.experience.map((x) => ({ company: x.company, role: x.role, period: x.period ?? undefined }))].filter((x) => !keys.has(`${x.company}|${x.role}`.toLowerCase())).slice(0, 15);
      }
      if (input.achievements) patch.achievements = cleanStringList([...(current.achievements ?? []), ...input.achievements], 20);
      if (input.githubUrl && !current.githubUrl) patch.githubUrl = input.githubUrl;
      if (input.linkedinUrl && !current.linkedinUrl) patch.linkedinUrl = input.linkedinUrl;
      if (input.leetcodeUrl && !current.leetcodeUrl) patch.leetcodeUrl = input.leetcodeUrl;
      if (Object.keys(patch).length <= 1) return fail("Nothing to apply.", 400);
      const updated = await db.update(studentProfiles).set(patch).where(eq(studentProfiles.userId, user.id)).returning();
      const completion = computeCompletion(updated[0]!);
      await db.update(studentProfiles).set({ completion }).where(eq(studentProfiles.userId, user.id));
      await logAudit({ userId: user.id, action: "resume.apply_to_profile", target: `resume:${input.resumeId ?? "active"}`, ip });
      let matchesUpdated = 0;
      try {
        matchesUpdated = await runMatchingAgent(user.id, { triggeredBy: "resume_apply" });
      } catch (e) {
        console.error("[careerpilot:resume_apply_match]", e instanceof Error ? e.message : e);
      }
      return ok({
        profile: { ...updated[0]!, completion },
        matchesUpdated,
        requiredCompletion: MIN_DISCOVERY_COMPLETION,
        discoveryUnlocked: completion >= MIN_DISCOVERY_COMPLETION,
      });
    }

    return fail("Unknown student endpoint.", 404);
  } catch (e) {
    return serverError(`students.POST ${route}`, e);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const pathParts = (await ctx.params).path ?? [];
  try {
    if (pathParts.length === 2 && pathParts[0] === "resume") {
      const resumeId = Number(pathParts[1]);
      if (!Number.isInteger(resumeId) || resumeId <= 0) return fail("Invalid resume id.", 400);
      const deleted = await db.transaction(async (tx) => {
        const rows = await tx
          .delete(resumes)
          .where(and(eq(resumes.id, resumeId), eq(resumes.userId, user.id)))
          .returning();
        const removed = rows[0];
        if (!removed) return null;
        if (removed.isActive) {
          const newest = await tx
            .select({ id: resumes.id })
            .from(resumes)
            .where(eq(resumes.userId, user.id))
            .orderBy(desc(resumes.createdAt))
            .limit(1);
          if (newest[0]) {
            await tx.update(resumes).set({ isActive: true }).where(eq(resumes.id, newest[0].id));
          }
        }
        return removed;
      });
      if (!deleted) return fail("Resume not found.", 404);
      await logAudit({ userId: user.id, action: "resume.delete", target: `resume:${resumeId}`, ip: clientIp(req) });
      return ok({ ok: true, deletedId: resumeId });
    }
    return fail("Unknown student endpoint.", 404);
  } catch (e) {
    return serverError(`students.DELETE ${pathParts.join("/")}`, e);
  }
}
