import "server-only";
import { and, desc, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { opportunities, opportunityMatches, preferences, studentProfiles, type Opportunity, type StudentProfile } from "@/db/schema";
import { normalizeWeights, type MatchWeights } from "@/lib/weights";
import { MIN_DISCOVERY_COMPLETION, profileCompletionGate } from "@/lib/profile";
import { DOMAIN_LABELS, ROLES, isTechnicalSkill } from "@/lib/skills";
import { withAgentRun } from "@/lib/agents/run";

export type Eligibility = "eligible" | "likely_eligible" | "not_eligible" | "unknown";

export type MatchComputation = {
  score: number;
  breakdown: Record<string, number>;
  weights: MatchWeights;
  skillsMatched: string[];
  skillsMissing: string[];
  eligibility: Eligibility;
  eligibilityNotes: string[];
  explanation: string;
  fitNotes: string[];
};

const tokenize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9+#. ]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2);

function yearsRequiredFrom(opp: Opportunity): number | null {
  const m = opp.experienceRequirement?.match(/(\d+)\+?\s*(?:-|to)?\s*\d*\s*year/i) ?? opp.description.match(/\b(\d+)\+?\s*(?:-|to)?\s*\d*\s*years?\s+(?:of\s+)?experience\b/i);
  return m ? Number(m[1]) : null;
}

function cgpaRequiredFrom(opp: Opportunity): number | null {
  const m = `${opp.eligibility ?? ""} ${opp.degreeRequirement ?? ""} ${opp.description}`.match(/\b(?:cgpa|gpa)\s*(?:of|above|>=|>|:)?\s*(\d+(?:\.\d+)?)/i);
  const v = m ? Number(m[1]) : null;
  return v && v > 0 && v <= 10 ? v : null;
}

function graduationRangeFrom(opp: Opportunity): { min: number; max: number } | null {
  const text = `${opp.eligibility ?? ""} ${opp.degreeRequirement ?? ""} ${opp.title} ${opp.description.slice(0, 1200)}`;
  const m = text.match(/\b(20\d{2})\s*(?:-|–|to|\/)\s*(20\d{2})\s*(?:batch|graduates?|passing|passouts?)/i);
  if (m) return { min: Number(m[1]), max: Number(m[2]) };
  const single = text.match(/\b(20\d{2})\s*(?:batch|graduates?|passing out|passouts?|pass out)\b/i);
  if (single) return { min: Number(single[1]), max: Number(single[1]) };
  return null;
}

type DegreeLevel = "bachelor" | "master" | "phd" | "diploma";

function detectDegreeLevels(text: string): Set<DegreeLevel> {
  const levels = new Set<DegreeLevel>();
  const lower = text.toLowerCase();
  if (/\b(?:b\.?tech|btech|b\.?e\.?|b\.?sc|bsc|b\.?com|bba|bca|bachelor'?s?|undergraduate|undergrad)\b/.test(lower)) {
    levels.add("bachelor");
  }
  if (/\b(?:m\.?tech|mtech|m\.?e\.?|m\.?sc|msc|mca|mba|m\.?s\.?|master'?s?|postgraduate|postgrad)\b/.test(lower)) {
    levels.add("master");
  }
  if (/\b(?:ph\.?d|doctorate|doctoral)\b/.test(lower)) {
    levels.add("phd");
  }
  if (/\b(?:diploma|polytechnic|associate'?s?)\b/.test(lower)) {
    levels.add("diploma");
  }
  return levels;
}

export function degreesCompatible(degreeText: string, profileDegree: string): boolean {
  const lower = degreeText.toLowerCase();
  if (/\b(?:any|all)\s+(?:degree|degrees|stream|streams|branch|branches|discipline|disciplines|graduate|graduates)\b|\b(?:pursuing|enrolled)\b/.test(lower)) {
    return true;
  }
  const required = detectDegreeLevels(degreeText);
  if (required.size === 0) return true;
  const candidate = detectDegreeLevels(profileDegree);
  for (const lvl of candidate) {
    if (required.has(lvl)) return true;
  }
  const escaped = profileDegree.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return escaped.length >= 2 && new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "i").test(degreeText);
}

/**
 * Deterministic matching: weighted score in [0,100] plus a *separate*
 * hard-eligibility verdict. An LLM is never allowed to produce the score.
 */
export function computeMatch(profile: StudentProfile, opp: Opportunity, weightsIn: Partial<MatchWeights> | null | undefined, now = new Date()): MatchComputation {
  const weights = normalizeWeights(weightsIn);
  const studentSkills = new Set([...(profile.technicalSkills ?? []), ...(profile.softSkills ?? [])].map((s) => s.toLowerCase()));
  const fitNotes: string[] = [];

  /* ---------- 1. skills ---------- */
  const required = (opp.requiredSkills ?? []).filter(isTechnicalSkill);
  const preferred = (opp.preferredSkills ?? []).filter(isTechnicalSkill);
  const pool = [...new Set([...required, ...preferred])].slice(0, 18);
  const matched = pool.filter((s) => studentSkills.has(s.toLowerCase()));
  const missing = pool.filter((s) => !studentSkills.has(s.toLowerCase()));
  let skillsRatio: number;
  if (required.length === 0 && preferred.length === 0) {
    skillsRatio = 0.35;
    fitNotes.push("The listing states no technical skills, so the skills component uses a reduced neutral value (35%) instead of a full match.");
  } else {
    let denom = 0;
    let numer = 0;
    for (const s of required) {
      denom += 1;
      if (studentSkills.has(s.toLowerCase())) numer += 1;
    }
    for (const s of preferred) {
      denom += 0.5;
      if (studentSkills.has(s.toLowerCase())) numer += 0.5;
    }
    skillsRatio = denom > 0 ? numer / denom : 0.5;
  }
  const skillsScore = skillsRatio * weights.skills;

  /* ---------- 2. experience ---------- */
  const requiredYears = yearsRequiredFrom(opp);
  const studentYears = Number(profile.yearsExperience ?? 0);
  let expRatio: number;
  if (opp.opportunityType === "internship") {
    const projectBonus = (profile.projects?.length ?? 0) >= 2 ? 0.35 : (profile.projects?.length ?? 0) > 0 ? 0.2 : 0;
    expRatio = requiredYears && requiredYears > studentYears + 1 ? 0.4 : 0.65 + projectBonus;
  } else if (requiredYears === null) {
    expRatio = 0.55;
    fitNotes.push("The listing does not state an experience requirement, so the experience component uses a neutral 55% baseline.");
  } else if (requiredYears <= studentYears) {
    expRatio = 1;
  } else if (requiredYears - studentYears <= 1) {
    expRatio = 0.6;
  } else {
    expRatio = 0.2;
  }
  const experienceScore = Math.min(1, expRatio) * weights.experience;

  /* ---------- 3. education ---------- */
  const degreeText = `${opp.degreeRequirement ?? ""} ${opp.eligibility ?? ""}`.trim();
  const gradRange = graduationRangeFrom(opp);
  const cgpaCut = cgpaRequiredFrom(opp);
  const hasEduCriteria = Boolean(gradRange || cgpaCut || degreeText.length > 0);
  let eduRatio = hasEduCriteria ? 1 : 0.55;
  if (!hasEduCriteria) {
    fitNotes.push("The listing does not state specific degree, batch, or CGPA rules, so education uses a neutral 55% baseline.");
  }
  if (gradRange && profile.graduationYear) {
    if (profile.graduationYear >= gradRange.min && profile.graduationYear <= gradRange.max) eduRatio = 1;
    else {
      eduRatio = 0.25;
      fitNotes.push(`The listing targets the ${gradRange.min}${gradRange.max !== gradRange.min ? `–${gradRange.max}` : ""} batch; your graduation year is ${profile.graduationYear}.`);
    }
  }
  if (degreeText && !profile.degree) {
    eduRatio = Math.min(eduRatio, 0.55);
  } else if (degreeText && profile.degree && !degreesCompatible(degreeText, profile.degree)) {
    eduRatio = Math.min(eduRatio, 0.5);
    fitNotes.push(`The listing mentions ${opp.degreeRequirement ?? opp.eligibility}; your profile lists ${profile.degree}.`);
  }
  if (cgpaCut && profile.cgpa && profile.cgpa < cgpaCut) {
    eduRatio = Math.min(eduRatio, 0.3);
    fitNotes.push(`The listing asks for a CGPA of ${cgpaCut}; your profile shows ${profile.cgpa}.`);
  }
  const educationScore = Math.max(0, eduRatio) * weights.education;

  /* ---------- 4. keywords / domain ---------- */
  const studentTokens = new Set<string>();
  if (profile.targetRole) tokenize(profile.targetRole).forEach((t) => studentTokens.add(t));
  for (const d of profile.preferredDomains ?? []) tokenize(DOMAIN_LABELS[d] ?? d).forEach((t) => studentTokens.add(t));
  for (const r of ROLES) if (profile.targetRole && r.title.toLowerCase() === profile.targetRole.toLowerCase()) r.core.forEach((s) => tokenize(s).forEach((t) => studentTokens.add(t)));
  (profile.technicalSkills ?? []).forEach((s) => tokenize(s).forEach((t) => studentTokens.add(t)));

  const oppTokens = new Set([...tokenize(opp.title), ...(opp.tags ?? []).flatMap(tokenize), ...tokenize(DOMAIN_LABELS[opp.domain ?? "other"] ?? "")]);
  const overlap = [...oppTokens].filter((t) => studentTokens.has(t)).length;
  const domainPreferred = (profile.preferredDomains ?? []).includes(opp.domain ?? "");
  let keywordRatio = Math.min(1, overlap / Math.max(3, Math.min(6, oppTokens.size)));
  if (domainPreferred) keywordRatio = Math.min(1, keywordRatio + 0.35);
  if (!profile.targetRole && !(profile.preferredDomains ?? []).length) keywordRatio = Math.min(keywordRatio, 0.5);
  // A role in a domain the student has not chosen is a weaker keyword match even if
  // some generic tokens overlap (e.g. "engineer", "junior").
  if (!domainPreferred && (profile.preferredDomains ?? []).length > 0 && opp.domain && opp.domain !== "other") {
    keywordRatio *= 0.25;
  }
  if (pool.length > 0 && matched.length === 0) {
    keywordRatio = Math.min(keywordRatio, 0.35);
    fitNotes.push("None of the technical skills listed for this role appear on your profile yet.");
  }
  const keywordScore = keywordRatio * weights.keywords;

  const score = Math.round(Math.max(0, Math.min(100, skillsScore + experienceScore + educationScore + keywordScore)));

  /* ---------- eligibility (independent of the score) ---------- */
  const eligibilityNotes: string[] = [];
  let eligibility: Eligibility = "likely_eligible";
  if (opp.deadline && opp.deadline.getTime() < now.getTime()) {
    eligibility = "not_eligible";
    eligibilityNotes.push("The application deadline has already passed.");
  }
  if (requiredYears !== null && requiredYears > studentYears + 1) {
    eligibility = "not_eligible";
    eligibilityNotes.push(`Requires ${requiredYears}+ years of experience; your profile lists ${studentYears} year(s).`);
  }
  if (cgpaCut && profile.cgpa && profile.cgpa < cgpaCut) {
    eligibility = "not_eligible";
    eligibilityNotes.push(`Requires CGPA ${cgpaCut}; your profile lists ${profile.cgpa}.`);
  }
  if (gradRange && profile.graduationYear && (profile.graduationYear < gradRange.min || profile.graduationYear > gradRange.max)) {
    eligibility = "not_eligible";
    eligibilityNotes.push(`Graduation-year window is ${gradRange.min}–${gradRange.max}.`);
  }
  if (eligibility !== "not_eligible") {
    const unknownChecks: string[] = [];
    if (profile.cgpa === null || profile.cgpa === undefined) unknownChecks.push("CGPA not provided");
    if (!profile.graduationYear) unknownChecks.push("graduation year not provided");
    if (/\b(work authori[sz]ation|citizen|security clearance|visa)\b/i.test(`${opp.description.slice(0, 3000)} ${opp.eligibility ?? ""}`)) unknownChecks.push("listing mentions work-authorisation or clearance requirements that cannot be verified automatically");
    if (opp.remoteType !== "remote" && (profile.preferredLocations ?? []).length > 0 && opp.location) {
      const locs = profile.preferredLocations ?? [];
      const matchesLoc = locs.some((l) => opp.location!.toLowerCase().includes(l.toLowerCase()) || l.toLowerCase().includes((opp.location ?? "").split(",")[0]!.trim().toLowerCase()));
      if (!matchesLoc) eligibilityNotes.push(`Location is ${opp.location}; none of your preferred locations match, so relocation or remote approval may be needed.`);
    }
    if (unknownChecks.length > 0) {
      eligibility = "unknown";
      eligibilityNotes.push(...unknownChecks.map((c) => `Needs review: ${c}.`));
    } else {
      eligibility = "eligible";
      eligibilityNotes.push("All hard requirements stated in the listing could be checked and matched.");
    }
  }
  if (eligibilityNotes.length === 0) eligibilityNotes.push("Eligibility assessed against the structured requirements extracted from the listing.");

  const explanation = buildExplanation(profile, opp, { score, skillsMatched: matched, skillsMissing: missing, eligibility, weights });

  return {
    score,
    breakdown: {
      skills: Math.round(skillsScore * 10) / 10,
      experience: Math.round(experienceScore * 10) / 10,
      education: Math.round(educationScore * 10) / 10,
      keywords: Math.round(keywordScore * 10) / 10,
    },
    weights,
    skillsMatched: matched,
    skillsMissing: missing,
    eligibility,
    eligibilityNotes,
    explanation,
    fitNotes,
  };
}

function buildExplanation(
  profile: StudentProfile,
  opp: Opportunity,
  d: { score: number; skillsMatched: string[]; skillsMissing: string[]; eligibility: Eligibility; weights: MatchWeights },
): string {
  const parts: string[] = [];
  parts.push(`${opp.title}${opp.company ? ` at ${opp.company}` : ""} scores ${d.score}% against your profile.`);
  if (d.skillsMatched.length > 0) parts.push(`Matched skills: ${d.skillsMatched.slice(0, 8).join(", ")}.`);
  else parts.push("None of the skills listed for this role appear in your profile yet.");
  if (d.skillsMissing.length > 0) parts.push(`Missing or unproven skills: ${d.skillsMissing.slice(0, 8).join(", ")}.`);
  if (opp.opportunityType === "internship") parts.push("This is an internship listing, so the experience requirement is weighted leniently.");
  if ((profile.preferredDomains ?? []).includes(opp.domain ?? "")) parts.push(`Its domain (${DOMAIN_LABELS[opp.domain ?? "other"] ?? opp.domain}) is one of your preferred domains.`);
  parts.push(
    d.eligibility === "eligible"
      ? "Hard requirements stated in the listing appear to be satisfied."
      : d.eligibility === "likely_eligible"
        ? "No blocking requirement was found, but some details were not stated in the listing."
        : d.eligibility === "not_eligible"
          ? "At least one hard requirement in the listing is not satisfied — see the eligibility notes."
          : "Some requirements could not be verified automatically and need a manual check.",
  );
  parts.push(`Weights in use: skills ${Math.round(d.weights.skills)}%, experience ${Math.round(d.weights.experience)}%, education ${Math.round(d.weights.education)}%, keywords ${Math.round(d.weights.keywords)}%.`);
  return parts.join(" ");
}

export type Recommendation = MatchComputation & { opportunity: Opportunity };

/** Recalculates and stores matches for one student. Deterministic; no LLM. */
export async function recomputeMatchesForUser(userId: number, opts: { limit?: number; triggeredBy?: string } = {}): Promise<number> {
  const profileRows = await db.select().from(studentProfiles).where(eq(studentProfiles.userId, userId)).limit(1);
  const profile = profileRows[0];
  if (!profile) return 0;
  const gate = profileCompletionGate(profile);
  if (!gate.allowed) {
    await db.delete(opportunityMatches).where(eq(opportunityMatches.userId, userId));
    return 0;
  }
  const prefRows = await db.select().from(preferences).where(eq(preferences.userId, userId)).limit(1);
  const weights = prefRows[0]?.matchWeights ?? null;
  const now = new Date();

  const pool = await db
    .select()
    .from(opportunities)
    .where(
      and(
        eq(opportunities.isActive, true),
        ne(opportunities.verificationStatus, "rejected"),
        ne(opportunities.verificationStatus, "expired"),
        sql`coalesce(${opportunities.deadline}, now() + interval '1 day') > now()`,
        sql`coalesce(${opportunities.postedAt}, ${opportunities.firstSeenAt}) > now() - interval '120 days'`,
      ),
    )
    .orderBy(desc(opportunities.postedAt), desc(opportunities.firstSeenAt))
    .limit(800);

  const scored = pool.map((opp) => ({ opp, m: computeMatch(profile, opp, weights, now) }));
  const shortlist = scored.filter((s) => s.m.score >= 30).sort((a, b) => b.m.score - a.m.score).slice(0, opts.limit ?? 200);
  if (shortlist.length === 0) return 0;

  const nowDate = new Date();
  const values = shortlist.map(({ opp, m }) => ({
    userId,
    opportunityId: opp.id,
    score: m.score,
    skillsMatched: m.skillsMatched,
    skillsMissing: m.skillsMissing,
    eligibility: m.eligibility,
    eligibilityNotes: [...m.eligibilityNotes, ...m.fitNotes],
    breakdown: { ...m.breakdown, weights: m.weights as unknown as number },
    explanation: m.explanation,
    computedAt: nowDate,
  }));

  for (let i = 0; i < values.length; i += 100) {
    const part = values.slice(i, i + 100);
    await db
      .insert(opportunityMatches)
      .values(part)
      .onConflictDoUpdate({
        target: [opportunityMatches.userId, opportunityMatches.opportunityId],
        set: {
          score: sql`excluded.score`,
          skillsMatched: sql`excluded.skills_matched`,
          skillsMissing: sql`excluded.skills_missing`,
          eligibility: sql`excluded.eligibility`,
          eligibilityNotes: sql`excluded.eligibility_notes`,
          breakdown: sql`excluded.breakdown`,
          explanation: sql`excluded.explanation`,
          computedAt: sql`excluded.computed_at`,
        },
      });
  }
  return shortlist.length;
}

/** Orchestrated variant that writes an agent-run record. */
export async function runMatchingAgent(userId: number, opts: { triggeredBy?: string } = {}) {
  const { result } = await withAgentRun("internship_matching", { triggeredBy: opts.triggeredBy ?? "system", userId }, async (log) => {
    const count = await recomputeMatchesForUser(userId, { triggeredBy: opts.triggeredBy });
    log(
      count === 0
        ? `Skipped or found 0 matches for user #${userId} (minimum ${MIN_DISCOVERY_COMPLETION}% profile completion required).`
        : `Recomputed matches for user #${userId}: ${count} opportunity match(es) stored above the 30% threshold.`,
      { userId, count },
    );
    return count;
  });
  return result;
}

export async function getMatchFor(userId: number, opportunityId: number): Promise<Recommendation | null> {
  const profileRows = await db.select().from(studentProfiles).where(eq(studentProfiles.userId, userId)).limit(1);
  const profile = profileRows[0];
  if (!profile || !profileCompletionGate(profile).allowed) return null;

  const rows = await db
    .select({ m: opportunityMatches, o: opportunities })
    .from(opportunityMatches)
    .innerJoin(opportunities, eq(opportunities.id, opportunityMatches.opportunityId))
    .where(and(eq(opportunityMatches.userId, userId), eq(opportunityMatches.opportunityId, opportunityId)))
    .limit(1);
  const row = rows[0];
  if (row) {
    return {
      score: row.m.score,
      breakdown: row.m.breakdown as Record<string, number>,
      weights: normalizeWeights((row.m.breakdown as Record<string, number>)?.weights as unknown as Partial<MatchWeights>),
      skillsMatched: row.m.skillsMatched,
      skillsMissing: row.m.skillsMissing,
      eligibility: row.m.eligibility as Eligibility,
      eligibilityNotes: row.m.eligibilityNotes,
      explanation: row.m.explanation,
      fitNotes: [],
      opportunity: row.o,
    };
  }
  const oppRows = await db.select().from(opportunities).where(eq(opportunities.id, opportunityId)).limit(1);
  if (!oppRows[0]) return null;
  const m = computeMatch(profile, oppRows[0], null);
  return { ...m, opportunity: oppRows[0] };
}

export async function topRecommendations(userId: number, limit = 12) {
  return db
    .select({ m: opportunityMatches, o: opportunities })
    .from(opportunityMatches)
    .innerJoin(opportunities, eq(opportunities.id, opportunityMatches.opportunityId))
    .where(and(eq(opportunityMatches.userId, userId), eq(opportunities.isActive, true), gt(opportunityMatches.score, 0)))
    .orderBy(desc(opportunityMatches.score), desc(opportunities.postedAt))
    .limit(limit);
}
