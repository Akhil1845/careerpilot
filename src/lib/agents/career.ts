import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { studentProfiles } from "@/db/schema";
import { FALLBACK_RESOURCE, RESOURCES, ROLES, ROLE_BY_KEY, roleScore } from "@/lib/skills";
import { aiStatus, completeJson } from "@/lib/ai/provider";
import { withAgentRun } from "@/lib/agents/run";
import { z } from "zod";

export type SkillGap = {
  skill: string;
  importance: "critical" | "important";
  category: string;
  resources: { label: string; url: string }[];
};

export type SkillGapReport = {
  targetRole: { key: string; title: string; summary: string } | null;
  targetRoleSource: "profile" | "inferred" | "none";
  detectedSkills: string[];
  matchedSkills: string[];
  gaps: SkillGap[];
  readiness: number;
  roleFits: { key: string; title: string; score: number; matched: string[]; missing: string[] }[];
  recommendations: { projects: { title: string; description: string; stack: string }[]; certifications: { name: string; url: string; why: string }[] };
  engine: "deterministic" | "llm";
  provider: string;
  generatedAt: string;
};

const CERTIFICATIONS: { name: string; url: string; why: string; roles: string[] }[] = [
  { name: "AWS Certified Cloud Practitioner", url: "https://aws.amazon.com/certification/certified-cloud-practitioner/", why: "Entry-level cloud credential that recruiters recognise for backend/DevOps internships.", roles: ["devops_cloud", "java_backend", "python_backend"] },
  { name: "Microsoft Azure Fundamentals (AZ-900)", url: "https://learn.microsoft.com/en-us/credentials/certifications/azure-fundamentals/", why: "Covers cloud concepts and Azure pricing/SLA basics; useful for roles that mention Azure.", roles: ["devops_cloud", "fullstack_js", "java_backend"] },
  { name: "freeCodeCamp Responsive Web Design", url: "https://www.freecodecamp.org/learn/2022/responsive-web-design/", why: "Free, project-based certification that demonstrates HTML/CSS fundamentals.", roles: ["frontend", "fullstack_js"] },
  { name: "Google Data Analytics Professional Certificate", url: "https://www.coursera.org/professional-certificates/google-data-analytics", why: "Covers SQL, spreadsheets and visualisation with a portfolio capstone.", roles: ["data_analyst"] },
  { name: "Machine Learning Specialization (DeepLearning.AI)", url: "https://www.coursera.org/specializations/machine-learning-introduction", why: "Structured ML fundamentals with graded labs.", roles: ["ml_engineer", "python_backend"] },
  { name: "Meta Front-End Developer Professional Certificate", url: "https://www.coursera.org/professional-certificates/meta-front-end-developer", why: "React-focused, project-based; aligned with front-end internship requirements.", roles: ["frontend", "fullstack_js"] },
];

function resourcesFor(skill: string) {
  return RESOURCES[skill] ?? [FALLBACK_RESOURCE];
}

export function computeSkillGap(profileSkills: string[], targetRoleKey: string | null): Omit<SkillGapReport, "engine" | "provider" | "generatedAt"> {
  const skills = profileSkills;
  const fits = ROLES.map((role) => {
    const r = roleScore(role, skills);
    return { key: role.key, title: role.title, score: r.score, matched: r.matched, missing: r.missing };
  }).sort((a, b) => b.score - a.score);

  let role = targetRoleKey ? ROLE_BY_KEY.get(targetRoleKey) : undefined;
  let source: SkillGapReport["targetRoleSource"] = role ? "profile" : "inferred";
  if (!role) {
    const best = fits[0];
    role = best ? ROLE_BY_KEY.get(best.key) : undefined;
    if (!role) source = "none";
  }

  const gaps: SkillGap[] = [];
  let matchedSkills: string[] = [];
  let readiness = 0;
  if (role) {
    const r = roleScore(role, skills);
    readiness = r.score;
    matchedSkills = r.matched;
    const have = new Set(skills.map((s) => s.toLowerCase()));
    for (const s of role.core) if (!have.has(s.toLowerCase())) gaps.push({ skill: s, importance: "critical", category: "Core requirement", resources: resourcesFor(s) });
    for (const s of role.advanced) if (!have.has(s.toLowerCase())) gaps.push({ skill: s, importance: "important", category: "Strongly preferred", resources: resourcesFor(s) });
  }

  const certifications = CERTIFICATIONS.filter((c) => !role || c.roles.includes(role!.key)).slice(0, 3).map(({ name, url, why }) => ({ name, url, why }));

  return {
    targetRole: role ? { key: role.key, title: role.title, summary: role.summary } : null,
    targetRoleSource: source,
    detectedSkills: skills,
    matchedSkills,
    gaps: gaps.slice(0, 14),
    readiness,
    roleFits: fits.slice(0, 6),
    recommendations: { projects: role?.projects ?? [], certifications },
  };
}

const adviceSchema = z.object({ advice: z.array(z.string()).max(6) });

export async function runCareerGuidanceAgent(profileSkills: string[], targetRoleKey: string | null, opts: { userId?: number | null; triggeredBy?: string } = {}): Promise<SkillGapReport> {
  const { result } = await withAgentRun("career_guidance", { triggeredBy: opts.triggeredBy ?? "user", userId: opts.userId ?? null }, async (log) => {
    const base = computeSkillGap(profileSkills, targetRoleKey);
    let advice: string[] = [];
    let provider = "deterministic";
    let engine: SkillGapReport["engine"] = "deterministic";
    const status = await aiStatus();
    if (status.mode === "llm" && base.targetRole) {
      const res = await completeJson({
        system: "You are a career coach for computer-science students. Use ONLY the skills and gaps provided. Never invent experience. Output JSON only.",
        prompt: `Target role: ${base.targetRole.title}. Current skills: ${base.detectedSkills.join(", ") || "none listed"}. Missing: ${base.gaps.map((g) => g.skill).join(", ") || "none"}. Return JSON {"advice": [up to 5 short, specific coaching points about sequencing and evidence to build]}.`,
        schema: adviceSchema,
        maxTokens: 600,
      });
      if (res.data) {
        advice = res.data.advice;
        provider = res.provider;
        engine = "llm";
      }
    }
    const report: SkillGapReport = { ...base, engine, provider, generatedAt: new Date().toISOString(), ...(advice.length ? { recommendations: { ...base.recommendations, certifications: base.recommendations.certifications } } : {}) };
    log(`Skill-gap analysis for ${base.targetRole?.title ?? "no target role"}: readiness ${base.readiness}%, ${base.gaps.length} gap(s).`, { readiness: base.readiness, gaps: base.gaps.length, engine });
    // keep the LLM advice attached for callers that want to display it
    return { report, advice };
  });
  return { ...result.report, advice: result.advice } as SkillGapReport & { advice: string[] };
}

export type RoadmapPhase = {
  window: string;
  focus: string;
  skills: { skill: string; why: string; resources: { label: string; url: string }[] }[];
  deliverable: string;
};

export type Roadmap = {
  targetRole: { key: string; title: string } | null;
  totalDays: number;
  gapCount: number;
  phases: RoadmapPhase[];
  milestones: string[];
  projects: { title: string; description: string; stack: string }[];
  engine: "deterministic" | "llm";
  notes: string[];
  generatedAt: string;
};

/** Deterministic learning plan generator. Resource links are genuine documentation URLs. */
export function buildRoadmap(profileSkills: string[], targetRoleKey: string | null, days: 30 | 60 | 90 = 30): Roadmap {
  const gap = computeSkillGap(profileSkills, targetRoleKey);
  const role = gap.targetRole ? ROLE_BY_KEY.get(gap.targetRole.key) : undefined;
  const ordered = [...gap.gaps].sort((a, b) => (a.importance === b.importance ? 0 : a.importance === "critical" ? -1 : 1));
  const weeks = Math.floor(days / 7);
  const perWeek = Math.max(1, Math.ceil(ordered.length / Math.max(1, weeks - 1)));
  const phases: RoadmapPhase[] = [];

  for (let w = 0; w < weeks; w += 1) {
    const slice = ordered.slice(w * perWeek, (w + 1) * perWeek);
    if (slice.length === 0) break;
    const isLast = w === weeks - 1;
    phases.push({
      window: `Week ${w + 1}`,
      focus: isLast ? "Portfolio proof: ship one project end to end and document it." : `Build working knowledge of ${slice.map((s) => s.skill).join(" and ")}.`,
      skills: slice.map((s) => ({
        skill: s.skill,
        why: s.importance === "critical" ? `Listed as a core requirement for ${gap.targetRole?.title ?? "your target role"}.` : `Frequently requested alongside the core stack for ${gap.targetRole?.title ?? "your target role"}.`,
        resources: s.resources,
      })),
      deliverable: isLast ? "A deployed or repository-hosted project with a README that explains the architecture and trade-offs." : `A small exercise that uses ${slice.map((s) => s.skill).join(", ")} and is committed to GitHub.`,
    });
  }

  if (phases.length === 0) {
    phases.push({
      window: "Week 1",
      focus: gap.targetRole ? `Your profile already covers the core stack for ${gap.targetRole.title}. Focus on evidence: ship one project and write it up.` : "Set a target role in your profile so the roadmap can be personalised.",
      skills: [],
      deliverable: gap.targetRole ? "One published project and an updated resume with measurable outcomes." : "Choose a target role from the Skill Gap Analyzer.",
    });
  }

  const milestones = [
    "Every week: commit code for at least 4 days and push it to GitHub.",
    "Every week: solve 6–8 data-structure problems if your target role is engineering.",
    gap.gaps.length > 0 ? `Add at least ${Math.min(3, gap.gaps.length)} of the missing skills to your resume only after you can show them in code.` : "Keep your resume current with the projects you finish.",
    "End of plan: re-run the Resume Analysis and the Skill Gap Analyzer to measure the delta.",
  ];

  return {
    targetRole: gap.targetRole ? { key: gap.targetRole.key, title: gap.targetRole.title } : null,
    totalDays: days,
    gapCount: gap.gaps.length,
    phases,
    milestones,
    projects: gap.recommendations.projects,
    engine: "deterministic",
    notes: [
      "Sequencing is computed from the role's required skills and what your profile is missing; no generative model was needed.",
      "Resource links point to official documentation or established free learning material.",
    ],
    generatedAt: new Date().toISOString(),
  };
}

export async function profileSkillsFor(userId: number): Promise<{ skills: string[]; targetRole: string | null }> {
  const rows = await db.select({ skills: studentProfiles.technicalSkills, targetRole: studentProfiles.targetRole }).from(studentProfiles).where(eq(studentProfiles.userId, userId)).limit(1);
  return { skills: rows[0]?.skills ?? [], targetRole: rows[0]?.targetRole ?? null };
}

export function roleKeyFromTitle(title: string | null): string | null {
  if (!title) return null;
  const hit = ROLES.find((r) => r.title.toLowerCase() === title.toLowerCase() || r.key === title.toLowerCase());
  return hit?.key ?? null;
}
