export const DEFAULT_WEIGHTS = { skills: 40, experience: 25, education: 15, keywords: 20 } as const;
export type MatchWeights = { skills: number; experience: number; education: number; keywords: number };

/** Weights must be positive and are normalised to 100 so scores stay comparable. */
export function normalizeWeights(input?: Partial<MatchWeights> | null): MatchWeights {
  const base: MatchWeights = {
    skills: Number(input?.skills ?? DEFAULT_WEIGHTS.skills),
    experience: Number(input?.experience ?? DEFAULT_WEIGHTS.experience),
    education: Number(input?.education ?? DEFAULT_WEIGHTS.education),
    keywords: Number(input?.keywords ?? DEFAULT_WEIGHTS.keywords),
  };
  const clean: MatchWeights = {
    skills: Number.isFinite(base.skills) && base.skills >= 0 ? base.skills : DEFAULT_WEIGHTS.skills,
    experience: Number.isFinite(base.experience) && base.experience >= 0 ? base.experience : DEFAULT_WEIGHTS.experience,
    education: Number.isFinite(base.education) && base.education >= 0 ? base.education : DEFAULT_WEIGHTS.education,
    keywords: Number.isFinite(base.keywords) && base.keywords >= 0 ? base.keywords : DEFAULT_WEIGHTS.keywords,
  };
  const sum = clean.skills + clean.experience + clean.education + clean.keywords;
  if (sum <= 0) return { ...DEFAULT_WEIGHTS };
  const factor = 100 / sum;
  return {
    skills: clean.skills * factor,
    experience: clean.experience * factor,
    education: clean.education * factor,
    keywords: clean.keywords * factor,
  };
}
