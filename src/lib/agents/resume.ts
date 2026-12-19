import "server-only";
import { z } from "zod";
import { ROLES, SKILLS, extractSkillsFromText, normalizeSkill, roleScore, skillCategory } from "@/lib/skills";
import { aiStatus, completeJson } from "@/lib/ai/provider";
import { withAgentRun } from "@/lib/agents/run";

export const resumeAnalysisSchema = z.object({
  engine: z.enum(["deterministic", "llm"]),
  provider: z.string(),
  score: z.number(),
  atsScore: z.number(),
  wordCount: z.number(),
  contact: z.object({
    email: z.string().nullable(),
    phone: z.string().nullable(),
    github: z.string().nullable(),
    linkedin: z.string().nullable(),
    leetcode: z.string().nullable(),
    portfolio: z.string().nullable(),
  }),
  skills: z.object({
    technical: z.array(z.string()),
    soft: z.array(z.string()),
    byCategory: z.record(z.string(), z.array(z.string())),
  }),
  education: z.object({
    degree: z.string().nullable(),
    branch: z.string().nullable(),
    college: z.string().nullable(),
    graduationYear: z.number().nullable(),
    cgpa: z.number().nullable(),
  }),
  experience: z.array(z.object({ role: z.string(), company: z.string(), period: z.string().nullable() })),
  projects: z.array(z.object({ title: z.string(), description: z.string(), technologies: z.array(z.string()) })),
  certifications: z.array(z.object({ name: z.string(), issuer: z.string().nullable() })),
  achievements: z.array(z.string()),
  sectionsFound: z.array(z.string()),
  missingInformation: z.array(z.string()),
  suggestions: z.array(z.object({ area: z.string(), priority: z.enum(["high", "medium", "low"]), message: z.string() })),
  ats: z.object({ passes: z.array(z.string()), issues: z.array(z.string()) }),
  roleSuitability: z.array(z.object({ role: z.string(), score: z.number(), matched: z.array(z.string()), missing: z.array(z.string()) })),
  improvements: z.array(z.string()),
  analyzedAt: z.string(),
  notes: z.array(z.string()),
});

export type ResumeAnalysis = z.infer<typeof resumeAnalysisSchema>;

const HEADINGS: Record<string, string[]> = {
  summary: ["summary", "objective", "profile", "about me", "career objective"],
  education: ["education", "academic", "academics", "qualification", "qualifications", "academic background"],
  experience: ["experience", "work experience", "internship", "internships", "employment", "professional experience", "work history"],
  projects: ["projects", "project", "academic projects", "personal projects", "key projects"],
  skills: ["skills", "technical skills", "technologies", "tech stack", "core competencies", "skill set"],
  certifications: ["certifications", "certification", "courses", "licenses", "training"],
  achievements: ["achievements", "awards", "accomplishments", "honors", "positions of responsibility", "extra curricular", "extracurricular"],
};

function findSection(text: string, keys: string[]): string {
  const lines = text.split(/\r?\n/);
  const lower = lines.map((l) => l.trim().toLowerCase().replace(/[^a-z& ]/g, "").trim());
  let start = -1;
  for (let i = 0; i < lower.length; i += 1) {
    const line = lower[i]!;
    if (!line || line.length > 45) continue;
    if (keys.some((k) => line === k || line.startsWith(`${k} `) || line === `${k}:`)) {
      start = i;
      break;
    }
  }
  if (start === -1) return "";
  const collected: string[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const raw = lines[i]!;
    const norm = raw.trim().toLowerCase().replace(/[^a-z& ]/g, "").trim();
    const isHeading = norm.length > 0 && norm.length <= 40 && Object.values(HEADINGS).flat().includes(norm);
    if (isHeading && collected.length > 0) break;
    if (isHeading && collected.length === 0 && i > start + 1) break;
    collected.push(raw);
    if (collected.length > 200) break;
  }
  return collected.join("\n").trim();
}

function bulletEntries(block: string): string[] {
  return block
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s•●▪◦*\-–—]+/, "").trim())
    .filter((l) => l.length > 2);
}

const DEGREES = ["b.tech", "btech", "b.e.", "b.e", "bachelor", "b.sc", "bsc", "bca", "m.tech", "mtech", "m.e.", "master", "m.sc", "msc", "mca", "mba", "ph.d", "phd", "diploma", "intermediate", "12th", "10th"];
const BRANCHES = ["computer science", "information technology", "cse", "it ", "ece", "electrical", "electronics", "mechanical", "civil", "artificial intelligence", "data science", "ai & ml", "ai and ml", "software engineering", "mathematics", "statistics"];

function firstMatch(text: string, re: RegExp): string | null {
  const m = text.match(re);
  return m ? m[0] : null;
}

/** Deterministic resume analysis — no LLM involved. */
export function analyzeResumeDeterministic(text: string): ResumeAnalysis {
  const lower = text.toLowerCase();
  const words = text.split(/\s+/).filter(Boolean);

  const email = firstMatch(text, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  const phone = firstMatch(text, /(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{3,5}\)?[\s.-]?)?\d{3}[\s.-]?\d{4}\b/);
  const github = firstMatch(text, /(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9_.-]+/i);
  const linkedin = firstMatch(text, /(?:https?:\/\/)?(?:www\.)?linkedin\.com\/(?:in|pub)\/[A-Za-z0-9_/.-]+/i);
  const leetcode = firstMatch(text, /(?:https?:\/\/)?(?:www\.)?leetcode\.com\/(?:u\/)?[A-Za-z0-9_.-]+/i);
  const portfolio = firstMatch(text, /(?:https?:\/\/)?(?:www\.)?[A-Za-z0-9-]+\.(?:dev|me|io|vercel\.app|netlify\.app)\b/i);

  const allSkills = extractSkillsFromText(text);
  const technical = allSkills.filter((s) => !["Communication", "Problem Solving", "Teamwork", "Leadership", "Time Management", "Adaptability"].includes(s));
  const soft = allSkills.filter((s) => ["Communication", "Problem Solving", "Teamwork", "Leadership", "Time Management", "Adaptability"].includes(s));
  const byCategory: Record<string, string[]> = {};
  for (const s of allSkills) {
    const cat = skillCategory(s);
    byCategory[cat] = [...(byCategory[cat] ?? []), s];
  }

  const eduBlock = findSection(text, HEADINGS.education!) || text;
  const degree =
    DEGREES.map((d) => firstMatch(eduBlock.toLowerCase(), new RegExp(`\\b${d.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b[^\\n,;]*`))).find(Boolean) ??
    firstMatch(eduBlock, /\b(?:B\.E\.|BE|M\.E\.|ME)\b[^\n,;]*/) ??
    null;
  const branchRaw = BRANCHES.find((b) => eduBlock.toLowerCase().includes(b.trim()));
  const branch = branchRaw ? branchRaw.trim().replace(/\b\w/g, (c) => c.toUpperCase()) : null;
  const cgpaMatch = eduBlock.match(/(?:cgpa|gpa|percentage)\s*[:\-]?\s*(\d{1,2}(?:\.\d{1,2})?)/i);
  const cgpa = cgpaMatch ? Number(cgpaMatch[1]) : null;
  const gradMatch = eduBlock.match(/\b(20\d{2})\b/);
  const graduationYear = gradMatch ? Number(gradMatch[1]) : null;
  const college = (() => {
    const lines = eduBlock.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const hit = lines.find((l) => /(college|university|institute|school|academy)/i.test(l));
    return hit ? hit.replace(/^[^\w]+/, "").slice(0, 120) : null;
  })();

  const expBlock = findSection(text, HEADINGS.experience!);
  const experience = bulletEntries(expBlock)
    .filter((l) => l.length > 6 && /(intern|engineer|developer|analyst|associate|trainee|freelance|volunteer|lead)/i.test(l))
    .slice(0, 6)
    .map((l) => {
      const period = firstMatch(l, /(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*\d{4}\s*[-–to]+\s*(?:present|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*\d{4})/i) ?? firstMatch(l, /\b20\d{2}\s*[-–]\s*(?:20\d{2}|present)\b/i);
      const parts = l.split(/\s+at\s+|\s*[|–—]\s*|\s+-\s+/i);
      const role = (parts[0] ?? l).trim().slice(0, 90);
      const company = (parts[1] ?? "").trim().slice(0, 90);
      return { role, company, period };
    });

  const projBlock = findSection(text, HEADINGS.projects!);
  const projects = bulletEntries(projBlock)
    .filter((l) => l.length > 12)
    .slice(0, 6)
    .map((l) => {
      const [titlePart, ...rest] = l.split(/[:–—-]\s+/);
      const title = (titlePart ?? l).trim().slice(0, 110);
      const description = (rest.join(" ") || l).trim().slice(0, 400);
      return { title, description, technologies: extractSkillsFromText(l) };
    });

  const certBlock = findSection(text, HEADINGS.certifications!);
  const certifications = bulletEntries(certBlock)
    .filter((l) => l.length > 5)
    .slice(0, 8)
    .map((l) => {
      const issuerMatch = l.match(/\b(?:by|from)\s+([A-Za-z0-9 .&]+)/i);
      return { name: l.split(/\s+by\s+|\s+from\s+/i)[0]!.trim().slice(0, 120), issuer: issuerMatch ? issuerMatch[1]!.trim().slice(0, 80) : null };
    });

  const achBlock = findSection(text, HEADINGS.achievements!);
  const achievements = bulletEntries(achBlock)
    .filter((l) => l.length > 6)
    .slice(0, 8);

  const sectionsFound = Object.entries(HEADINGS)
    .filter(([, keys]) => findSection(text, keys).length > 0)
    .map(([name]) => name);

  /** ---------------------------- scoring (deterministic) ---------------------------- */
  const has = (v: unknown) => Boolean(v);
  const scoreParts: { label: string; got: number; max: number; note: string }[] = [
    { label: "Contact details", got: (has(email) ? 4 : 0) + (has(phone) ? 3 : 0) + (has(github) || has(linkedin) ? 3 : 0), max: 10, note: "Email, phone and at least one professional profile link." },
    { label: "Technical skills", got: Math.min(20, technical.length * 1.7), max: 20, note: `${technical.length} technical skills detected from the resume text.` },
    { label: "Projects", got: Math.min(20, projects.length * 7 + projects.filter((p) => p.technologies.length > 0).length * 2), max: 20, note: `${projects.length} project entries with technologies listed.` },
    { label: "Experience", got: Math.min(15, experience.length * 8), max: 15, note: `${experience.length} experience/internship entries detected.` },
    { label: "Education detail", got: (has(degree) ? 4 : 0) + (has(branch) ? 2 : 0) + (has(graduationYear) ? 2 : 0) + (has(cgpa) ? 2 : 0), max: 10, note: "Degree, branch, graduation year and CGPA." },
    { label: "Quantified impact", got: Math.min(10, (text.match(/\b\d+(?:\.\d+)?\s?(?:%|percent|x|users|ms|tokens|records|repos|projects)\b/gi)?.length ?? 0) * 2.5), max: 10, note: "Numbers and percentages that prove impact." },
    { label: "Section structure", got: Math.min(10, sectionsFound.length * 1.7), max: 10, note: `${sectionsFound.length} standard sections found.` },
    { label: "Length", got: words.length >= 200 && words.length <= 950 ? 5 : words.length < 200 ? 2 : 3, max: 5, note: `Resume contains ${words.length} words (recommended 200–950).` },
  ];
  const rawScore = scoreParts.reduce((acc, p) => acc + p.got, 0);
  const score = Math.max(0, Math.min(100, Math.round(rawScore)));

  /** ---------------------------- ATS checklist ---------------------------- */
  const atsPasses: string[] = [];
  const atsIssues: string[] = [];
  if (email) atsPasses.push("Contact email is present and machine-readable.");
  else atsIssues.push("No email address detected — ATS parsers use this as the primary contact field.");
  if (technical.length >= 5) atsPasses.push("Technical skills are explicitly listed as keywords.");
  else atsIssues.push("Fewer than 5 recognised technical skills found. Add a dedicated skills section with concrete technologies.");
  if (sectionsFound.includes("education")) atsPasses.push("Standard 'Education' heading detected.");
  else atsIssues.push("Could not find an Education section heading — use a plain heading such as 'Education'.");
  if (sectionsFound.includes("experience") || sectionsFound.includes("projects")) atsPasses.push("Experience or Projects section detected.");
  else atsIssues.push("Neither an Experience nor a Projects section heading was detected.");
  if (/\b(20\d{2})\b/.test(text)) atsPasses.push("Dates use a four-digit year format.");
  else atsIssues.push("No four-digit years found. Add start/end dates to education and experience entries.");
  if (github || linkedin) atsPasses.push("Professional profile link detected.");
  else atsIssues.push("No GitHub or LinkedIn link found.");
  if (/\b\d+\s?%|\b\d+x\b/i.test(text)) atsPasses.push("Quantified achievements found.");
  else atsIssues.push("No measurable outcomes found. Quantify results (for example 'reduced query time by 40%').");
  const atsScore = Math.round((atsPasses.length / (atsPasses.length + atsIssues.length)) * 100);

  /** ---------------------------- role suitability ---------------------------- */
  const roleSuitability = ROLES.map((role) => {
    const r = roleScore(role, technical);
    return { role: role.title, score: r.score, matched: r.matched.slice(0, 12), missing: r.missing.slice(0, 12) };
  })
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);

  /** ---------------------------- suggestions ---------------------------- */
  const suggestions: { area: string; priority: "high" | "medium" | "low"; message: string }[] = [];
  const push = (area: string, priority: "high" | "medium" | "low", message: string) => suggestions.push({ area, priority, message });
  if (!github && !linkedin) push("Links", "high", "Add your GitHub and LinkedIn URLs in the header so recruiters can verify your work.");
  if (technical.length < 6) push("Skills", "high", "List the concrete languages, frameworks and databases you have used — grouped by category.");
  if (projects.length < 2) push("Projects", "high", "Add at least two projects with the problem, your stack, and the measurable outcome.");
  if (!/(?:%|\d+x|\bms\b)/i.test(text)) push("Impact", "high", "Rewrite bullets as 'action + technology + measurable result'.");
  if (!sectionsFound.includes("summary")) push("Summary", "medium", "Add a two-line summary stating your target role and strongest evidence.");
  if (!cgpa && !graduationYear) push("Education", "medium", "State your degree, branch, graduation year and CGPA/percentage.");
  if (wordCountBelow(words.length, 200)) push("Length", "medium", "Your resume is short. Expand project descriptions with the decisions you made.");
  if (words.length > 950) push("Length", "low", "Trim to one page for internships; keep the most relevant evidence.");
  if (technical.length > 0 && !technical.includes("Git")) push("Tooling", "medium", "Mention version control (Git) and how you collaborated with it.");
  const topRole = ROLES.find((r) => r.title === roleSuitability[0]?.role);
  if (topRole) {
    const topMissing = roleSuitability[0]?.missing ?? [];
    if (topMissing.length > 0) {
      push(
        "Target role keywords",
        "medium",
        `For ${topRole.title}, the most relevant keywords missing from the resume are: ${topMissing.slice(0, 5).join(", ")}. Only add skills you genuinely have — ATS keyword stuffing without evidence is visible.`,
      );
    }
  }

  const missingInformation: string[] = [];
  if (!email) missingInformation.push("Email address");
  if (!phone) missingInformation.push("Phone number");
  if (!degree) missingInformation.push("Degree");
  if (!branch) missingInformation.push("Branch / specialisation");
  if (!graduationYear) missingInformation.push("Graduation year");
  if (!college) missingInformation.push("College / university name");
  if (!github) missingInformation.push("GitHub URL");
  if (experience.length === 0) missingInformation.push("Internship or work experience");
  if (projects.length === 0) missingInformation.push("Projects");
  if (certifications.length === 0) missingInformation.push("Certifications");
  if (achievements.length === 0) missingInformation.push("Achievements");

  return {
    engine: "deterministic",
    provider: "deterministic",
    score,
    atsScore,
    wordCount: words.length,
    contact: { email, phone, github, linkedin, leetcode, portfolio },
    skills: { technical, soft, byCategory },
    education: { degree: degree ? degree.trim() : null, branch, college, graduationYear, cgpa },
    experience,
    projects,
    certifications,
    achievements,
    sectionsFound,
    missingInformation,
    suggestions: suggestions.slice(0, 12),
    ats: { passes: atsPasses, issues: atsIssues },
    roleSuitability,
    improvements: suggestions.filter((s) => s.priority === "high").map((s) => s.message),
    analyzedAt: new Date().toISOString(),
    notes: [
      "Extraction is deterministic: every value below is taken from text that appears in your uploaded file. Nothing was invented.",
      "Only skills present in the resume text were recognised; the taxonomy recognises aliases such as 'js' → JavaScript.",
    ],
    scoreParts: undefined,
  } as ResumeAnalysis & { scoreParts?: unknown };
}

function wordCountBelow(count: number, min: number) {
  return count < min;
}

const llmEnrichSchema = z.object({
  improvements: z.array(z.string()).max(10),
  atsIssues: z.array(z.string()).max(10),
  summary: z.string().max(1200),
});

/** Resume Analysis Agent entrypoint: deterministic engine + optional LLM enrichment. */
export async function analyzeResume(text: string, opts: { userId?: number | null; triggeredBy?: string } = {}) {
  const { result } = await withAgentRun("resume_analysis", { triggeredBy: opts.triggeredBy ?? "user", userId: opts.userId ?? null }, async (log) => {
    const base = analyzeResumeDeterministic(text);
    const status = await aiStatus();
    let improvements = [...base.improvements];
    let extraAts = [...base.ats.issues];
    let llmSummary: string | null = null;
    let provider = "deterministic";

    if (status.mode === "llm") {
      const resumeExcerpt = text.slice(0, 7000);
      const res = await completeJson({
        system:
          "You are a strict resume reviewer. You only reference facts present in the resume text. Never invent employers, skills, dates or metrics. Output JSON only.",
        prompt: `Review this resume for software internship applications. Return JSON with keys: improvements (array of <=8 concrete rewrite suggestions), atsIssues (array of <=8 additional ATS problems), summary (<=120 words describing the candidate's strongest evidence and target-role fit).\n\nRESUME:\n${resumeExcerpt}`,
        schema: llmEnrichSchema,
      });
      if (res.data) {
        provider = res.provider;
        improvements = [...new Set([...improvements, ...res.data.improvements])].slice(0, 12);
        extraAts = [...new Set([...extraAts, ...res.data.atsIssues])].slice(0, 12);
        llmSummary = res.data.summary;
      }
    }

    const analysis: ResumeAnalysis = {
      ...base,
      engine: llmSummary ? "llm" : "deterministic",
      provider: llmSummary ? provider : "deterministic",
      improvements,
      ats: { ...base.ats, issues: extraAts },
      notes: [
        ...base.notes,
        llmSummary
          ? `Narrative feedback was generated by ${provider} from the extracted text; scores and extracted fields remain deterministic.`
          : "No LLM provider is active, so no generative feedback was produced. Scores and extracted fields are computed deterministically.",
        ...(llmSummary ? [`Reviewer note: ${llmSummary}`] : []),
      ],
    };
    log(`Resume analysed: score ${analysis.score}/100, ATS ${analysis.atsScore}/100, ${analysis.skills.technical.length} technical skills detected.`, {
      score: analysis.score,
      atsScore: analysis.atsScore,
      skills: analysis.skills.technical.length,
      engine: analysis.engine,
      provider: analysis.provider,
    });
    return analysis;
  });
  return result;
}

export function knownSkillCount() {
  return SKILLS.length;
}

export function resolveSkill(raw: string) {
  return normalizeSkill(raw);
}
