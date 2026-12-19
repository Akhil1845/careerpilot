import { eq } from "drizzle-orm";
import { db } from "@/db";
import { studentProfiles } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { checkRateLimit, fail, ok, serverError, tooMany } from "@/lib/http";
import { githubAnalytics, githubUsernameFrom, leetcodeAnalytics, leetcodeUsernameFrom, upcomingContests } from "@/lib/integrations";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const route = ((await ctx.params).path ?? []).join("/");
  const url = new URL(req.url);
  const refresh = url.searchParams.get("refresh") === "1";

  const overall = await checkRateLimit(`analytics:${user.id}`, 60, 10 * 60_000);
  if (!overall.allowed) return tooMany(overall.retryAfter);
  if (refresh) {
    const refreshLimit = await checkRateLimit(`analytics-refresh:${user.id}`, 12, 10 * 60_000);
    if (!refreshLimit.allowed) return tooMany(refreshLimit.retryAfter);
  }

  try {
    if (route === "contests") {
      const result = await upcomingContests(refresh);
      if (!result.ok) return fail(result.error, 502, { fetchedAt: result.fetchedAt });
      return ok({ ...result.data, fetchedAt: result.fetchedAt, cached: result.cached });
    }

    const profile = (await db.select().from(studentProfiles).where(eq(studentProfiles.userId, user.id)).limit(1))[0];

    if (route === "github") {
      const username = githubUsernameFrom(url.searchParams.get("username") ?? profile?.githubUrl ?? null);
      if (!username) return fail("Add your GitHub URL in My Profile to load analytics.", 400);
      const result = await githubAnalytics(username, refresh);
      if (!result.ok) return fail(result.error, 502, { username, fetchedAt: result.fetchedAt });
      return ok({ ...result.data, fetchedAt: result.fetchedAt, cached: result.cached });
    }

    if (route === "leetcode") {
      const username = leetcodeUsernameFrom(url.searchParams.get("username") ?? profile?.leetcodeUrl ?? null);
      if (!username) return fail("Add your LeetCode URL in My Profile to load analytics.", 400);
      const result = await leetcodeAnalytics(username, refresh);
      if (!result.ok) return fail(result.error, 502, { username, fetchedAt: result.fetchedAt });
      return ok({ ...result.data, fetchedAt: result.fetchedAt, cached: result.cached });
    }

    return fail("Unknown analytics endpoint.", 404);
  } catch (e) {
    return serverError(`analytics ${route}`, e);
  }
}
