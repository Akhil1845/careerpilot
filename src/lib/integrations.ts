import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { analyticsCache } from "@/db/schema";

export type ProviderResult<T> = { ok: true; data: T; fetchedAt: string; cached: boolean } | { ok: false; error: string; fetchedAt: string; cached: boolean };

async function cachedFetch<T>(provider: string, key: string, maxAgeMs: number, loader: () => Promise<T>): Promise<ProviderResult<T>> {
  const existing = await db.select().from(analyticsCache).where(and(eq(analyticsCache.provider, provider), eq(analyticsCache.cacheKey, key))).limit(1);
  const row = existing[0];
  if (row && row.ok && Date.now() - row.fetchedAt.getTime() < maxAgeMs) {
    return { ok: true, data: row.payload as T, fetchedAt: row.fetchedAt.toISOString(), cached: true };
  }
  try {
    const data = await loader();
    await db
      .insert(analyticsCache)
      .values({ provider, cacheKey: key, payload: data as Record<string, unknown>, ok: true, fetchedAt: new Date() })
      .onConflictDoUpdate({ target: [analyticsCache.provider, analyticsCache.cacheKey], set: { payload: data as Record<string, unknown>, ok: true, error: null, fetchedAt: new Date() } });
    return { ok: true, data, fetchedAt: new Date().toISOString(), cached: false };
  } catch (e) {
    const message = e instanceof Error ? e.message.slice(0, 300) : "Unknown provider error";
    await db
      .insert(analyticsCache)
      .values({ provider, cacheKey: key, payload: {}, ok: false, error: message, fetchedAt: new Date() })
      .onConflictDoUpdate({ target: [analyticsCache.provider, analyticsCache.cacheKey], set: { ok: false, error: message, fetchedAt: new Date() } });
    return { ok: false, error: message, fetchedAt: new Date().toISOString(), cached: false };
  }
}

const ghHeaders = () => ({
  accept: "application/vnd.github+json",
  "user-agent": "CareerPilot/1.0",
  ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
});

export function githubUsernameFrom(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = url.trim().match(/github\.com\/([A-Za-z0-9-]+)/i);
  if (m) return m[1]!;
  if (/^[A-Za-z0-9-]{2,39}$/.test(url.trim())) return url.trim();
  return null;
}

export type GithubAnalytics = {
  username: string;
  profile: { name: string | null; bio: string | null; followers: number; publicRepos: number; avatarUrl: string | null; htmlUrl: string; createdAt: string | null };
  repos: { name: string; description: string | null; stars: number; forks: number; language: string | null; htmlUrl: string; pushedAt: string | null; fork: boolean }[];
  languages: { language: string; repos: number }[];
  totals: { stars: number; forks: number; repos: number; languages: number };
  events: { type: string; repo: string; createdAt: string }[];
};

export async function githubAnalytics(username: string, force = false): Promise<ProviderResult<GithubAnalytics>> {
  return cachedFetch("github", username.toLowerCase(), force ? 0 : 15 * 60 * 1000, async () => {
    const get = async (path: string) => {
      const res = await fetch(`https://api.github.com${path}`, { headers: ghHeaders(), signal: AbortSignal.timeout(15_000), cache: "no-store" });
      if (!res.ok) {
        const remaining = res.headers.get("x-ratelimit-remaining");
        throw new Error(res.status === 403 || res.status === 429 ? `GitHub API rate limit or access restriction (HTTP ${res.status}, remaining: ${remaining ?? "?"}). Add GITHUB_TOKEN to raise the limit.` : res.status === 404 ? `GitHub user "${username}" was not found.` : `GitHub API returned HTTP ${res.status}.`);
      }
      return res.json();
    };
    const profile = (await get(`/users/${encodeURIComponent(username)}`)) as Record<string, unknown>;
    const reposRaw = (await get(`/users/${encodeURIComponent(username)}/repos?per_page=100&sort=pushed`)) as Record<string, unknown>[];
    const eventsRaw = (await get(`/users/${encodeURIComponent(username)}/events/public?per_page=30`)) as Record<string, unknown>[];

    const repos = (Array.isArray(reposRaw) ? reposRaw : []).map((r) => ({
      name: String(r.name ?? ""),
      description: r.description ? String(r.description) : null,
      stars: Number(r.stargazers_count ?? 0),
      forks: Number(r.forks_count ?? 0),
      language: r.language ? String(r.language) : null,
      htmlUrl: String(r.html_url ?? ""),
      pushedAt: r.pushed_at ? String(r.pushed_at) : null,
      fork: Boolean(r.fork),
    }));
    const own = repos.filter((r) => !r.fork);
    const langCount = new Map<string, number>();
    for (const r of own) if (r.language) langCount.set(r.language, (langCount.get(r.language) ?? 0) + 1);
    const top = [...langCount.entries()].sort((a, b) => b[1] - a[1]);

    return {
      username,
      profile: {
        name: profile.name ? String(profile.name) : null,
        bio: profile.bio ? String(profile.bio) : null,
        followers: Number(profile.followers ?? 0),
        publicRepos: Number(profile.public_repos ?? 0),
        avatarUrl: profile.avatar_url ? String(profile.avatar_url) : null,
        htmlUrl: String(profile.html_url ?? ""),
        createdAt: profile.created_at ? String(profile.created_at) : null,
      },
      repos: own.slice(0, 30),
      languages: top.slice(0, 8).map(([language, count]) => ({ language, repos: count })),
      totals: {
        stars: own.reduce((a, r) => a + r.stars, 0),
        forks: own.reduce((a, r) => a + r.forks, 0),
        repos: own.length,
        languages: top.length,
      },
      events: (Array.isArray(eventsRaw) ? eventsRaw : []).slice(0, 12).map((e) => ({
        type: String(e.type ?? "UnknownEvent"),
        repo: String((e.repo as Record<string, unknown> | undefined)?.name ?? ""),
        createdAt: String(e.created_at ?? ""),
      })),
    } satisfies GithubAnalytics;
  });
}

/* ------------------------------- LeetCode ------------------------------- */

export type LeetcodeAnalytics = {
  username: string;
  available: boolean;
  profile: { ranking: number | null; reputation: number | null; avatar: string | null } | null;
  solved: { all: number; easy: number; medium: number; hard: number };
  contest: { attended: number | null; rating: number | null; globalRanking: number | null; topPercentage: number | null } | null;
  recentSubmissions: { title: string; status: string; language: string; timestamp: string }[];
  note: string;
};

export function leetcodeUsernameFrom(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = url.trim().match(/leetcode\.com\/(?:u\/)?([A-Za-z0-9_.-]+)/i);
  if (m) return m[1]!;
  if (/^[A-Za-z0-9_.-]{2,30}$/.test(url.trim())) return url.trim();
  return null;
}

const LC_QUERY = `
query userData($username: String!) {
  matchedUser(username: $username) {
    username
    profile { ranking reputation userAvatar }
    submitStats { acSubmissionNum { difficulty count } }
  }
  recentAcSubmissionList(username: $username, limit: 8) { title titleSlug timestamp lang }
}`;

export async function leetcodeAnalytics(username: string, force = false): Promise<ProviderResult<LeetcodeAnalytics>> {
  return cachedFetch("leetcode", username.toLowerCase(), force ? 0 : 30 * 60 * 1000, async () => {
    const res = await fetch("https://leetcode.com/graphql", {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (compatible; CareerPilot/1.0)", referer: "https://leetcode.com" },
      body: JSON.stringify({ query: LC_QUERY, variables: { username } }),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`LeetCode's public GraphQL endpoint returned HTTP ${res.status}. Public profile data is only available when the endpoint responds normally.`);
    const json = (await res.json()) as { data?: Record<string, unknown>; errors?: { message?: string }[] };
    if (json.errors?.length) throw new Error(json.errors[0]?.message ?? "LeetCode API error");
    const mu = json.data?.matchedUser as Record<string, unknown> | null | undefined;
    if (!mu) throw new Error(`LeetCode user "${username}" was not found or its profile is private.`);
    const stats = ((mu.submitStats as Record<string, unknown>)?.acSubmissionNum ?? []) as { difficulty: string; count: number }[];
    const byDiff = Object.fromEntries(stats.map((s) => [s.difficulty, s.count]));
    const recent = ((json.data?.recentAcSubmissionList ?? []) as Record<string, unknown>[]).map((s) => ({
      title: String(s.title ?? ""),
      status: "Accepted",
      language: String(s.lang ?? ""),
      timestamp: new Date(Number(s.timestamp ?? 0) * 1000).toISOString(),
    }));

    let contest: LeetcodeAnalytics["contest"] = null;
    try {
      const cRes = await fetch("https://leetcode.com/graphql", {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (compatible; CareerPilot/1.0)", referer: "https://leetcode.com" },
        body: JSON.stringify({
          query: `query($username: String!) { userContestRanking(username: $username) { attendedContestsCount rating globalRanking topPercentage } }`,
          variables: { username },
        }),
        signal: AbortSignal.timeout(12_000),
        cache: "no-store",
      });
      if (cRes.ok) {
        const cJson = (await cRes.json()) as { data?: { userContestRanking?: Record<string, unknown> | null } };
        const r = cJson.data?.userContestRanking;
        if (r) {
          contest = {
            attended: r.attendedContestsCount != null ? Number(r.attendedContestsCount) : null,
            rating: r.rating != null ? Math.round(Number(r.rating)) : null,
            globalRanking: r.globalRanking != null ? Number(r.globalRanking) : null,
            topPercentage: r.topPercentage != null ? Number(r.topPercentage) : null,
          };
        }
      }
    } catch {
      contest = null;
    }

    return {
      username,
      available: true,
      profile: {
        ranking: mu.profile ? Number((mu.profile as Record<string, unknown>).ranking) || null : null,
        reputation: mu.profile ? Number((mu.profile as Record<string, unknown>).reputation) || null : null,
        avatar: mu.profile ? String((mu.profile as Record<string, unknown>).userAvatar ?? "") || null : null,
      },
      solved: { all: byDiff.All ?? 0, easy: byDiff.Easy ?? 0, medium: byDiff.Medium ?? 0, hard: byDiff.Hard ?? 0 },
      contest,
      recentSubmissions: recent,
      note: "Read from LeetCode's public GraphQL endpoint used by the leetcode.com profile page. No authentication or restriction bypass is performed; if LeetCode blocks automated access the error is shown instead of fabricated data.",
    } satisfies LeetcodeAnalytics;
  });
}

/* ------------------------------- Contests ------------------------------- */

export type Contest = {
  platform: "Codeforces" | "LeetCode";
  name: string;
  startTime: string;
  durationMinutes: number;
  url: string;
  phase?: string;
};

export type ContestResult = { contests: Contest[]; notes: string[]; sources: { provider: string; ok: boolean; detail: string }[] };

export async function upcomingContests(force = false): Promise<ProviderResult<ContestResult>> {
  return cachedFetch("contests", "upcoming", force ? 0 : 10 * 60 * 1000, async () => {
    const notes: string[] = [];
    const sources: ContestResult["sources"] = [];
    const contests: Contest[] = [];
    const now = Date.now();

    try {
      const res = await fetch("https://codeforces.com/api/contest.list", { headers: { "user-agent": "CareerPilot/1.0" }, signal: AbortSignal.timeout(15_000), cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { status: string; result?: Record<string, unknown>[]; comment?: string };
      if (json.status !== "OK") throw new Error(json.comment ?? "Codeforces API error");
      let count = 0;
      for (const c of json.result ?? []) {
        const start = Number(c.startTimeSeconds ?? 0) * 1000;
        if (c.phase !== "BEFORE" || start < now) continue;
        contests.push({
          platform: "Codeforces",
          name: String(c.name ?? "Contest"),
          startTime: new Date(start).toISOString(),
          durationMinutes: Math.round(Number(c.durationSeconds ?? 0) / 60),
          url: `https://codeforces.com/contests`,
          phase: String(c.phase),
        });
        count += 1;
        if (count >= 8) break;
      }
      sources.push({ provider: "Codeforces", ok: true, detail: `${count} upcoming contest(s) listed.` });
    } catch (e) {
      sources.push({ provider: "Codeforces", ok: false, detail: e instanceof Error ? e.message : "unavailable" });
    }

    try {
      const res = await fetch("https://leetcode.com/graphql", {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (compatible; CareerPilot/1.0)", referer: "https://leetcode.com" },
        body: JSON.stringify({ query: "{ allContests { title titleSlug startTime duration } }" }),
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { data?: { allContests?: Record<string, unknown>[] } };
      let count = 0;
      for (const c of json.data?.allContests ?? []) {
        const start = Number(c.startTime ?? 0) * 1000;
        if (start < now) continue;
        contests.push({
          platform: "LeetCode",
          name: String(c.title ?? "Contest"),
          startTime: new Date(start).toISOString(),
          durationMinutes: Math.round(Number(c.duration ?? 0) / 60),
          url: `https://leetcode.com/contest/${encodeURIComponent(String(c.titleSlug ?? ""))}`,
        });
        count += 1;
        if (count >= 8) break;
      }
      sources.push({ provider: "LeetCode", ok: true, detail: `${count} upcoming contest(s) listed.` });
    } catch (e) {
      sources.push({ provider: "LeetCode", ok: false, detail: e instanceof Error ? e.message : "unavailable" });
    }

    if (sources.every((s) => !s.ok)) throw new Error(`No contest provider could be reached: ${sources.map((s) => `${s.provider}: ${s.detail}`).join("; ")}`);
    contests.sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime());
    notes.push("Times are shown in your browser's timezone. Registration links open the official contest pages.");
    return { contests, notes, sources } satisfies ContestResult;
  });
}
