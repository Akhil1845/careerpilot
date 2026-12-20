import { DEFAULT_WEIGHTS } from "@/lib/weights";
import type { StudentProfile } from "@/db/schema";
import { normalizeSkills } from "@/lib/skills";

export type ProfileInput = {
  phone?: string | null;
  college?: string | null;
  degree?: string | null;
  branch?: string | null;
  graduationYear?: number | null;
  cgpa?: number | null;
  location?: string | null;
  preferredLocations?: string[];
  workModes?: string[];
  preferredDomains?: string[];
  technicalSkills?: string[];
  softSkills?: string[];
  projects?: { title: string; description: string; technologies: string[]; link?: string; deploymentUrl?: string }[];
  certifications?: { name: string; issuer?: string; year?: string; url?: string }[];
  experience?: { company: string; role: string; period?: string; description?: string }[];
  achievements?: string[];
  githubUrl?: string | null;
  linkedinUrl?: string | null;
  leetcodeUrl?: string | null;
  portfolioUrl?: string | null;
  otherProfileUrl?: string | null;
  targetRole?: string | null;
  yearsExperience?: number | null;
  headline?: string | null;
};

const COMPLETION_FIELDS: { key: keyof StudentProfile; weight: number; check: (v: unknown) => boolean }[] = [
  { key: "college", weight: 10, check: (v) => typeof v === "string" && v.trim().length > 1 },
  { key: "degree", weight: 8, check: (v) => typeof v === "string" && v.trim().length > 1 },
  { key: "branch", weight: 6, check: (v) => typeof v === "string" && v.trim().length > 1 },
  { key: "graduationYear", weight: 6, check: (v) => typeof v === "number" && v > 2000 },
  { key: "cgpa", weight: 5, check: (v) => typeof v === "number" && v > 0 },
  { key: "location", weight: 4, check: (v) => typeof v === "string" && v.trim().length > 1 },
  { key: "technicalSkills", weight: 15, check: (v) => Array.isArray(v) && v.length >= 3 },
  { key: "softSkills", weight: 4, check: (v) => Array.isArray(v) && v.length >= 1 },
  { key: "projects", weight: 12, check: (v) => Array.isArray(v) && v.length >= 1 },
  { key: "experience", weight: 8, check: (v) => Array.isArray(v) && v.length >= 1 },
  { key: "certifications", weight: 4, check: (v) => Array.isArray(v) && v.length >= 1 },
  { key: "preferredDomains", weight: 5, check: (v) => Array.isArray(v) && v.length >= 1 },
  { key: "githubUrl", weight: 4, check: (v) => typeof v === "string" && v.includes("github.") },
  { key: "linkedinUrl", weight: 3, check: (v) => typeof v === "string" && v.includes("linkedin.") },
  { key: "targetRole", weight: 5, check: (v) => typeof v === "string" && v.trim().length > 1 },
];

export function computeCompletion(profile: Partial<StudentProfile>): number {
  let total = 0;
  let got = 0;
  for (const f of COMPLETION_FIELDS) {
    total += f.weight;
    if (f.check((profile as Record<string, unknown>)[f.key])) got += f.weight;
  }
  return Math.round((got / total) * 100);
}

export function missingProfileFields(profile: Partial<StudentProfile>): string[] {
  return COMPLETION_FIELDS.filter((f) => !f.check((profile as Record<string, unknown>)[f.key])).map((f) =>
    String(f.key)
      .replace(/([A-Z])/g, " $1")
      .replace(/^./, (c) => c.toUpperCase()),
  );
}

export const MIN_DISCOVERY_COMPLETION = 50;

export function profileCompletionGate(profile: Partial<StudentProfile> | null | undefined, min = MIN_DISCOVERY_COMPLETION) {
  const completion = profile ? computeCompletion(profile) : 0;
  return {
    allowed: completion >= min,
    completion,
    required: min,
    remaining: Math.max(0, min - completion),
    missingFields: profile ? missingProfileFields(profile) : missingProfileFields({}),
  };
}

export function cleanStringList(value: string[] | undefined, max = 60): string[] {
  if (!value) return [];
  const out = new Set<string>();
  for (const item of value) {
    const v = item.trim().slice(0, 80);
    if (v) out.add(v);
    if (out.size >= max) break;
  }
  return [...out];
}

export function recomputeSkills(profile: { technicalSkills?: string[]; softSkills?: string[] }) {
  return {
    technicalSkills: normalizeSkills(cleanStringList(profile.technicalSkills, 80)),
    softSkills: normalizeSkills(cleanStringList(profile.softSkills, 30)),
  };
}

export const PROJECT_LIMITS = {
  maxProjects: 15,
  titleMaxChars: 160,
  descriptionMaxChars: 1500,
  techMaxItems: 30,
  techItemMaxChars: 80,
} as const;

export const WEIGHTS = DEFAULT_WEIGHTS;
