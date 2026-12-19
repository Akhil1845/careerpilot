import "server-only";
import { safeExternalFetch } from "@/lib/ssrf";

/**
 * Source connectors for autonomous opportunity discovery.
 *
 * Rules followed here:
 *  - Only documented, public, machine-readable endpoints.
 *  - No scraping of private/restricted content, no CAPTCHA or anti-bot bypass.
 *    (The Muse requires MUSE_API_KEY; Cloudflare blocks unauthenticated
 *    datacenter traffic and is never bypassed.)
 *  - Keyed aggregators (JSearch, SerpApi Google Jobs, Adzuna, USAJOBS) stay
 *    "unconfigured" until the operator provides documented API keys.
 */

export type RawOpportunity = {
  sourceId: string;
  url: string;
  title: string;
  company: string;
  companyLogoUrl?: string | null;
  description: string;
  location?: string | null;
  remote?: boolean | null;
  employmentType?: string | null;
  tags?: string[];
  salaryText?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  currency?: string | null;
  postedAt?: Date | null;
  deadline?: Date | null;
};

export type ConnectorResult = { items: RawOpportunity[]; hasMore: boolean; fetched: number };
export type ConnectorContext = { page: number };

export type Connector = {
  key: string;
  name: string;
  kind: "api" | "feed" | "board";
  homepage: string;
  docsUrl: string;
  authRequirement: "none" | "api_key";
  requiredEnv: string[];
  permittedUseNote: string;
  maxPages: number;
  configured: () => boolean;
  fetchPage: (ctx: ConnectorContext) => Promise<ConnectorResult>;
};

const UA = "CareerPilot/1.0 (student career platform; respects robots.txt and provider rate limits)";

const DEFAULT_GREENHOUSE_TOKENS = [
  "stripe",
  "anthropic",
  "databricks",
  "cloudflare",
  "figma",
  "airbnb",
  "discord",
  "waymo",
  "spacex",
  "coinbase",
  "dropbox",
  "reddit",
  "pinterest",
  "scaleai",
  "gitlab",
  "twilio",
  "mongodb",
  "lyft",
  "duolingo",
  "asana",
  "robinhood",
  "brex",
];
const DEFAULT_LEVER_TOKENS = ["palantir"];
const DEFAULT_ASHBY_BOARDS = ["openai", "notion", "linear", "perplexity", "ramp", "cohere", "elevenlabs", "supabase", "thoughtworks"];
const DEFAULT_SMARTRECRUITERS_COMPANIES = ["BoschGroup", "ServiceNow", "Freshworks", "PhonePeLimited"];
const DEFAULT_ENTERPRISE_QUERIES = [
  "Google OR Microsoft OR Amazon OR Adobe OR Apple OR NVIDIA software engineer intern",
  "Atlassian OR Intuit OR Oracle OR Salesforce OR Uber OR Netflix software engineer",
  "Flipkart OR PhonePe OR Razorpay OR PayPal OR Qualcomm OR Walmart software engineer",
  "Accenture OR EPAM OR Infosys OR TCS OR Cognizant OR Deloitte software developer",
  "Copart OR Zoho OR LTIMindtree OR Capgemini OR Persistent software engineer",
];

const COMPANY_DISPLAY_NAMES: Record<string, string> = {
  openai: "OpenAI",
  scaleai: "Scale AI",
  spacex: "SpaceX",
  gitlab: "GitLab",
  mongodb: "MongoDB",
  elevenlabs: "ElevenLabs",
  waymo: "Waymo (Alphabet)",
  thoughtworks: "Thoughtworks",
  BoschGroup: "Bosch Group",
  ServiceNow: "ServiceNow",
  Freshworks: "Freshworks",
  PhonePeLimited: "PhonePe",
};

const PRIORITY_ROLE_RE =
  /\b(intern|internship|new grad|university grad|software|developer|engineer|technical staff|research scientist|research engineer|data|ml|ai|cloud|devops|security|qa|full[- ]?stack|frontend|backend|sde|architect|infrastructure|graduate|entry)\b/i;

export function parseBoardList(envValue: string | undefined, defaults: string[]): string[] {
  const raw = envValue?.trim();
  if (!raw) return defaults;
  if (raw.toLowerCase() === "none") return [];
  return [...new Set(raw.split(",").map((t) => t.trim()).filter(Boolean))];
}

export function pickPrioritizedRows<T>(rows: T[], getTitle: (row: T) => string, getDate: (row: T) => Date | null, limit: number): T[] {
  const scored = rows.map((row) => {
    const title = getTitle(row);
    const priority = /\bintern/i.test(title) ? 2 : PRIORITY_ROLE_RE.test(title) ? 1 : 0;
    const ts = getDate(row)?.getTime() ?? 0;
    return { row, priority, ts };
  });
  scored.sort((a, b) => b.priority - a.priority || b.ts - a.ts);
  return scored.slice(0, limit).map((s) => s.row);
}

function formatCompanyName(token: string): string {
  return (
    COMPANY_DISPLAY_NAMES[token] ??
    token.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

function xmlTagRaw(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return m?.[1] ?? "";
}

function xmlTagsRaw(block: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "gi");
  const out: string[] = [];
  for (const m of block.matchAll(re)) {
    if (m[1]) out.push(m[1]);
  }
  return out;
}

function decodeXmlText(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&amp;/g, "&")
    .trim();
}

export function stripHtml(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|br|tr)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 12000);
}

export class HttpFetchError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function getJson(url: string, headers: Record<string, string> = {}, retries = 1): Promise<unknown> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { accept: "application/json", "user-agent": UA, ...headers },
        signal: AbortSignal.timeout(20_000),
        cache: "no-store",
        redirect: "follow",
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new HttpFetchError(res.status, `HTTP ${res.status} from ${new URL(url).host}${body.includes("Just a moment") ? " (Cloudflare challenge)" : ""}`);
      }
      return (await res.json()) as unknown;
    } catch (e) {
      lastErr = e;
      const status = e instanceof HttpFetchError ? e.status : 0;
      if (status >= 400 && status < 500 && status !== 429) break;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Request failed");
}

async function getText(url: string, headers: Record<string, string> = {}, timeoutMs = 20_000): Promise<string> {
  const res = await fetch(url, { headers: { "user-agent": UA, ...headers }, signal: AbortSignal.timeout(timeoutMs), cache: "no-store", redirect: "follow" });
  if (!res.ok) throw new HttpFetchError(res.status, `HTTP ${res.status} from ${new URL(url).host}`);
  return res.text();
}

const toDate = (v: unknown): Date | null => {
  if (!v) return null;
  if (typeof v === "number") return new Date(v > 1e12 ? v : v * 1000);
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : String(v));

/* ------------------------------ Arbeitnow ------------------------------ */

const arbeitnow: Connector = {
  key: "arbeitnow",
  name: "Arbeitnow Job Board API",
  kind: "api",
  homepage: "https://www.arbeitnow.com/",
  docsUrl: "https://www.arbeitnow.com/api/job-board-api",
  authRequirement: "none",
  requiredEnv: [],
  permittedUseNote: "Public documented JSON feed intended for job-board consumption. No authentication, no rate-limit header published; we paginate at most 3 pages per run.",
  maxPages: 3,
  configured: () => true,
  async fetchPage({ page }) {
    const json = (await getJson(`https://www.arbeitnow.com/api/job-board-api?page=${page}`)) as { data?: unknown[]; links?: { next?: string | null } };
    const rows = asArray(json.data);
    const items = rows.map((r) => {
      const o = r as Record<string, unknown>;
      return {
        sourceId: str(o.slug) || str(o.url),
        url: str(o.url),
        title: str(o.title),
        company: str(o.company_name),
        description: stripHtml(str(o.description)),
        location: str(o.location) || null,
        remote: Boolean(o.remote),
        employmentType: asArray(o.job_types).map(str).join(", ") || null,
        tags: [...asArray(o.tags).map(str), ...asArray(o.job_types).map(str)].filter(Boolean),
        postedAt: toDate(o.created_at),
      } satisfies RawOpportunity;
    });
    return { items, hasMore: Boolean(json.links?.next), fetched: rows.length };
  },
};

/* ------------------------------ Remotive ------------------------------ */

const remotive: Connector = {
  key: "remotive",
  name: "Remotive Remote Jobs API",
  kind: "api",
  homepage: "https://remotive.com/",
  docsUrl: "https://remotive.com/api/remote-jobs",
  authRequirement: "none",
  requiredEnv: [],
  permittedUseNote: "Public API documented for remote job aggregation. Attribution to Remotive is stored with every listing via sourceKey.",
  maxPages: 1,
  configured: () => true,
  async fetchPage() {
    const json = (await getJson("https://remotive.com/api/remote-jobs?limit=200")) as { jobs?: unknown[] };
    const rows = asArray(json.jobs);
    const items = rows.map((r) => {
      const o = r as Record<string, unknown>;
      return {
        sourceId: str(o.id),
        url: str(o.url),
        title: str(o.title),
        company: str(o.company_name),
        companyLogoUrl: str(o.company_logo) || null,
        description: stripHtml(str(o.description)),
        location: str(o.candidate_required_location) || "Remote",
        remote: true,
        employmentType: str(o.job_type) || null,
        tags: [str(o.category), ...asArray(o.tags).map(str)].filter(Boolean),
        salaryText: str(o.salary) || null,
        postedAt: toDate(o.publication_date),
      } satisfies RawOpportunity;
    });
    return { items, hasMore: false, fetched: rows.length };
  },
};

/* ------------------------------ RemoteOK ------------------------------ */

const remoteok: Connector = {
  key: "remoteok",
  name: "RemoteOK Public API",
  kind: "api",
  homepage: "https://remoteok.com/",
  docsUrl: "https://remoteok.com/api",
  authRequirement: "none",
  requiredEnv: [],
  permittedUseNote: "Public JSON feed (first array element is a legal notice and is skipped). Attribution retained via listing URL and source key.",
  maxPages: 1,
  configured: () => true,
  async fetchPage() {
    const json = await getJson("https://remoteok.com/api");
    const rows = asArray(json).filter((r) => {
      const o = r as Record<string, unknown>;
      return o && o.id && o.position;
    });
    const items = rows.map((r) => {
      const o = r as Record<string, unknown>;
      return {
        sourceId: str(o.id),
        url: str(o.apply_url) || str(o.url),
        title: str(o.position),
        company: str(o.company),
        companyLogoUrl: str(o.company_logo) || null,
        description: stripHtml(str(o.description)),
        location: str(o.location) || "Remote",
        remote: true,
        employmentType: asArray(o.tags).map(str).includes("full-time") ? "full-time" : null,
        tags: asArray(o.tags).map(str),
        salaryMin: num(o.salary_min),
        salaryMax: num(o.salary_max),
        postedAt: toDate(o.date),
      } satisfies RawOpportunity;
    });
    return { items, hasMore: false, fetched: rows.length };
  },
};

/* ------------------------------ Greenhouse Public Boards ------------------------------ */

const greenhouse: Connector = {
  key: "greenhouse",
  name: "Greenhouse Top-Tier Boards (Waymo, SpaceX, Stripe, Anthropic, Databricks...)",
  kind: "board",
  homepage: "https://www.greenhouse.io/",
  docsUrl: "https://developers.greenhouse.io/job-board.html",
  authRequirement: "none",
  requiredEnv: [],
  permittedUseNote:
    "Public Greenhouse Job Board JSON endpoints across 22 verified top-tier companies (Waymo, SpaceX, Stripe, Anthropic, Databricks, Cloudflare, Figma, Airbnb, Coinbase, Reddit, MongoDB, GitLab, Scale AI, Robinhood, etc.; override with GREENHOUSE_BOARD_TOKENS).",
  maxPages: 1,
  configured: () => parseBoardList(process.env.GREENHOUSE_BOARD_TOKENS, DEFAULT_GREENHOUSE_TOKENS).length > 0,
  async fetchPage() {
    const tokens = parseBoardList(process.env.GREENHOUSE_BOARD_TOKENS, DEFAULT_GREENHOUSE_TOKENS);
    const items: RawOpportunity[] = [];
    let fetched = 0;

    // Fetch lightweight job indexes first so large boards (e.g. SpaceX 3500+ roles) never bloat memory
    const indexResults = await Promise.allSettled(
      tokens.map(async (token) => {
        const json = (await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs`)) as { jobs?: unknown[] };
        const rows = asArray(json.jobs) as Record<string, unknown>[];
        const selected = pickPrioritizedRows(
          rows,
          (o) => str(o.title),
          (o) => toDate(o.updated_at),
          10,
        );
        return { token, total: rows.length, selected };
      }),
    );

    const detailTasks: { token: string; summary: Record<string, unknown> }[] = [];
    for (const res of indexResults) {
      if (res.status !== "fulfilled") continue;
      fetched += res.value.total;
      for (const summary of res.value.selected) {
        detailTasks.push({ token: res.value.token, summary });
      }
    }

    // Fetch full descriptions for selected top roles with bounded concurrency
    const concurrency = 14;
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, detailTasks.length) }, async () => {
      while (cursor < detailTasks.length) {
        const task = detailTasks[cursor++]!;
        const { token, summary } = task;
        const company = formatCompanyName(token);
        const loc = (summary.location ?? {}) as Record<string, unknown>;
        let contentHtml = "";
        try {
          const detail = (await getJson(
            `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs/${encodeURIComponent(str(summary.id))}`,
            {},
            0,
          )) as Record<string, unknown>;
          contentHtml = str(detail.content);
        } catch {
          // Keep summary metadata even if individual detail fetch times out
        }
        items.push({
          sourceId: `${token}:${str(summary.id)}`,
          url: str(summary.absolute_url),
          title: str(summary.title),
          company,
          description: stripHtml(contentHtml),
          location: str(loc.name) || null,
          remote: /remote/i.test(str(loc.name)),
          postedAt: toDate(summary.updated_at),
        });
      }
    });
    await Promise.all(workers);

    return { items, hasMore: false, fetched };
  },
};

/* ------------------------------ Lever Public Boards ------------------------------ */

const lever: Connector = {
  key: "lever",
  name: "Lever Company Boards (Palantir...)",
  kind: "board",
  homepage: "https://www.lever.co/",
  docsUrl: "https://github.com/lever/postings-api",
  authRequirement: "none",
  requiredEnv: [],
  permittedUseNote: "Public Lever Postings JSON endpoints for tech companies (defaults include Palantir; override with LEVER_BOARD_TOKENS).",
  maxPages: 1,
  configured: () => parseBoardList(process.env.LEVER_BOARD_TOKENS, DEFAULT_LEVER_TOKENS).length > 0,
  async fetchPage() {
    const tokens = parseBoardList(process.env.LEVER_BOARD_TOKENS, DEFAULT_LEVER_TOKENS);
    const items: RawOpportunity[] = [];
    let fetched = 0;

    const results = await Promise.allSettled(
      tokens.map(async (token) => {
        const json = await getJson(`https://api.lever.co/v0/postings/${encodeURIComponent(token)}?mode=json`);
        const rows = asArray(json) as Record<string, unknown>[];
        const selected = pickPrioritizedRows(
          rows,
          (o) => str(o.text),
          (o) => toDate(o.createdAt),
          35,
        );
        return { token, total: rows.length, selected };
      }),
    );

    for (const res of results) {
      if (res.status !== "fulfilled") continue;
      const { token, total, selected } = res.value;
      fetched += total;
      const company = formatCompanyName(token);
      for (const o of selected) {
        const cats = (o.categories ?? {}) as Record<string, unknown>;
        items.push({
          sourceId: `${token}:${str(o.id)}`,
          url: str(o.hostedUrl),
          title: str(o.text),
          company,
          description: stripHtml(str(o.descriptionPlain) || str(o.description)),
          location: str(cats.location) || null,
          remote: /remote/i.test(str(cats.location)),
          employmentType: str(cats.commitment) || null,
          tags: [str(cats.team), str(cats.commitment)].filter(Boolean),
          postedAt: toDate(o.createdAt),
        });
      }
    }
    return { items, hasMore: false, fetched };
  },
};

/* ------------------------------ Ashby Public Boards ------------------------------ */

const ashby: Connector = {
  key: "ashby",
  name: "Ashby Top-Tier AI & Tech Boards (OpenAI, Thoughtworks, Notion, Linear...)",
  kind: "board",
  homepage: "https://www.ashbyhq.com/",
  docsUrl: "https://developers.ashbyhq.com/reference/job-postings-api",
  authRequirement: "none",
  requiredEnv: [],
  permittedUseNote:
    "Official Ashby public Job Postings JSON API (defaults include OpenAI, Thoughtworks, Notion, Linear, Perplexity, Ramp, Cohere, ElevenLabs, Supabase; override with ASHBY_BOARD_TOKENS).",
  maxPages: 1,
  configured: () => parseBoardList(process.env.ASHBY_BOARD_TOKENS, DEFAULT_ASHBY_BOARDS).length > 0,
  async fetchPage() {
    const boards = parseBoardList(process.env.ASHBY_BOARD_TOKENS, DEFAULT_ASHBY_BOARDS);
    const items: RawOpportunity[] = [];
    let fetched = 0;

    const results = await Promise.allSettled(
      boards.map(async (board) => {
        const json = (await getJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}?includeCompensation=true`)) as { jobs?: unknown[] };
        const rows = asArray(json.jobs) as Record<string, unknown>[];
        const selected = pickPrioritizedRows(
          rows,
          (o) => str(o.title),
          (o) => toDate(o.publishedAt),
          20,
        );
        return { board, total: rows.length, selected };
      }),
    );

    for (const res of results) {
      if (res.status !== "fulfilled") continue;
      const { board, total, selected } = res.value;
      fetched += total;
      const company = formatCompanyName(board);
      for (const o of selected) {
        const comp = (o.compensation ?? {}) as Record<string, unknown>;
        const desc = str(o.descriptionPlain).trim() || stripHtml(str(o.descriptionHtml));
        items.push({
          sourceId: `${board}:${str(o.id)}`,
          url: str(o.jobUrl) || str(o.applyUrl),
          title: str(o.title),
          company,
          description: desc.slice(0, 12000),
          location: str(o.location) || null,
          remote: Boolean(o.isRemote) || /remote/i.test(str(o.workplaceType)),
          employmentType: str(o.employmentType) || null,
          salaryText: str(comp.compensationTierSummary) || null,
          tags: [str(o.department), str(o.team)].filter(Boolean),
          postedAt: toDate(o.publishedAt),
        });
      }
    }
    return { items, hasMore: false, fetched };
  },
};

/* ------------------------------ SmartRecruiters Public Postings ------------------------------ */

const smartrecruiters: Connector = {
  key: "smartrecruiters",
  name: "SmartRecruiters Enterprise Boards (ServiceNow, Freshworks, PhonePe, Bosch Group)",
  kind: "board",
  homepage: "https://www.smartrecruiters.com/",
  docsUrl: "https://developers.smartrecruiters.com/",
  authRequirement: "none",
  requiredEnv: [],
  permittedUseNote: "Official SmartRecruiters public Posting API (defaults include BoschGroup, ServiceNow, Freshworks, PhonePeLimited; override with SMARTRECRUITERS_COMPANIES).",
  maxPages: 1,
  configured: () => parseBoardList(process.env.SMARTRECRUITERS_COMPANIES, DEFAULT_SMARTRECRUITERS_COMPANIES).length > 0,
  async fetchPage() {
    const companies = parseBoardList(process.env.SMARTRECRUITERS_COMPANIES, DEFAULT_SMARTRECRUITERS_COMPANIES);
    const items: RawOpportunity[] = [];
    let fetched = 0;

    for (const companyId of companies) {
      try {
        const json = (await getJson(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(companyId)}/postings?limit=40`)) as { content?: unknown[] };
        const rows = asArray(json.content) as Record<string, unknown>[];
        fetched += rows.length;
        const selected = pickPrioritizedRows(rows, (o) => str(o.name), (o) => toDate(o.releasedDate), 15);
        const details = await Promise.allSettled(
          selected.map((o) =>
            getJson(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(companyId)}/postings/${encodeURIComponent(str(o.id))}`).then((detail) => ({
              summary: o,
              detail: detail as Record<string, unknown>,
            })),
          ),
        );
        for (const res of details) {
          if (res.status !== "fulfilled") continue;
          const { summary, detail } = res.value;
          const comp = (detail.company ?? summary.company ?? {}) as Record<string, unknown>;
          const loc = (detail.location ?? summary.location ?? {}) as Record<string, unknown>;
          const emp = (detail.typeOfEmployment ?? summary.typeOfEmployment ?? {}) as Record<string, unknown>;
          const fn = (detail.function ?? summary.function ?? {}) as Record<string, unknown>;
          const jobAd = (detail.jobAd ?? {}) as Record<string, unknown>;
          const sections = (jobAd.sections ?? {}) as Record<string, Record<string, unknown>>;
          const htmlDesc = [sections.jobDescription?.text, sections.qualifications?.text].filter(Boolean).join("\n");
          const url = str(detail.postingUrl) || `https://jobs.smartrecruiters.com/${encodeURIComponent(companyId)}/${encodeURIComponent(str(summary.id))}`;
          items.push({
            sourceId: `${companyId}:${str(summary.id)}`,
            url,
            title: str(detail.name) || str(summary.name),
            company: str(comp.name) || formatCompanyName(companyId),
            description: stripHtml(htmlDesc) || str(fn.label),
            location: str(loc.fullLocation) || [str(loc.city), str(loc.region), str(loc.country)].filter(Boolean).join(", ") || null,
            remote: Boolean(loc.remote),
            employmentType: str(emp.label) || null,
            tags: [str(fn.label)].filter(Boolean),
            postedAt: toDate(detail.releasedDate ?? summary.releasedDate),
          });
        }
      } catch {
        // skip unavailable company board without aborting remaining boards
      }
    }
    return { items, hasMore: false, fetched };
  },
};

/* ------------------------------ JSearch (Google Jobs via RapidAPI) ------------------------------ */

const jsearch: Connector = {
  key: "jsearch",
  name: "JSearch — Global & India Enterprise Index (Google, Microsoft, Amazon, Flipkart, Accenture...)",
  kind: "api",
  homepage: "https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch",
  docsUrl: "https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch",
  authRequirement: "api_key",
  requiredEnv: ["JSEARCH_RAPIDAPI_KEY"],
  permittedUseNote:
    "Queries Google-for-Jobs aggregated postings across Google, Microsoft, Amazon, Adobe, Atlassian, Intuit, Oracle, Flipkart, PhonePe, Qualcomm, Accenture, TCS, Infosys, EPAM, Copart and more (requires JSEARCH_RAPIDAPI_KEY).",
  maxPages: 1,
  configured: () => Boolean(process.env.JSEARCH_RAPIDAPI_KEY?.trim()),
  async fetchPage() {
    const key = process.env.JSEARCH_RAPIDAPI_KEY?.trim() ?? "";
    const queries = parseBoardList(process.env.JSEARCH_QUERIES, DEFAULT_ENTERPRISE_QUERIES).slice(0, 5);
    const items: RawOpportunity[] = [];
    let fetched = 0;

    for (const query of queries) {
      const url = `https://jsearch.p.rapidapi.com/search?query=${encodeURIComponent(query)}&page=1&num_pages=1`;
      const json = (await getJson(url, {
        "x-rapidapi-key": key,
        "x-rapidapi-host": "jsearch.p.rapidapi.com",
      })) as { data?: unknown[] };
      const rows = asArray(json.data);
      fetched += rows.length;
      for (const r of rows) {
        const o = r as Record<string, unknown>;
        const loc = [str(o.job_city), str(o.job_state), str(o.job_country)].filter(Boolean).join(", ");
        items.push({
          sourceId: str(o.job_id),
          url: str(o.job_apply_link) || str(o.job_google_link),
          title: str(o.job_title),
          company: str(o.employer_name),
          companyLogoUrl: str(o.employer_logo) || null,
          description: stripHtml(str(o.job_description)),
          location: loc || null,
          remote: Boolean(o.job_is_remote),
          employmentType: str(o.job_employment_type) || null,
          tags: asArray(o.job_required_skills).map(str).filter(Boolean),
          salaryMin: num(o.job_min_salary),
          salaryMax: num(o.job_max_salary),
          currency: str(o.job_salary_currency) || null,
          postedAt: toDate(o.job_posted_at_datetime_utc),
          deadline: toDate(o.job_offer_expiration_datetime_utc),
        });
      }
    }
    return { items, hasMore: false, fetched };
  },
};

/* ------------------------------ SerpApi Google Jobs ------------------------------ */

const serpapiJobs: Connector = {
  key: "serpapi_jobs",
  name: "SerpApi Google Jobs (Google, Microsoft, Amazon, Flipkart, Accenture...)",
  kind: "api",
  homepage: "https://serpapi.com/google-jobs-api",
  docsUrl: "https://serpapi.com/google-jobs-api",
  authRequirement: "api_key",
  requiredEnv: ["SERPAPI_API_KEY"],
  permittedUseNote:
    "Official Google Jobs search results API covering Google, Microsoft, Amazon, Adobe, Atlassian, Intuit, Oracle, Flipkart, PhonePe, Qualcomm, Accenture, EPAM, Copart and more (requires SERPAPI_API_KEY).",
  maxPages: 1,
  configured: () => Boolean(process.env.SERPAPI_API_KEY?.trim()),
  async fetchPage() {
    const key = process.env.SERPAPI_API_KEY?.trim() ?? "";
    const queries = parseBoardList(process.env.SERPAPI_QUERIES, DEFAULT_ENTERPRISE_QUERIES).slice(0, 5);
    const items: RawOpportunity[] = [];
    let fetched = 0;

    for (const query of queries) {
      const url = `https://serpapi.com/search.json?engine=google_jobs&q=${encodeURIComponent(query)}&api_key=${encodeURIComponent(key)}`;
      const json = (await getJson(url)) as { jobs_results?: unknown[] };
      const rows = asArray(json.jobs_results);
      fetched += rows.length;
      for (const r of rows) {
        const o = r as Record<string, unknown>;
        const applyOpts = asArray(o.apply_options) as Record<string, unknown>[];
        const applyLink = str(applyOpts[0]?.link) || str(o.share_link);
        const exts = (o.detected_extensions ?? {}) as Record<string, unknown>;
        items.push({
          sourceId: str(o.job_id),
          url: applyLink,
          title: str(o.title),
          company: str(o.company_name),
          companyLogoUrl: str(o.thumbnail) || null,
          description: stripHtml(str(o.description)),
          location: str(o.location) || null,
          remote: Boolean(exts.work_from_home) || /remote/i.test(str(o.location)),
          employmentType: str(exts.schedule_type) || null,
          postedAt: toDate(exts.posted_at),
        });
      }
    }
    return { items, hasMore: false, fetched };
  },
};

/* ------------------------------ The Muse ------------------------------ */

const themuse: Connector = {
  key: "themuse",
  name: "The Muse Jobs API",
  kind: "api",
  homepage: "https://www.themuse.com/",
  docsUrl: "https://www.themuse.com/developers/api/v2",
  authRequirement: "api_key",
  requiredEnv: ["MUSE_API_KEY"],
  permittedUseNote: "Documented public API. Set MUSE_API_KEY to enable; Cloudflare may block datacenter traffic without a permitted key and is never bypassed.",
  maxPages: 2,
  configured: () => Boolean(process.env.MUSE_API_KEY?.trim()),
  async fetchPage({ page }) {
    const key = process.env.MUSE_API_KEY;
    const url = `https://www.themuse.com/api/public/jobs?page=${page}&category=Internships${key ? `&api_key=${encodeURIComponent(key)}` : ""}`;
    const json = (await getJson(url)) as { results?: unknown[]; page_count?: number; page?: number };
    const rows = asArray(json.results);
    const items = rows.map((r) => {
      const o = r as Record<string, unknown>;
      const company = (o.company ?? {}) as Record<string, unknown>;
      const refs = (o.refs ?? {}) as Record<string, unknown>;
      const locs = asArray(o.locations)
        .map((l) => str((l as Record<string, unknown>).name))
        .filter(Boolean);
      return {
        sourceId: str(o.id),
        url: str(refs.landing_page),
        title: str(o.name),
        company: str(company.name),
        description: stripHtml(str(o.contents)),
        location: locs.join("; ") || null,
        remote: locs.some((l) => /remote/i.test(l)),
        employmentType: asArray(o.levels).map((l) => str((l as Record<string, unknown>).name)).join(", ") || null,
        tags: asArray(o.categories).map((c) => str((c as Record<string, unknown>).name)).filter(Boolean),
        postedAt: toDate(o.publication_date),
      } satisfies RawOpportunity;
    });
    const hasMore = typeof json.page_count === "number" && typeof json.page === "number" ? json.page < json.page_count : false;
    return { items, hasMore, fetched: rows.length };
  },
};

/* ------------------------------ Adzuna ------------------------------ */

const adzuna: Connector = {
  key: "adzuna",
  name: "Adzuna Jobs API",
  kind: "api",
  homepage: "https://www.adzuna.com/",
  docsUrl: "https://developer.adzuna.com/docs/search",
  authRequirement: "api_key",
  requiredEnv: ["ADZUNA_APP_ID", "ADZUNA_APP_KEY"],
  permittedUseNote: "Official search API across major employers (free developer app id/key from developer.adzuna.com). Country defaults to 'in'.",
  maxPages: 2,
  configured: () => Boolean(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY),
  async fetchPage({ page }) {
    const country = process.env.ADZUNA_COUNTRY || "in";
    const params = new URLSearchParams({
      app_id: process.env.ADZUNA_APP_ID ?? "",
      app_key: process.env.ADZUNA_APP_KEY ?? "",
      results_per_page: "50",
      what: process.env.ADZUNA_QUERY?.trim() || "software engineer intern",
      "content-type": "application/json",
    });
    const url = `https://api.adzuna.com/v1/api/jobs/${country}/search/${page}?${params.toString()}`;
    const json = (await getJson(url)) as { results?: unknown[] };
    const rows = asArray(json.results);
    const items = rows.map((r) => {
      const o = r as Record<string, unknown>;
      const company = (o.company ?? {}) as Record<string, unknown>;
      const loc = (o.location ?? {}) as Record<string, unknown>;
      return {
        sourceId: str(o.id),
        url: str(o.redirect_url),
        title: str(o.title),
        company: str(company.display_name),
        description: stripHtml(str(o.description)),
        location: str(loc.display_name) || null,
        remote: /remote/i.test(str(o.title) + str(loc.display_name)),
        employmentType: str(o.contract_time) || null,
        tags: asArray(o.category).map(str),
        salaryMin: num(o.salary_min),
        salaryMax: num(o.salary_max),
        postedAt: toDate(o.created),
      } satisfies RawOpportunity;
    });
    return { items, hasMore: rows.length >= 50, fetched: rows.length };
  },
};

/* ------------------------------ USAJOBS ------------------------------ */

const usajobs: Connector = {
  key: "usajobs",
  name: "USAJOBS Search API",
  kind: "api",
  homepage: "https://www.usajobs.gov/",
  docsUrl: "https://developer.usajobs.gov/API-Reference/GET-api-Search",
  authRequirement: "api_key",
  requiredEnv: ["USAJOBS_API_KEY", "USAJOBS_EMAIL"],
  permittedUseNote: "Official US federal government API. Requires an API key and the registered e-mail as User-Agent. Only relevant for US-eligible roles.",
  maxPages: 1,
  configured: () => Boolean(process.env.USAJOBS_API_KEY && process.env.USAJOBS_EMAIL),
  async fetchPage({ page }) {
    const url = `https://data.usajobs.gov/api/search?Keyword=internship&ResultsPerPage=50&Page=${page}`;
    const json = (await getJson(url, {
      "authorization-key": process.env.USAJOBS_API_KEY ?? "",
      "user-agent": process.env.USAJOBS_EMAIL ?? UA,
    })) as { SearchResult?: { SearchResultItems?: unknown[] } };
    const rows = asArray(json.SearchResult?.SearchResultItems);
    const items = rows.map((r) => {
      const o = r as Record<string, unknown>;
      const d = (o.MatchedObjectDescriptor ?? {}) as Record<string, unknown>;
      const locs = asArray(d.PositionLocation).map((l) => str((l as Record<string, unknown>).LocationName)).filter(Boolean);
      return {
        sourceId: str(o.MatchedObjectId),
        url: str(d.PositionURI),
        title: str(d.PositionTitle),
        company: str(d.OrganizationName) || "U.S. Federal Government",
        description: stripHtml(str(d.QualificationSummary)),
        location: locs.join("; ") || null,
        remote: false,
        employmentType: "federal",
        tags: ["Government"],
        postedAt: toDate(d.PublicationStartDate),
        deadline: toDate(d.ApplicationCloseDate),
      } satisfies RawOpportunity;
    });
    return { items, hasMore: false, fetched: rows.length };
  },
};

/* ------------------------------ Google Careers (Public XML Feed) ------------------------------ */

const GOOGLE_CAREERS_FEED_URL = "https://www.google.com/about/careers/applications/jobs/feed.xml";

/** Parses Google & DeepMind's official public XML careers feed, prioritizing tech, intern, and India roles. */
export function parseGoogleCareersFeed(xml: string, limit = 60): { items: RawOpportunity[]; fetched: number } {
  type Candidate = {
    sourceId: string;
    url: string;
    title: string;
    company: string;
    location: string | null;
    remote: boolean;
    employmentType: string | null;
    postedAt: Date | null;
    block: string;
    categories: string[];
    india: boolean;
  };
  const candidates: Candidate[] = [];
  let fetched = 0;
  let cursor = 0;

  while (cursor < xml.length) {
    const start = xml.indexOf("<job", cursor);
    if (start === -1) break;
    const afterTag = xml[start + 4];
    if (afterTag !== ">" && !/\s/.test(afterTag ?? "")) {
      cursor = start + 4;
      continue;
    }
    const openEnd = xml.indexOf(">", start + 4);
    const end = xml.indexOf("</job>", openEnd + 1);
    if (openEnd === -1 || end === -1) break;
    cursor = end + 6;
    fetched += 1;

    const block = xml.slice(openEnd + 1, end);
    const url = decodeXmlText(xmlTagRaw(block, "url"));
    const title = decodeXmlText(xmlTagRaw(block, "title"));
    if (!url || !title) continue;

    const categories = xmlTagsRaw(block, "category").map(decodeXmlText).filter(Boolean);
    const catText = categories.join(" ");
    if (!PRIORITY_ROLE_RE.test(title) && !/\b(software|engineering|developer|ai|ml|data|intern|research)\b/i.test(catText)) {
      continue;
    }

    const jobId = decodeXmlText(xmlTagRaw(block, "jobid")) || url;
    const employer = decodeXmlText(xmlTagRaw(block, "employer")) || "Google";
    const company = /deepmind/i.test(employer) ? "Google DeepMind" : employer;

    const locationsBlock = xmlTagRaw(block, "locations");
    const locStrings: string[] = [];
    let india = false;
    for (const locBlock of xmlTagsRaw(locationsBlock, "location")) {
      const city = decodeXmlText(xmlTagRaw(locBlock, "city"));
      const state = decodeXmlText(xmlTagRaw(locBlock, "state"));
      const country = decodeXmlText(xmlTagRaw(locBlock, "country"));
      if (/\bindia\b/i.test(country) || /\b(bengaluru|bangalore|hyderabad|pune|mumbai|gurgaon|gurugram|noida|chennai)\b/i.test(city)) {
        india = true;
      }
      const joined = [city, state, country].filter(Boolean).join(", ");
      if (joined && !locStrings.includes(joined)) locStrings.push(joined);
      if (locStrings.length >= 3) break;
    }

    const remoteTag = decodeXmlText(xmlTagRaw(block, "isRemote")).toLowerCase();
    const remoteKind = decodeXmlText(xmlTagRaw(block, "remote")).toLowerCase();
    const remote = remoteTag === "yes" || remoteKind === "remote";
    const jobType = decodeXmlText(xmlTagRaw(block, "jobtype"));
    const postedAt = toDate(decodeXmlText(xmlTagRaw(block, "published")));

    candidates.push({
      sourceId: jobId,
      url,
      title,
      company,
      location: locStrings.join(" / ") || null,
      remote,
      employmentType: jobType ? jobType.toLowerCase().replace(/_/g, " ") : null,
      postedAt,
      block,
      categories,
      india,
    });
  }

  candidates.sort((a, b) => {
    const aScore = (/\bintern/i.test(a.title) ? 4 : 0) + (a.india ? 2 : 0) + (PRIORITY_ROLE_RE.test(a.title) ? 1 : 0);
    const bScore = (/\bintern/i.test(b.title) ? 4 : 0) + (b.india ? 2 : 0) + (PRIORITY_ROLE_RE.test(b.title) ? 1 : 0);
    return bScore - aScore || (b.postedAt?.getTime() ?? 0) - (a.postedAt?.getTime() ?? 0);
  });

  const items = candidates.slice(0, limit).map((c) => ({
    sourceId: c.sourceId,
    url: c.url,
    title: c.title,
    company: c.company,
    description: stripHtml(decodeXmlText(xmlTagRaw(c.block, "description"))),
    location: c.location,
    remote: c.remote,
    employmentType: c.employmentType,
    tags: c.categories,
    postedAt: c.postedAt,
  }));

  return { items, fetched };
}

const googleCareers: Connector = {
  key: "google_careers",
  name: "Google & DeepMind Official Careers Feed",
  kind: "feed",
  homepage: "https://careers.google.com/",
  docsUrl: GOOGLE_CAREERS_FEED_URL,
  authRequirement: "none",
  requiredEnv: [],
  permittedUseNote: "Official public XML job feed published by Google Careers covering Google and Google DeepMind roles globally and in India. No API key required.",
  maxPages: 1,
  configured: () => true,
  async fetchPage() {
    const xml = await getText(GOOGLE_CAREERS_FEED_URL, { accept: "application/xml, text/xml" }, 45_000);
    const { items, fetched } = parseGoogleCareersFeed(xml, 60);
    return { items, hasMore: false, fetched };
  },
};

/* ------------------------------ Dev Global Jobs (Keyless Enterprise API) ------------------------------ */

const DEFAULT_DEVGLOBAL_COMPANIES = ["Accenture", "Adobe", "Salesforce", "Atlassian"];

const devglobaljobs: Connector = {
  key: "devglobaljobs",
  name: "Dev Global Jobs (Adobe, Accenture, Salesforce, Atlassian, India Tech)",
  kind: "api",
  homepage: "https://devglobaljobs.com",
  docsUrl: "https://devglobaljobs.com/api/v1/jobs?limit=1",
  authRequirement: "none",
  requiredEnv: [],
  permittedUseNote: "Public free display API (120 req/min limit). Attribution link 'Powered by Dev Global Jobs' to https://devglobaljobs.com and original job URLs are displayed cleanly.",
  maxPages: 1,
  configured: () => true,
  async fetchPage() {
    const companies = parseBoardList(process.env.DEVGLOBALJOBS_COMPANIES, DEFAULT_DEVGLOBAL_COMPANIES);
    const urls = [
      "https://devglobaljobs.com/api/v1/jobs?country=IN&skillCategory=technology&limit=40",
      "https://devglobaljobs.com/api/v1/jobs?search=software%20engineer%20intern&limit=35",
      ...companies.map((c) => `https://devglobaljobs.com/api/v1/jobs?company=${encodeURIComponent(c)}&limit=35`),
    ];

    const dedup = new Map<string, Record<string, unknown>>();
    let fetched = 0;
    let succeeded = 0;
    let lastErr: unknown = null;

    for (const url of urls) {
      try {
        const json = (await getJson(url)) as { jobs?: unknown[] };
        const rows = asArray(json.jobs) as Record<string, unknown>[];
        fetched += rows.length;
        succeeded += 1;
        for (const o of rows) {
          const key = str(o.id) || str(o.url);
          if (key && !dedup.has(key)) dedup.set(key, o);
        }
      } catch (e) {
        lastErr = e;
      }
    }

    if (succeeded === 0 && lastErr) throw lastErr;

    const prioritized = pickPrioritizedRows(
      [...dedup.values()],
      (o) => `${str(o.title)} ${str(o.organization)}`,
      (o) => toDate(o.postedAt),
      90,
    );

    const items = prioritized.map((o) => {
      const location = [str(o.location), str(o.country)].filter(Boolean).join(", ") || null;
      const jobType = str(o.jobType) || null;
      return {
        sourceId: str(o.id) || str(o.url),
        url: str(o.url),
        title: str(o.title),
        company: str(o.organization) || "Unknown employer",
        description: stripHtml(str(o.descriptionExcerpt)),
        location,
        remote: /\bremote\b/i.test(`${location ?? ""} ${jobType ?? ""}`),
        employmentType: jobType,
        salaryText: str(o.salary) || null,
        tags: [str(o.skillCategory), str(o.category)].filter(Boolean),
        postedAt: toDate(o.postedAt),
        deadline: toDate(o.closingDate),
      } satisfies RawOpportunity;
    });

    return { items, hasMore: false, fetched };
  },
};

/* ------------------------------ Himalayas Remote Jobs API ------------------------------ */

const himalayas: Connector = {
  key: "himalayas",
  name: "Himalayas Remote Tech API",
  kind: "api",
  homepage: "https://himalayas.app/",
  docsUrl: "https://himalayas.app/jobs/api?limit=50",
  authRequirement: "none",
  requiredEnv: [],
  permittedUseNote: "Public documented JSON endpoint published by Himalayas for remote tech job aggregation. No authentication required.",
  maxPages: 1,
  configured: () => true,
  async fetchPage() {
    const json = (await getJson("https://himalayas.app/jobs/api?limit=50")) as { jobs?: unknown[] };
    const rows = asArray(json.jobs) as Record<string, unknown>[];
    const items = pickPrioritizedRows(rows, (o) => str(o.title), (o) => toDate(o.pubDate), 50).map((o) => {
      const restrictions = asArray(o.locationRestrictions).map(str).filter(Boolean);
      const categories = asArray(o.categories).map(str).filter(Boolean);
      const seniority = asArray(o.seniority).map(str).filter(Boolean);
      return {
        sourceId: str(o.guid) || str(o.applicationLink),
        url: str(o.applicationLink) || str(o.guid),
        title: str(o.title),
        company: str(o.companyName) || str(o.companySlug) || "Himalayas Employer",
        companyLogoUrl: str(o.companyLogo) || null,
        description: stripHtml(str(o.description) || str(o.excerpt)),
        location: restrictions.join(", ") || "Remote (Global)",
        remote: true,
        employmentType: str(o.employmentType) || null,
        salaryMin: num(o.minSalary),
        salaryMax: num(o.maxSalary),
        currency: str(o.currency) || null,
        tags: [...categories, ...seniority],
        postedAt: toDate(o.pubDate),
        deadline: toDate(o.expiryDate),
      } satisfies RawOpportunity;
    });
    return { items, hasMore: false, fetched: rows.length };
  },
};

/* ------------------------------ Amazon Jobs (Public Search JSON) ------------------------------ */

export function parseAmazonJobsResponse(payload: unknown): RawOpportunity[] {
  const rows = asArray((payload as { jobs?: unknown[] } | null)?.jobs) as Record<string, unknown>[];
  return rows
    .filter((o) => str(o.job_path) && str(o.title))
    .map((o) => {
      const path = str(o.job_path);
      const url = path.startsWith("http") ? path : `https://www.amazon.jobs${path.startsWith("/") ? "" : "/"}${path}`;
      const rawCompany = str(o.company_name);
      const company = !rawCompany || /^(amazon|aws|adci|asspl)/i.test(rawCompany) ? "Amazon" : `Amazon · ${rawCompany}`;
      const desc = [o.description, o.basic_qualifications, o.preferred_qualifications].filter(Boolean).map(str).join("\n\n");
      const loc = str(o.normalized_location) || str(o.location) || null;
      const tags = [str(o.job_category), str(o.job_family), o.is_intern ? "Internship" : "", o.university_job ? "University" : ""].filter(Boolean);
      return {
        sourceId: str(o.id_icims) || str(o.id) || path,
        url,
        title: str(o.title),
        company,
        description: stripHtml(desc),
        location: loc,
        remote: /\bremote|virtual\b/i.test(`${loc ?? ""} ${str(o.title)}`),
        employmentType: o.is_intern ? "internship" : str(o.job_schedule_type) || null,
        tags,
        postedAt: toDate(o.posted_date),
      } satisfies RawOpportunity;
    });
}

const amazonJobs: Connector = {
  key: "amazon_jobs",
  name: "Amazon & AWS Official Jobs Feed",
  kind: "api",
  homepage: "https://www.amazon.jobs/",
  docsUrl: "https://www.amazon.jobs/robots.txt",
  authRequirement: "none",
  requiredEnv: [],
  permittedUseNote: "Amazon's public job search JSON feed (no API key required; robots.txt permits public career paths outside /*/internal).",
  maxPages: 1,
  configured: () => true,
  async fetchPage() {
    const urls = [
      "https://www.amazon.jobs/en/search.json?result_limit=40&category[]=software-development&sort=recent",
      "https://www.amazon.jobs/en/search.json?result_limit=25&base_query=software+intern&sort=recent",
    ];
    const results = await Promise.allSettled(urls.map((u) => getJson(u)));
    const dedup = new Map<string, RawOpportunity>();
    let fetched = 0;
    let succeeded = 0;
    let lastErr: unknown = null;

    for (const res of results) {
      if (res.status === "fulfilled") {
        succeeded += 1;
        const parsed = parseAmazonJobsResponse(res.value);
        fetched += parsed.length;
        for (const item of parsed) {
          if (!dedup.has(item.sourceId)) dedup.set(item.sourceId, item);
        }
      } else {
        lastErr = res.reason;
      }
    }

    if (succeeded === 0 && lastErr) throw lastErr;
    const items = pickPrioritizedRows([...dedup.values()], (r) => r.title, (r) => r.postedAt ?? null, 55);
    return { items, hasMore: false, fetched };
  },
};

/* ------------------------------ Oracle Cloud HCM (Candidate Experience REST API) ------------------------------ */

const ORACLE_HCM_HOST = "https://eeho.fa.us2.oraclecloud.com";

export function parseOracleRequisitionsResponse(payload: unknown): Record<string, unknown>[] {
  const container = asArray((payload as { items?: unknown[] } | null)?.items)[0] as { requisitionList?: unknown[] } | undefined;
  return asArray(container?.requisitionList) as Record<string, unknown>[];
}

export function mapOracleRequisitionToOpportunity(
  summary: Record<string, unknown>,
  detail?: Record<string, unknown>,
): RawOpportunity {
  const id = str(detail?.Id ?? summary.Id);
  const workplace = str(detail?.WorkplaceType ?? summary.WorkplaceType);
  const location = str(detail?.PrimaryLocation ?? summary.PrimaryLocation) || str(summary.PrimaryLocationCountry) || null;
  const title = str(detail?.Title ?? summary.Title);
  const descHtml = [
    detail?.ExternalDescriptionStr,
    detail?.ExternalQualificationsStr,
    detail?.ExternalResponsibilitiesStr,
    summary.ShortDescriptionStr,
  ]
    .filter(Boolean)
    .map(str)
    .join("\n\n");

  return {
    sourceId: id,
    url: `${ORACLE_HCM_HOST}/hcmUI/CandidateExperience/en/sites/CX_45001/job/${encodeURIComponent(id)}`,
    title,
    company: "Oracle",
    description: stripHtml(descHtml),
    location,
    remote: /\bremote\b/i.test(`${workplace} ${title}`),
    employmentType: str(detail?.JobType) || str(detail?.RequisitionType) || null,
    tags: [str(detail?.Category), str(detail?.JobFunction), workplace].filter(Boolean),
    postedAt: toDate(detail?.ExternalPostedStartDate ?? summary.PostedDate),
    deadline: toDate(detail?.ExternalPostedEndDate ?? summary.PostingEndDate),
  };
}

const oracleCareers: Connector = {
  key: "oracle_careers",
  name: "Oracle Careers (Cloud HCM API)",
  kind: "api",
  homepage: `${ORACLE_HCM_HOST}/hcmUI/CandidateExperience/en/sites/CX_45001`,
  docsUrl: "https://docs.oracle.com/en/cloud/saas/human-resources/",
  authRequirement: "none",
  requiredEnv: [],
  permittedUseNote: "Oracle Cloud HCM documented public Candidate Experience REST API (recruitingCEJobRequisitions). No API key required.",
  maxPages: 1,
  configured: () => true,
  async fetchPage() {
    const urls = [
      `${ORACLE_HCM_HOST}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=findReqs;siteNumber=CX_45001,keyword=%22software%22,sortBy=POSTING_DATES_DESC,limit=30,offset=0`,
      `${ORACLE_HCM_HOST}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=findReqs;siteNumber=CX_45001,keyword=%22intern%22,sortBy=POSTING_DATES_DESC,limit=20,offset=0`,
    ];
    const results = await Promise.allSettled(urls.map((u) => getJson(u)));
    const dedup = new Map<string, Record<string, unknown>>();
    let fetched = 0;
    let succeeded = 0;
    let lastErr: unknown = null;

    for (const res of results) {
      if (res.status === "fulfilled") {
        succeeded += 1;
        const rows = parseOracleRequisitionsResponse(res.value);
        fetched += rows.length;
        for (const r of rows) {
          const id = str(r.Id);
          if (id && !dedup.has(id)) dedup.set(id, r);
        }
      } else {
        lastErr = res.reason;
      }
    }

    if (succeeded === 0 && lastErr) throw lastErr;

    const selected = pickPrioritizedRows([...dedup.values()], (r) => str(r.Title), (r) => toDate(r.PostedDate), 20);
    const details = await Promise.allSettled(
      selected.map((summary) =>
        getJson(
          `${ORACLE_HCM_HOST}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%22${encodeURIComponent(str(summary.Id))}%22,siteNumber=CX_45001`,
        ).then((payload) => {
          const detail = asArray((payload as { items?: unknown[] } | null)?.items)[0] as Record<string, unknown> | undefined;
          return { summary, detail };
        }),
      ),
    );

    const items = selected.map((summary, idx) => {
      const settled = details[idx];
      const detail = settled?.status === "fulfilled" ? settled.value.detail : undefined;
      return mapOracleRequisitionToOpportunity(summary, detail);
    });

    return { items, hasMore: false, fetched };
  },
};

/* ------------------------------ Generic RSS ------------------------------ */

const rss: Connector = {
  key: "rss",
  name: "Configured RSS Career Feeds",
  kind: "feed",
  homepage: "https://www.rssboard.org/rss-specification",
  docsUrl: "https://www.rssboard.org/rss-specification",
  authRequirement: "none",
  requiredEnv: ["RSS_FEEDS"],
  permittedUseNote: "Only feeds the operator explicitly lists in RSS_FEEDS (comma-separated). Public RSS is designed for syndication; each item keeps its original link.",
  maxPages: 1,
  configured: () => Boolean(process.env.RSS_FEEDS?.trim()),
  async fetchPage() {
    const feeds = (process.env.RSS_FEEDS ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    const items: RawOpportunity[] = [];
    let fetched = 0;
    for (const feed of feeds) {
      const res = await safeExternalFetch(feed, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(20_000), cache: "no-store" });
      if (!res.ok) throw new HttpFetchError(res.status, `HTTP ${res.status} from RSS feed`);
      const xml = await res.text();
      const blocks = xml.split(/<item[\s>]/i).slice(1);
      fetched += blocks.length;
      for (const block of blocks.slice(0, 60)) {
        const pick = (tag: string) => stripHtml(decodeXmlText(xmlTagRaw(block, tag)));
        const link = pick("link") || pick("guid");
        if (!link) continue;
        let host = "feed";
        try {
          host = new URL(feed).host;
        } catch {
          /* ignore */
        }
        items.push({
          sourceId: `${host}:${link.slice(0, 180)}`,
          url: link,
          title: pick("title") || "Untitled listing",
          company: pick("company") || host,
          description: pick("description"),
          location: null,
          postedAt: toDate(pick("pubDate")),
        });
      }
    }
    return { items, hasMore: false, fetched };
  },
};

export const CONNECTORS: Connector[] = [
  googleCareers,
  amazonJobs,
  oracleCareers,
  devglobaljobs,
  himalayas,
  arbeitnow,
  remotive,
  remoteok,
  greenhouse,
  lever,
  ashby,
  smartrecruiters,
  jsearch,
  serpapiJobs,
  adzuna,
  usajobs,
  themuse,
  rss,
];

export const CONNECTOR_BY_KEY = new Map(CONNECTORS.map((c) => [c.key, c]));
