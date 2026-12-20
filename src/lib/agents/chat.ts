import "server-only";
import { and, desc, eq, ilike, isNotNull, lte, ne, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { chatMessages, opportunities, opportunityMatches, resumes, studentProfiles } from "@/db/schema";
import type { SessionUser } from "@/lib/auth";
import { classifyDomain, extractSkillsFromText } from "@/lib/skills";
import { buildInterviewPrep, buildApplicationPrep } from "@/lib/agents/application";
import { buildRoadmap } from "@/lib/agents/career";
import { computeSkillGap } from "@/lib/agents/career";
import { computeMatch } from "@/lib/agents/matching";
import { aiStatus, completeText } from "@/lib/ai/provider";
import { profileCompletionGate } from "@/lib/profile";

export type ChatCard = {
  kind: "opportunity" | "skill" | "info" | "action";
  title: string;
  subtitle?: string;
  href?: string;
  externalUrl?: string;
  meta?: Record<string, unknown>;
};

export type ChatResult = { reply: string; cards: ChatCard[]; tools: string[]; engine: "deterministic" | "llm"; provider: string };

const CITIES = ["hyderabad", "bangalore", "bengaluru", "pune", "mumbai", "chennai", "delhi", "noida", "gurgaon", "gurugram", "kolkata", "ahmedabad", "jaipur", "indore", "kochi", "coimbatore", "nagpur", "chandigarh", "remote", "london", "new york", "berlin", "toronto", "singapore", "dubai", "sydney"];

type Filters = {
  skills: string[];
  location: string | null;
  remoteOnly: boolean;
  hasCompensation: boolean;
  closingSoon: boolean;
  type: "internship" | "job" | null;
  domain: string | null;
  limit: number;
};

export function parseFilters(message: string): Filters {
  const lower = message.toLowerCase();
  const skills = extractSkillsFromText(message);
  const cityHit = CITIES.find((c) => new RegExp(`\\b${c}\\b`).test(lower));
  const inMatch = message.match(/\bin\s+([A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+)?)/);
  const location = cityHit ?? (inMatch && CITIES.includes(inMatch[1]!.toLowerCase()) ? inMatch[1]! : null);
  const remoteOnly = /\b(remote|work from home|wfh)\b/.test(lower);
  const hasCompensation = /\b(stipend|paid|salary|compensation|money|paying)\b/.test(lower);
  const closingSoon = /\b(closing|closes|last date|this week|deadline|urgent)\b/.test(lower);
  const isIntern = /\b(intern|internship|internships)\b/.test(lower);
  const isJob = /\b(full[- ]time|job|jobs|graduate role|fresher job)\b/.test(lower);
  const type = isIntern && !isJob ? "internship" : isJob && !isIntern ? "job" : null;
  const domain = /\b(data|analyst|analytics)\b/.test(lower)
    ? "data"
    : /\b(machine learning|ml|ai)\b/.test(lower)
      ? "ai_ml"
      : /\b(frontend|front[- ]end|react|ui)\b/.test(lower)
        ? "software_engineering"
        : /\b(backend|back[- ]end|java|spring|node)\b/.test(lower)
          ? "software_engineering"
          : /\b(devops|cloud|sre)\b/.test(lower)
            ? "devops"
            : /\b(security|cyber)\b/.test(lower)
              ? "security"
              : null;
  return { skills, location, remoteOnly, hasCompensation, closingSoon, type, domain, limit: 6 };
}

async function searchOpportunities(filters: Filters, userId: number) {
  const conditions = [
    eq(opportunities.isActive, true),
    ne(opportunities.verificationStatus, "rejected"),
    ne(opportunities.verificationStatus, "expired"),
    sql`coalesce(${opportunities.deadline}, now() + interval '1 day') > now()`,
  ];
  if (filters.type) conditions.push(eq(opportunities.opportunityType, filters.type));
  if (filters.domain) conditions.push(eq(opportunities.domain, filters.domain));
  if (filters.remoteOnly && filters.location && filters.location !== "remote") {
    // "in Hyderabad or remote" means either location should be acceptable
    conditions.push(or(eq(opportunities.remoteType, "remote"), ilike(opportunities.location, `%${filters.location}%`))!);
  } else {
    if (filters.remoteOnly) conditions.push(eq(opportunities.remoteType, "remote"));
    if (filters.location && filters.location !== "remote") {
      conditions.push(ilike(opportunities.location, `%${filters.location}%`));
    }
  }
  if (filters.hasCompensation) conditions.push(or(isNotNull(opportunities.salaryText), isNotNull(opportunities.salaryMin))!);
  if (filters.closingSoon) conditions.push(and(isNotNull(opportunities.deadline), lte(opportunities.deadline, new Date(Date.now() + 7 * 86400000)))!);
  if (filters.skills.length > 0) {
    const skillConditions = filters.skills.map((s) => sql`${opportunities.requiredSkills}::text ilike ${"%" + s + "%"}`);
    conditions.push(or(...skillConditions)!);
  }

  const rows = await db
    .select({ o: opportunities, score: opportunityMatches.score, eligibility: opportunityMatches.eligibility, matched: opportunityMatches.skillsMatched, missing: opportunityMatches.skillsMissing })
    .from(opportunities)
    .leftJoin(opportunityMatches, and(eq(opportunityMatches.opportunityId, opportunities.id), eq(opportunityMatches.userId, userId)))
    .where(and(...conditions))
    .orderBy(desc(sql`coalesce(${opportunityMatches.score}, 0)`), desc(opportunities.postedAt))
    .limit(filters.limit);
  return rows;
}

function describeOpportunity(o: typeof opportunities.$inferSelect): string {
  const bits = [o.opportunityType === "internship" ? "Internship" : "Job", o.sourceName];
  if (o.location) bits.push(o.location);
  if (o.remoteType === "remote") bits.push("Remote");
  if (o.salaryText) bits.push(o.salaryText);
  if (o.deadline) bits.push(`closes ${o.deadline.toISOString().slice(0, 10)}`);
  return bits.join(" · ");
}

async function context(userId: number) {
  const [profileRows, resumeRows] = await Promise.all([
    db.select().from(studentProfiles).where(eq(studentProfiles.userId, userId)).limit(1),
    db.select().from(resumes).where(and(eq(resumes.userId, userId), eq(resumes.isActive, true))).orderBy(desc(resumes.createdAt)).limit(1),
  ]);
  return { profile: profileRows[0] ?? null, resume: resumeRows[0] ?? null };
}

/** Controlled intent router. Every data answer comes from the database — never invented. */
export async function careerChat(user: SessionUser, messageIn: string): Promise<ChatResult> {
  const message = messageIn.trim().slice(0, 1500);
  const lower = message.toLowerCase();
  const tools: string[] = [];
  const cards: ChatCard[] = [];
  let reply = "";
  let provider = "deterministic";

  const { profile, resume } = await context(user.id);
  const gate = profileCompletionGate(profile);
  const profileLocked = user.role !== "admin" && !gate.allowed;
  const skills = profile?.technicalSkills ?? [];

  const oppIdMatch = message.match(/(?:opportunity|listing)\s*#?(\d+)/i) ?? message.match(/\/opportunities\/(\d+)/);
  const requestedOppId = oppIdMatch ? Number(oppIdMatch[1]) : null;

  /* ------------------------------ skill gap ------------------------------ */
  if (/\b(skill gap|missing skill|what skills|which skills|skills am i missing|skills i need)\b/.test(lower)) {
    tools.push("skill_gap_analyzer");
    const gap = computeSkillGap(skills, profile?.targetRole ?? null);
    if (!gap.targetRole) {
      reply = "I could not determine a target role from your profile. Set a target role (for example 'Java Backend Developer') on the My Profile page and I will compute a precise gap.";
    } else {
      reply = `For ${gap.targetRole.title}, your profile covers ${gap.readiness}% of the skill requirements. ${gap.gaps.length > 0 ? `The biggest gaps are: ${gap.gaps.slice(0, 6).map((g) => `${g.skill} (${g.importance})`).join(", ")}.` : "No gaps were detected against the requirement list."} Open the Skill Gap Analyzer for resources and a learning plan.`;
      cards.push({ kind: "action", title: "Open Skill Gap Analyzer", href: "/skills" });
      cards.push({ kind: "action", title: "Generate a learning roadmap", href: "/roadmap" });
    }
  } else if (/\b(roadmap|learning plan|study plan|what should i learn|how do i learn)\b/.test(lower)) {
    tools.push("roadmap_generator");
    const roadmap = buildRoadmap(skills, profile?.targetRole ?? null, 30);
    reply = roadmap.targetRole
      ? `Here is a 30-day plan for ${roadmap.targetRole.title}. Week 1 focuses on ${roadmap.phases[0]?.skills.map((s) => s.skill).join(", ") || "your existing strengths"}. The full phased plan with documentation links is on the Learning Roadmap page.`
      : "Set a target role in your profile first, then I can generate a personalised roadmap.";
    for (const p of roadmap.phases.slice(0, 3)) cards.push({ kind: "info", title: p.window, subtitle: `${p.focus} Deliverable: ${p.deliverable}` });
    if (roadmap.targetRole) cards.push({ kind: "action", title: "Open Learning Roadmap", href: "/roadmap" });
  } else if (/\b(resume|cv)\b/.test(lower) && /\b(improve|review|feedback|ats|score|fix|better)\b/.test(lower)) {
    tools.push("resume_analysis");
    if (!resume) {
      reply = "You have not uploaded a resume yet. Upload a PDF or DOCX on the Resume Manager page and I will run the analysis agent on it.";
      cards.push({ kind: "action", title: "Upload resume", href: "/resume" });
    } else {
      const analysis = resume.analysis as { improvements?: string[]; ats?: { issues?: string[] }; score?: number } | null;
      const improvements = analysis?.improvements ?? [];
      const atsIssues = analysis?.ats?.issues ?? [];
      reply = `Your active resume "${resume.filename}" scored ${resume.score}/100. ${improvements.length ? `Top suggestions: ${improvements.slice(0, 4).map((i) => `• ${i}`).join(" ")}` : "No high-priority issues were recorded."} ${atsIssues.length ? `ATS issues: ${atsIssues.slice(0, 3).join("; ")}.` : ""}`;
      cards.push({ kind: "action", title: "Open Resume Manager", href: "/resume" });
    }
  } else if (/\b(cover letter|application email|apply for|prepare (my )?application)\b/.test(lower)) {
    tools.push("application_assistant");
    let opp = requestedOppId
      ? (await db.select().from(opportunities).where(eq(opportunities.id, requestedOppId)).limit(1))[0]
      : undefined;
    if (!opp) {
      const top = await db
        .select({ o: opportunities })
        .from(opportunityMatches)
        .innerJoin(opportunities, eq(opportunities.id, opportunityMatches.opportunityId))
        .where(and(eq(opportunityMatches.userId, user.id), eq(opportunities.isActive, true)))
        .orderBy(desc(opportunityMatches.score))
        .limit(1);
      opp = top[0]?.o;
    }
    if (!opp) {
      reply = "I could not find an opportunity to prepare an application for. Run a discovery refresh and try again, or name the opportunity id (for example 'prepare application for opportunity 12').";
    } else if (!profile) {
      reply = "Your profile is empty. Complete My Profile first so the application drafts can use your real details.";
      cards.push({ kind: "action", title: "Complete profile", href: "/profile" });
    } else {
      const match = computeMatch(profile, opp, null);
      const prep = buildApplicationPrep({ fullName: user.fullName, email: user.email, profile, opp, match });
      reply = `Drafted a cover letter for "${opp.title}"${opp.company ? ` at ${opp.company}` : ""}. You can copy and edit it on the opportunity page before applying — CareerPilot will not submit anything on your behalf without an authorised integration.\n\n${prep.coverLetter.slice(0, 700)}${prep.coverLetter.length > 700 ? "…" : ""}`;
      cards.push({ kind: "opportunity", title: opp.title, subtitle: describeOpportunity(opp), href: `/opportunities/${opp.id}`, externalUrl: opp.externalUrl });
    }
  } else if (/\b(interview|prepare me|questions)\b/.test(lower)) {
    tools.push("interview_prep");
    let opp = requestedOppId ? (await db.select().from(opportunities).where(eq(opportunities.id, requestedOppId)).limit(1))[0] : undefined;
    if (!opp) {
      const top = await db
        .select({ o: opportunities })
        .from(opportunityMatches)
        .innerJoin(opportunities, eq(opportunities.id, opportunityMatches.opportunityId))
        .where(and(eq(opportunityMatches.userId, user.id), eq(opportunities.isActive, true)))
        .orderBy(desc(opportunityMatches.score))
        .limit(1);
      opp = top[0]?.o;
    }
    if (!opp) {
      reply = "I need an opportunity to prepare for. Open any opportunity and use the Interview Prep section, or tell me the opportunity id.";
    } else {
      const match = profile ? computeMatch(profile, opp, null) : null;
      const prep = buildInterviewPrep(opp, match);
      const first = prep.technical[0];
      reply = `Interview preparation for "${opp.title}"${opp.company ? ` at ${opp.company}` : ""}. ${prep.technical.length} skill area(s) covered: ${prep.technical.map((t) => t.skill).join(", ")}.${first ? ` Sample question (${first.skill}): "${first.questions[0]}"` : ""} Full question bank and employer questions are on the Interview Preparation page.`;
      cards.push({ kind: "action", title: "Open Interview Preparation", href: `/interview?opportunity=${opp.id}` });
      cards.push({ kind: "opportunity", title: opp.title, subtitle: describeOpportunity(opp), href: `/opportunities/${opp.id}`, externalUrl: opp.externalUrl });
    }
  } else if (/\b(why|explain|suitable|recommend(ed)? for me|match(es)?)\b/.test(lower) && (/\b(this|why|match|suitable|recommend)\b/.test(lower))) {
    tools.push("matching_agent");
    if (profileLocked) {
      reply = `Your profile is currently ${gate.completion}% complete. Complete at least ${gate.required}% of your profile (missing: ${gate.missingFields.slice(0, 4).join(", ") || "profile details"}) before CareerPilot fetches or matches opportunities for you.`;
      cards.push({ kind: "action", title: "Complete My Profile", href: "/profile" });
      cards.push({ kind: "action", title: "Upload Resume", href: "/resume" });
    } else {
      const rows = await db
        .select({ o: opportunities, m: opportunityMatches })
        .from(opportunityMatches)
        .innerJoin(opportunities, eq(opportunities.id, opportunityMatches.opportunityId))
        .where(
          requestedOppId
            ? and(eq(opportunityMatches.userId, user.id), eq(opportunityMatches.opportunityId, requestedOppId))
            : and(eq(opportunityMatches.userId, user.id), eq(opportunities.isActive, true)),
        )
        .orderBy(desc(opportunityMatches.score))
        .limit(3);
      if (rows.length === 0) {
        reply = "No stored matches exist yet. Run a discovery refresh and matching recalculation from the dashboard, then ask again.";
        cards.push({ kind: "action", title: "Open dashboard", href: "/dashboard" });
      } else {
        const r = rows[0]!;
        reply = r.m.explanation;
        for (const row of rows) {
          cards.push({ kind: "opportunity", title: `${Math.round(row.m.score)}% · ${row.o.title}`, subtitle: describeOpportunity(row.o), href: `/opportunities/${row.o.id}`, externalUrl: row.o.externalUrl });
        }
      }
    }
  } else if (/\b(find|show|search|list|any|get|suggest|recommend)\b/.test(lower) || /\b(internships?|jobs?|openings|roles)\b/.test(lower)) {
    tools.push("search_opportunities");
    if (profileLocked) {
      reply = `Your profile is currently ${gate.completion}% complete. Complete at least ${gate.required}% of your profile (missing: ${gate.missingFields.slice(0, 4).join(", ") || "profile details"}) before CareerPilot fetches live internships or jobs for you.`;
      cards.push({ kind: "action", title: "Complete My Profile", href: "/profile" });
      cards.push({ kind: "action", title: "Upload Resume", href: "/resume" });
    } else {
      const filters = parseFilters(message);
      let rows = await searchOpportunities(filters, user.id);
      const relaxed: string[] = [];
      if (rows.length === 0) {
        // Nothing matched exactly: relax filters one at a time and disclose what was dropped.
        const steps: { label: string; apply: (f: Filters) => Filters }[] = [
          { label: "location / work-mode", apply: (f) => ({ ...f, location: null, remoteOnly: false }) },
          { label: "deadline window", apply: (f) => ({ ...f, closingSoon: false }) },
          { label: "domain", apply: (f) => ({ ...f, domain: null }) },
          { label: "compensation filter", apply: (f) => ({ ...f, hasCompensation: false }) },
          { label: "skill keywords", apply: (f) => ({ ...f, skills: [] }) },
          { label: "internship/job type", apply: (f) => ({ ...f, type: null }) },
        ];
        let working: Filters = { ...filters };
        for (const step of steps) {
          const next = step.apply(working);
          if (JSON.stringify(next) === JSON.stringify(working)) continue;
          working = next;
          rows = await searchOpportunities(working, user.id);
          if (rows.length > 0) {
            relaxed.push(step.label);
            break;
          }
        }
      }
      if (rows.length === 0) {
        reply = "No live listings match that request right now. Try removing the location or skill filter, or trigger a discovery refresh on the Internship Discovery page to pull fresh listings from the connected sources.";
        cards.push({ kind: "action", title: "Open Internship Discovery", href: "/internships" });
      } else {
        const scope: string[] = [];
        if (filters.type) scope.push(filters.type === "internship" ? "internships" : "jobs");
        if (filters.location) scope.push(`in ${filters.location}`);
        if (filters.remoteOnly) scope.push("remote");
        if (filters.hasCompensation) scope.push("with listed compensation");
        if (filters.closingSoon) scope.push("closing within 7 days");
        if (filters.skills.length) scope.push(`mentioning ${filters.skills.slice(0, 4).join(", ")}`);
        reply = `I found ${rows.length} live listing(s)${scope.length ? ` matching ${scope.join(", ")}` : ""}.${relaxed.length > 0 ? ` Nothing matched all of your filters exactly, so I removed the ${relaxed.join(", ")} filter first — these are the closest live listings.` : ""} Each link opens the original posting; match scores are shown when they have been computed for your profile.`;
        for (const r of rows) {
          cards.push({
            kind: "opportunity",
            title: r.o.title,
            subtitle: `${r.o.company || "Company not stated"} · ${describeOpportunity(r.o)}${r.score != null ? ` · ${Math.round(r.score)}% match` : ""}`,
            href: `/opportunities/${r.o.id}`,
            externalUrl: r.o.externalUrl,
            meta: { opportunityId: r.o.id, requiredSkills: r.o.requiredSkills.slice(0, 8) },
          });
        }
        cards.push({ kind: "action", title: "Open full discovery", href: filters.type === "job" ? "/jobs" : "/internships" });
      }
    }
  } else {
    reply = "I can help with live internship discovery, explaining why a listing matches your profile, skill-gap analysis, resume feedback, cover letters and interview preparation. Everything I show comes from your profile and the listings stored in CareerPilot. Try: \"find Java internships in Hyderabad\", \"which internships match my profile\", \"what skills am I missing\" or \"prepare a cover letter\".";
  }

  // Optional LLM framing. The structured facts are produced before this call and stay unchanged.
  const status = await aiStatus();
  if (status.mode === "llm") {
    const polished = await completeText({
      system:
        "You are CareerPilot's assistant. Rewrite the message so it is clear and friendly. Keep every fact, number, link and listing exactly as given. Never add opportunities, companies or skills that are not in the input. Answer in at most 90 words. If the input contains a cover letter, do not repeat it.",
      prompt: `User asked: "${message}"\n\nVerified system answer (do not change the facts):\n${reply}`,
      maxTokens: 350,
    });
    if (polished.text) {
      reply = polished.text;
      provider = polished.provider;
    }
  }

  // persist the conversation
  await db.insert(chatMessages).values([
    { userId: user.id, role: "user", content: message, cards: [], meta: {} },
    { userId: user.id, role: "assistant", content: reply, cards: cards as unknown as Record<string, unknown>[], meta: { tools, provider: status.mode === "llm" && provider !== "deterministic" ? provider : "deterministic" } },
  ]);

  return { reply, cards, tools, engine: status.mode === "llm" && provider !== "deterministic" ? "llm" : "deterministic", provider };
}

export async function chatHistory(userId: number, limit = 40) {
  const rows = await db.select().from(chatMessages).where(eq(chatMessages.userId, userId)).orderBy(desc(chatMessages.createdAt)).limit(limit);
  return rows.reverse();
}

export function domainLabelFor(title: string, description = "") {
  return classifyDomain(title, description);
}

export const chatFallbackHint = "CareerPilot's assistant only reports data that exists in your account and in the discovered listings.";
