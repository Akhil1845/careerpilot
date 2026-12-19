import "server-only";

/**
 * Source connectors for autonomous opportunity discovery.
 *
 * Rules followed here:
 *  - Only documented, public, machine-readable endpoints.
 *  - No scraping of private/restricted content, no CAPTCHA or anti-bot bypass.
 *    (The Muse currently answers HTTP 403 with a Cloudflare challenge — we record
 *    that as "blocked" and do not attempt to circumvent it.)
 *  - Connectors that need credentials are declared "unconfigured" until the
 *    operator provides the documented env vars.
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
      // do not retry client errors other than 429
      if (status >= 400 && status < 500 && status !== 429) break;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Request failed");
}

async function getText(url: string, headers: Record<string, string> = {}): Promise<string> {
  const res = await fetch(url, { headers: { "user-agent": UA, ...headers }, signal: AbortSignal.timeout(20_000), cache: "no-store" });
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
  permittedUseNote: "Official search API. Requires a free developer app id/key from developer.adzuna.com. Country defaults to 'in' and can be changed with ADZUNA_COUNTRY.",
  maxPages: 2,
  configured: () => Boolean(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY),
  async fetchPage({ page }) {
    const country = process.env.ADZUNA_COUNTRY || "in";
    const params = new URLSearchParams({
      app_id: process.env.ADZUNA_APP_ID ?? "",
      app_key: process.env.ADZUNA_APP_KEY ?? "",
      results_per_page: "50",
      what: "internship software",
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

/* ------------------------------ Greenhouse / Lever boards ------------------------------ */

const greenhouse: Connector = {
  key: "greenhouse",
  name: "Greenhouse Public Job Boards",
  kind: "board",
  homepage: "https://www.greenhouse.io/",
  docsUrl: "https://developers.greenhouse.io/job-board.html",
  authRequirement: "none",
  requiredEnv: ["GREENHOUSE_BOARD_TOKENS"],
  permittedUseNote: "Only the public board endpoints of companies the operator explicitly configures (comma-separated board tokens). Nothing is crawled outside those boards.",
  maxPages: 1,
  configured: () => Boolean(process.env.GREENHOUSE_BOARD_TOKENS?.trim()),
  async fetchPage() {
    const tokens = (process.env.GREENHOUSE_BOARD_TOKENS ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    const items: RawOpportunity[] = [];
    let fetched = 0;
    for (const token of tokens) {
      const json = (await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs?content=true`)) as { jobs?: unknown[] };
      const rows = asArray(json.jobs);
      fetched += rows.length;
      for (const r of rows) {
        const o = r as Record<string, unknown>;
        const loc = (o.location ?? {}) as Record<string, unknown>;
        items.push({
          sourceId: `${token}:${str(o.id)}`,
          url: str(o.absolute_url),
          title: str(o.title),
          company: token.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
          description: stripHtml(str(o.content)),
          location: str(loc.name) || null,
          remote: /remote/i.test(str(loc.name)),
          postedAt: toDate(o.updated_at),
        });
      }
    }
    return { items, hasMore: false, fetched };
  },
};

const lever: Connector = {
  key: "lever",
  name: "Lever Public Job Postings",
  kind: "board",
  homepage: "https://www.lever.co/",
  docsUrl: "https://github.com/lever/postings-api",
  authRequirement: "none",
  requiredEnv: ["LEVER_BOARD_TOKENS"],
  permittedUseNote: "Only public postings endpoints for the company tokens the operator configures. Nothing is crawled outside those boards.",
  maxPages: 1,
  configured: () => Boolean(process.env.LEVER_BOARD_TOKENS?.trim()),
  async fetchPage() {
    const tokens = (process.env.LEVER_BOARD_TOKENS ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    const items: RawOpportunity[] = [];
    let fetched = 0;
    for (const token of tokens) {
      const json = await getJson(`https://api.lever.co/v0/postings/${encodeURIComponent(token)}?mode=json`);
      const rows = asArray(json);
      fetched += rows.length;
      for (const r of rows) {
        const o = r as Record<string, unknown>;
        const cats = (o.categories ?? {}) as Record<string, unknown>;
        items.push({
          sourceId: `${token}:${str(o.id)}`,
          url: str(o.hostedUrl),
          title: str(o.text),
          company: token.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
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
      const xml = await getText(feed);
      const blocks = xml.split(/<item[\s>]/i).slice(1);
      fetched += blocks.length;
      for (const block of blocks.slice(0, 60)) {
        const pick = (tag: string) => {
          const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
          return m ? stripHtml(m[1]!.replace(/<!\[CDATA\[|\]\]>/g, "")) : "";
        };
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

export const CONNECTORS: Connector[] = [arbeitnow, remotive, remoteok, themuse, adzuna, usajobs, greenhouse, lever, rss];

export const CONNECTOR_BY_KEY = new Map(CONNECTORS.map((c) => [c.key, c]));
