import "server-only";
import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { opportunities, sources } from "@/db/schema";
import { CONNECTORS, CONNECTOR_BY_KEY, HttpFetchError, type Connector, type RawOpportunity } from "@/lib/agents/connectors";
import { classifyDomain, extractSkillsFromText, isTechnicalSkill, normalizeKnownSkills } from "@/lib/skills";
import { trimError, withAgentRun } from "@/lib/agents/run";
import { isSafeHttpUrl, safeHttpUrl } from "@/lib/url";

const INTERN_RE = /\b(intern|internship|interns|trainee|apprentice|apprenticeship|graduate program|graduate scheme|new grad|university grad|early career|working student|praktikum|placement|co-?op|fresher|entry[- ]level|junior)\b/i;
/** Titles must look like a technology / data role; descriptions are too noisy to decide this. */
const TECH_TITLE_RE = /\b(software|developer|programmer|programming|engineering|engineer|technical staff|member of technical staff|research scientist|research engineer|forward deployed|architect|infrastructure|data|analyst|analytics|scientist|machine learning|deep learning|applied ai|ml|ai|artificial intelligence|devops|sre|site reliability|cloud|platform|security|cyber|soc|qa|quality assurance|test|tester|testing|mobile|android|ios|frontend|front end|backend|back end|full[- ]?stack|fullstack|web|java|python|react|node|database|dba|sde|technical|it support|systems?|network|embedded|firmware|robotics|autonomous|perception|compiler|kernel|automation)\b/i;
const TECH_DOMAINS = new Set(["software_engineering", "data", "ai_ml", "mobile", "devops", "qa", "security"]);

export function fingerprintOf(company: string, title: string, location: string | null | undefined): string {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/\b(senior|sr|junior|jr|lead|staff|principal)\b/g, "")
      .replace(/[^a-z0-9 ]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  return createHash("sha1").update(`${norm(company)}|${norm(title)}|${norm(location ?? "")}`).digest("hex").slice(0, 40);
}

/** Seeds/updates the source registry from the connector declarations. */
export async function ensureSources(): Promise<void> {
  for (const c of CONNECTORS) {
    await db
      .insert(sources)
      .values({
        key: c.key,
        name: c.name,
        kind: c.kind,
        homepage: c.homepage,
        docsUrl: c.docsUrl,
        authRequirement: c.authRequirement,
        requiredEnv: c.requiredEnv,
        permittedUseNote: c.permittedUseNote,
        enabled: true,
        status: c.configured() ? "idle" : "unconfigured",
        statusDetail: c.configured() ? null : `Waiting for environment configuration: ${c.requiredEnv.join(", ")}`,
      })
      .onConflictDoUpdate({
        target: sources.key,
        set: {
          name: c.name,
          kind: c.kind,
          homepage: c.homepage,
          docsUrl: c.docsUrl,
          authRequirement: c.authRequirement,
          requiredEnv: c.requiredEnv,
          permittedUseNote: c.permittedUseNote,
        },
      });
  }
}

export type NormalizedOpportunity = {
  sourceKey: string;
  sourceName: string;
  sourceId: string;
  externalUrl: string;
  title: string;
  company: string;
  companyLogoUrl: string | null;
  description: string;
  opportunityType: "internship" | "job";
  employmentType: string | null;
  domain: string;
  location: string | null;
  remoteType: "remote" | "hybrid" | "onsite" | "unknown";
  salaryText: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  currency: string | null;
  durationText: string | null;
  postedAt: Date | null;
  deadline: Date | null;
  requiredSkills: string[];
  preferredSkills: string[];
  tags: string[];
  eligibility: string | null;
  degreeRequirement: string | null;
  experienceRequirement: string | null;
  fingerprint: string;
};

const DURATION_RE = /\b(\d+\s*(?:-|to)?\s*\d*\s*(?:months?|weeks?|years?))\b/i;
const DEGREE_RE = /\b(b\.?tech|b\.?e\.?|b\.?sc|bca|mca|m\.?tech|bachelor'?s?|master'?s?|any degree|pursuing|final year|pre-final year)\b[^.\n]{0,70}/i;
const EXP_RE = /\b(\d+\+?\s*(?:-|to)?\s*\d*\s*years?)\b[^.\n]{0,40}/i;

export function normalizeOpportunity(c: Connector, raw: RawOpportunity): NormalizedOpportunity {
  const title = raw.title.trim().slice(0, 280) || "Untitled";
  const company = (raw.company || "").trim().slice(0, 180);
  const description = (raw.description || "").slice(0, 12000);
  const haystack = `${title} ${description.slice(0, 600)}`;
  const isInternship = INTERN_RE.test(title) || /\bintern(ship)?\b/i.test(description.slice(0, 400));
  const domain = classifyDomain(title, description);
  const detected = extractSkillsFromText(`${title}\n${description}`);
  // Soft skills are not used as match requirements: almost every profile has them,
  // which would inflate the skill score for unrelated roles.
  const technicalDetected = detected.filter(isTechnicalSkill);
  const fromTags = normalizeKnownSkills((raw.tags ?? []).filter((t) => t.length < 40)).filter(isTechnicalSkill);
  const requiredSkills = fromTags.length > 0 ? fromTags.slice(0, 20) : technicalDetected.slice(0, 8);
  const preferredSkills = technicalDetected.filter((s) => !requiredSkills.includes(s)).slice(0, 10);

  const remoteType: NormalizedOpportunity["remoteType"] = /hybrid/i.test(haystack)
    ? "hybrid"
    : raw.remote === true || /\b(fully remote|remote|work from home|wfh)\b/i.test(haystack)
      ? "remote"
      : raw.location
        ? "onsite"
        : "unknown";

  const salaryText = raw.salaryText?.slice(0, 160) ?? null;
  const currency = raw.currency ?? (salaryText?.includes("$") ? "USD" : salaryText?.includes("₹") ? "INR" : salaryText?.includes("€") ? "EUR" : null);

  return {
    sourceKey: c.key,
    sourceName: c.name,
    sourceId: raw.sourceId.slice(0, 280),
    externalUrl: raw.url.slice(0, 2000),
    title,
    company,
    companyLogoUrl: safeHttpUrl(raw.companyLogoUrl)?.slice(0, 500) ?? null,
    description,
    opportunityType: isInternship ? "internship" : "job",
    employmentType: raw.employmentType?.slice(0, 60) ?? null,
    domain,
    location: raw.location?.slice(0, 180) ?? null,
    remoteType,
    salaryText,
    salaryMin: raw.salaryMin ?? null,
    salaryMax: raw.salaryMax ?? null,
    currency,
    durationText: description.match(DURATION_RE)?.[0]?.slice(0, 100) ?? null,
    postedAt: raw.postedAt ?? null,
    deadline: raw.deadline ?? null,
    requiredSkills,
    preferredSkills,
    tags: (raw.tags ?? []).map((t) => t.slice(0, 40)).slice(0, 25),
    eligibility: description.match(/(?:eligibility|requirements?|qualifications?|who can apply)[^\n]{0,300}/i)?.[0]?.slice(0, 400) ?? null,
    degreeRequirement: description.match(DEGREE_RE)?.[0]?.slice(0, 180) ?? null,
    experienceRequirement: description.match(EXP_RE)?.[0]?.slice(0, 100) ?? null,
    fingerprint: fingerprintOf(company, title, raw.location ?? null),
  };
}

/**
 * Relevance gate. The title decides whether a listing is in scope for a
 * technology / data career platform; the description is only used as a
 * tie-breaker for internships. Non-tech roles (sales, marketing, finance,
 * recruiting, operations) are rejected and counted.
 */
export function isRelevant(n: NormalizedOpportunity, now = new Date()): { keep: boolean; reason?: string } {
  if (!isSafeHttpUrl(n.externalUrl)) return { keep: false, reason: "missing_application_url" };
  if (!n.title || n.title === "Untitled") return { keep: false, reason: "missing_title" };
  if (n.deadline && n.deadline.getTime() <= now.getTime()) return { keep: false, reason: "deadline_passed" };
  const titleInScope = TECH_TITLE_RE.test(n.title);
  if (n.opportunityType === "internship") {
    return titleInScope || TECH_DOMAINS.has(n.domain) ? { keep: true } : { keep: false, reason: "internship_outside_tech_scope" };
  }
  if (titleInScope) return { keep: true };
  return { keep: false, reason: "title_outside_tech_scope" };
}

export type SourceRunResult = {
  sourceKey: string;
  status: "ok" | "partial" | "blocked" | "error" | "unconfigured";
  detail: string;
  fetched: number;
  accepted: number;
  rejected: number;
  duplicates: number;
  pages: number;
  durationMs: number;
};

export type DiscoveryResult = {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  sourcesRun: number;
  totalFetched: number;
  totalAccepted: number;
  totalRejected: number;
  totalDuplicates: number;
  perSource: SourceRunResult[];
};

const CHUNK = 300;

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Internship Discovery Agent.
 * Fetches genuine listings from every enabled public source, normalises them,
 * filters to early-career/tech scope, prevents duplicates and refreshes stats.
 */
export async function discoverOpportunities(opts: {
  triggeredBy?: string;
  userId?: number | null;
  sourceKeys?: string[];
  pagesPerSource?: number;
} = {}): Promise<DiscoveryResult> {
  await ensureSources();
  const { result } = await withAgentRun(
    "internship_discovery",
    { triggeredBy: opts.triggeredBy ?? "system", userId: opts.userId ?? null },
    async (log) => {
      const startedAt = Date.now();
      const rows = await db.select().from(sources);
      const selected = rows.filter((r) => r.enabled && (opts.sourceKeys?.length ? opts.sourceKeys.includes(r.key) : true));
      const perSource: SourceRunResult[] = [];

      for (const src of selected) {
        const connector = CONNECTOR_BY_KEY.get(src.key);
        const t0 = Date.now();
        if (!connector) {
          perSource.push({ sourceKey: src.key, status: "unconfigured", detail: "No connector implementation registered.", fetched: 0, accepted: 0, rejected: 0, duplicates: 0, pages: 0, durationMs: 0 });
          continue;
        }
        if (!connector.configured()) {
          const detail = `Unconfigured. Required environment variables: ${connector.requiredEnv.join(", ") || "none"}`;
          await db.update(sources).set({ status: "unconfigured", statusDetail: detail, lastRunAt: new Date() }).where(eq(sources.key, src.key));
          perSource.push({ sourceKey: src.key, status: "unconfigured", detail, fetched: 0, accepted: 0, rejected: 0, duplicates: 0, pages: 0, durationMs: 0 });
          continue;
        }

        const maxPages = Math.max(1, Math.min(opts.pagesPerSource ?? connector.maxPages, connector.maxPages));
        const raws: RawOpportunity[] = [];
        let pages = 0;
        let pageError: string | null = null;
        let blocked = false;
        for (let page = 1; page <= maxPages; page += 1) {
          try {
            const res = await connector.fetchPage({ page });
            pages += 1;
            raws.push(...res.items);
            if (!res.hasMore) break;
          } catch (e) {
            pageError = trimError(e);
            if (e instanceof HttpFetchError && (e.status === 403 || e.status === 429 || e.status === 401)) blocked = true;
            break;
          }
        }

        if (raws.length === 0 && pageError) {
          const status = blocked ? "blocked" : "error";
          await db
            .update(sources)
            .set({
              status,
              statusDetail: blocked
                ? `Provider refused access (${pageError}). Not bypassed — CareerPilot never circumvents access controls.`
                : pageError,
              lastRunAt: new Date(),
              lastError: pageError,
              consecutiveFailures: sql`${sources.consecutiveFailures} + 1`,
            })
            .where(eq(sources.key, src.key));
          perSource.push({ sourceKey: src.key, status, detail: pageError, fetched: 0, accepted: 0, rejected: 0, duplicates: 0, pages, durationMs: Date.now() - t0 });
          continue;
        }

        // normalise + relevance gate
        const normalized: NormalizedOpportunity[] = [];
        let rejected = 0;
        for (const raw of raws) {
          const n = normalizeOpportunity(connector, raw);
          const gate = isRelevant(n);
          if (gate.keep) normalized.push(n);
          else rejected += 1;
        }

        // duplicate fingerprints already stored (from any source)
        const fps = [...new Set(normalized.map((n) => n.fingerprint))];
        const existingByFp = new Map<string, number>();
        for (const part of chunk(fps, CHUNK)) {
          if (part.length === 0) continue;
          const found = await db
            .select({ id: opportunities.id, fingerprint: opportunities.fingerprint, sourceKey: opportunities.sourceKey })
            .from(opportunities)
            .where(inArray(opportunities.fingerprint, part));
          for (const f of found) existingByFp.set(f.fingerprint, f.id);
        }
        // also map (sourceKey, sourceId) already stored
        const existingSourceIds = new Set<string>();
        for (const part of chunk(normalized.map((n) => n.sourceId), CHUNK)) {
          if (part.length === 0) continue;
          const found = await db
            .select({ sourceId: opportunities.sourceId })
            .from(opportunities)
            .where(and(eq(opportunities.sourceKey, src.key), inArray(opportunities.sourceId, part)));
          for (const f of found) existingSourceIds.add(f.sourceId);
        }

        const seenInRun = new Set<string>();
        const toWrite: (Omit<NormalizedOpportunity, "fingerprint"> & { fingerprint: string; duplicateOf: number | null })[] = [];
        let duplicates = 0;
        for (const n of normalized) {
          if (seenInRun.has(n.sourceId)) {
            duplicates += 1;
            continue;
          }
          seenInRun.add(n.sourceId);
          const fpOwner = existingByFp.get(n.fingerprint);
          const isDuplicate = fpOwner !== undefined && !existingSourceIds.has(n.sourceId);
          if (isDuplicate) duplicates += 1;
          toWrite.push({ ...n, duplicateOf: isDuplicate ? fpOwner : null });
        }

        let accepted = 0;
        const now = new Date();
        const durationMs = Date.now() - t0;
        const status: SourceRunResult["status"] = pageError ? "partial" : "ok";
        try {
          await db.transaction(async (tx) => {
            for (const part of chunk(toWrite, 100)) {
              if (part.length === 0) continue;
              const res = await tx
                .insert(opportunities)
                .values(
                  part.map((p) => ({
                    ...p,
                    verificationStatus: "discovered",
                    verificationScore: 0,
                    isActive: true,
                    firstSeenAt: now,
                    lastSeenAt: now,
                  })),
                )
                .onConflictDoUpdate({
                  target: [opportunities.sourceKey, opportunities.sourceId],
                  set: {
                    title: sql`excluded.title`,
                    company: sql`excluded.company`,
                    description: sql`excluded.description`,
                    externalUrl: sql`excluded.external_url`,
                    location: sql`excluded.location`,
                    remoteType: sql`excluded.remote_type`,
                    salaryText: sql`excluded.salary_text`,
                    salaryMin: sql`excluded.salary_min`,
                    salaryMax: sql`excluded.salary_max`,
                    postedAt: sql`excluded.posted_at`,
                    deadline: sql`excluded.deadline`,
                    requiredSkills: sql`excluded.required_skills`,
                    preferredSkills: sql`excluded.preferred_skills`,
                    tags: sql`excluded.tags`,
                    lastSeenAt: now,
                    isActive: sql`case when excluded.deadline is not null and excluded.deadline <= now() then false when ${opportunities.verificationStatus} = 'rejected' then false when ${opportunities.verificationStatus} = 'expired' and excluded.external_url is not distinct from ${opportunities.externalUrl} then false else true end`,
                    verificationStatus: sql`case when excluded.deadline is not null and excluded.deadline <= now() then 'expired' when ${opportunities.verificationStatus} = 'rejected' then 'rejected' when ${opportunities.verificationStatus} = 'expired' and excluded.external_url is not distinct from ${opportunities.externalUrl} then 'expired' when ${opportunities.verificationStatus} = 'expired' and excluded.external_url is distinct from ${opportunities.externalUrl} then 'discovered' else ${opportunities.verificationStatus} end`,
                  },
                })
                .returning({ id: opportunities.id });
              accepted += res.length;
            }

            await tx
              .update(sources)
              .set({
                status,
                statusDetail: pageError ? `Page fetch failed after ${pages} page(s): ${pageError}` : null,
                lastRunAt: new Date(),
                lastSuccessAt: new Date(),
                lastError: pageError,
                fetchedTotal: sql`${sources.fetchedTotal} + ${raws.length}`,
                acceptedTotal: sql`${sources.acceptedTotal} + ${accepted}`,
                rejectedTotal: sql`${sources.rejectedTotal} + ${rejected}`,
                duplicateTotal: sql`${sources.duplicateTotal} + ${duplicates}`,
                consecutiveFailures: pageError ? sql`${sources.consecutiveFailures} + 1` : 0,
                avgDurationMs: durationMs,
              })
              .where(eq(sources.key, src.key));
          });

          perSource.push({ sourceKey: src.key, status, detail: pageError ?? `${raws.length} listings fetched across ${pages} page(s).`, fetched: raws.length, accepted, rejected, duplicates, pages, durationMs });
        } catch (dbErr) {
          const errMsg = trimError(dbErr);
          await db
            .update(sources)
            .set({
              status: "error",
              statusDetail: `Database batch error: ${errMsg}`,
              lastRunAt: new Date(),
              lastError: errMsg,
              consecutiveFailures: sql`${sources.consecutiveFailures} + 1`,
            })
            .where(eq(sources.key, src.key))
            .catch(() => undefined);
          perSource.push({ sourceKey: src.key, status: "error", detail: errMsg, fetched: raws.length, accepted: 0, rejected, duplicates, pages, durationMs: Date.now() - t0 });
        }
      }

      const result: DiscoveryResult = {
        startedAt: new Date(startedAt).toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        sourcesRun: perSource.length,
        totalFetched: perSource.reduce((a, s) => a + s.fetched, 0),
        totalAccepted: perSource.reduce((a, s) => a + s.accepted, 0),
        totalRejected: perSource.reduce((a, s) => a + s.rejected, 0),
        totalDuplicates: perSource.reduce((a, s) => a + s.duplicates, 0),
        perSource,
      };
      log(
        `Discovery run finished: ${result.totalAccepted} listings accepted from ${result.sourcesRun} source(s), ${result.totalFetched} fetched, ${result.totalRejected} filtered out, ${result.totalDuplicates} duplicates skipped.`,
        { ...result, perSource: perSource.map((s) => ({ key: s.sourceKey, status: s.status, fetched: s.fetched, accepted: s.accepted })) },
      );
      return result;
    },
  );
  return result;
}
