"use client";

import Link from "next/link";
import { useState } from "react";
import { Code2, ExternalLink, RefreshCw, Star } from "lucide-react";
import { Badge, Button, Card, CardTitle, EmptyState, ErrorState, PageHeader, Skeleton, Stat } from "@/components/ui";
import { ChartBars } from "@/components/charts";
import { fmtRelative, useApi } from "@/lib/client";
import { safeHttpUrl } from "@/lib/url";

type GithubAnalytics = {
  username: string;
  profile: { name: string | null; bio: string | null; followers: number; publicRepos: number; avatarUrl: string | null; htmlUrl: string; createdAt: string | null };
  repos: { name: string; description: string | null; stars: number; forks: number; language: string | null; htmlUrl: string; pushedAt: string | null }[];
  languages: { language: string; repos: number }[];
  totals: { stars: number; forks: number; repos: number; languages: number };
  events: { type: string; repo: string; createdAt: string }[];
  fetchedAt: string;
  cached: boolean;
  ok?: boolean;
  error?: string;
};

export default function GithubPage() {
  const [refreshKey, setRefreshKey] = useState(0);
  const { data, error, loading, refetch } = useApi<GithubAnalytics>(`/api/analytics/github${refreshKey ? `?refresh=1&k=${refreshKey}` : ""}`);

  const missingUrl = error?.error?.includes("Add your GitHub URL") || error?.error?.includes("not found");

  return (
    <div>
      <PageHeader
        title="GitHub Analytics"
        subtitle="Public repository data from the GitHub REST API, cached for 15 minutes. No scraping and no private data."
        actions={
          <Button variant="secondary" icon={<RefreshCw size={15} />} onClick={() => { setRefreshKey((k) => k + 1); refetch(); }}>
            Refresh from GitHub
          </Button>
        }
      />

      {error && missingUrl ? (
        <EmptyState
          icon={<Code2 size={18} />}
          title="GitHub profile not connected"
          message={error.error}
          action={
            <Link href="/profile" className="rounded-xl bg-brand px-4 py-2 text-[13px] font-medium text-white hover:bg-brand-dark">
              Add your GitHub URL
            </Link>
          }
        />
      ) : null}
      {error && !missingUrl ? <ErrorState message={error.error} onRetry={refetch} /> : null}
      {loading && !data ? <Card><Skeleton lines={6} /></Card> : null}

      {data ? (
        <div className="space-y-5">
          <Card>
            <div className="flex flex-wrap items-start gap-4">
              {data.profile.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={data.profile.avatarUrl} alt="" width={56} height={56} className="h-14 w-14 rounded-xl border border-line" />
              ) : (
                <span className="grid h-14 w-14 place-items-center rounded-xl bg-surface-2 text-slate-400">
                  <Code2 size={22} />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <h2 className="text-[15px] font-semibold text-ink">{data.profile.name ?? data.username}</h2>
                <p className="text-[12.5px] text-muted">@{data.username} · {data.profile.followers} followers · joined {data.profile.createdAt ? new Date(data.profile.createdAt).getFullYear() : "—"}</p>
                {data.profile.bio ? <p className="mt-1.5 text-[13px] leading-relaxed text-slate-600">{data.profile.bio}</p> : null}
              </div>
              <div className="text-right">
                {safeHttpUrl(data.profile.htmlUrl) ? (
                  <a href={safeHttpUrl(data.profile.htmlUrl)!} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-brand hover:underline">
                    Open GitHub profile <ExternalLink size={12} />
                  </a>
                ) : null}
                <p className="mt-1 text-[11.5px] text-muted">Fetched {fmtRelative(data.fetchedAt)}{data.cached ? " (cached)" : ""}</p>
              </div>
            </div>
          </Card>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Own repositories" value={data.totals.repos} hint={`${data.profile.publicRepos} public repos reported`} icon={<Code2 size={16} />} />
            <Stat label="Stars earned" value={data.totals.stars} hint={`${data.totals.forks} forks across your repos`} icon={<Star size={16} />} tone="warning" />
            <Stat label="Languages used" value={data.totals.languages} hint={data.languages.slice(0, 3).map((l) => l.language).join(", ") || "—"} icon={<Code2 size={16} />} tone="violet" />
            <Stat label="Recent public events" value={data.events.length} hint="Pushes, PRs and issues in the last 30 events" icon={<RefreshCw size={16} />} tone="success" />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <CardTitle title="Repository languages" subtitle="Counted from your non-fork repositories." />
              {data.languages.length > 0 ? <ChartBars data={data.languages.map((l) => ({ language: l.language, repos: l.repos }))} xKey="language" yKey="repos" /> : <p className="py-8 text-center text-[13px] text-muted">No language data returned.</p>}
            </Card>

            <Card>
              <CardTitle title="Top repositories" subtitle="Most recently pushed, forks excluded." />
              {data.repos.length === 0 ? (
                <p className="text-[13px] text-muted">No public repositories found for this account.</p>
              ) : (
                <ul className="space-y-2.5">
                  {data.repos.slice(0, 8).map((r) => (
                    <li key={r.name} className="rounded-xl border border-line px-3.5 py-2.5">
                      <div className="flex items-start justify-between gap-2">
                        {safeHttpUrl(r.htmlUrl) ? (
                          <a href={safeHttpUrl(r.htmlUrl)!} target="_blank" rel="noopener noreferrer nofollow" className="truncate text-[13px] font-medium text-ink hover:text-brand">
                            {r.name}
                          </a>
                        ) : (
                          <span className="truncate text-[13px] font-medium text-ink">{r.name}</span>
                        )}
                        <span className="flex shrink-0 items-center gap-2 text-[12px] text-muted">
                          {r.language ? <Badge tone="neutral">{r.language}</Badge> : null}
                          <span className="inline-flex items-center gap-1">
                            <Star size={12} /> {r.stars}
                          </span>
                        </span>
                      </div>
                      {r.description ? <p className="mt-1 line-clamp-2 text-[12px] leading-snug text-muted">{r.description}</p> : null}
                      <p className="mt-1 text-[11.5px] text-slate-400">Last push {fmtRelative(r.pushedAt)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <Card>
            <CardTitle title="Recent public activity" subtitle="From the public events feed. GitHub may limit events for very active accounts." />
            {data.events.length === 0 ? (
              <p className="text-[13px] text-muted">No recent public events were returned.</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {data.events.map((e, i) => (
                  <li key={i} className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-[12.5px]">
                    <span className="truncate">
                      <span className="font-medium text-ink">{e.type.replace("Event", "")}</span> <span className="text-muted">in {e.repo}</span>
                    </span>
                    <span className="shrink-0 text-[11.5px] text-slate-400">{fmtRelative(e.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      ) : null}
    </div>
  );
}
