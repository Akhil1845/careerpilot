"use client";

import Link from "next/link";
import { useState } from "react";
import { Award, RefreshCw } from "lucide-react";
import { Badge, Button, Card, CardTitle, EmptyState, ErrorState, PageHeader, Skeleton, Stat } from "@/components/ui";
import { ChartBars } from "@/components/charts";
import { fmtRelative, useApi } from "@/lib/client";

type LeetcodeAnalytics = {
  username: string;
  available: boolean;
  profile: { ranking: number | null; reputation: number | null } | null;
  solved: { all: number; easy: number; medium: number; hard: number };
  contest: { attended: number | null; rating: number | null; globalRanking: number | null; topPercentage: number | null } | null;
  recentSubmissions: { title: string; status: string; language: string; timestamp: string }[];
  note: string;
  fetchedAt: string;
  cached: boolean;
};

export default function LeetcodePage() {
  const [refreshKey, setRefreshKey] = useState(0);
  const { data, error, loading, refetch } = useApi<LeetcodeAnalytics>(`/api/analytics/leetcode${refreshKey ? `?refresh=1&k=${refreshKey}` : ""}`);
  const missingUrl = error?.error?.includes("Add your LeetCode URL") || error?.error?.includes("not found");

  return (
    <div>
      <PageHeader
        title="LeetCode Analytics"
        subtitle="Public profile statistics read from LeetCode's own GraphQL endpoint. If LeetCode blocks automated access you will see the error instead of invented numbers."
        actions={
          <Button variant="secondary" icon={<RefreshCw size={15} />} onClick={() => { setRefreshKey((k) => k + 1); refetch(); }}>
            Refresh from LeetCode
          </Button>
        }
      />

      {error && missingUrl ? (
        <EmptyState
          icon={<Award size={18} />}
          title="LeetCode profile not connected"
          message={error.error}
          action={
            <Link href="/profile" className="rounded-xl bg-brand px-4 py-2 text-[13px] font-medium text-white hover:bg-brand-dark">
              Add your LeetCode URL
            </Link>
          }
        />
      ) : null}
      {error && !missingUrl ? <ErrorState message={error.error} onRetry={refetch} /> : null}
      {loading && !data ? <Card><Skeleton lines={6} /></Card> : null}

      {data ? (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Problems solved" value={data.solved.all} hint={`Easy ${data.solved.easy} · Medium ${data.solved.medium} · Hard ${data.solved.hard}`} icon={<Award size={16} />} />
            <Stat label="Global ranking" value={data.profile?.ranking ? `#${data.profile.ranking.toLocaleString()}` : "—"} hint={data.profile?.reputation ? `Reputation ${data.profile.reputation}` : "Public profile ranking"} icon={<Award size={16} />} tone="violet" />
            <Stat label="Contest rating" value={data.contest?.rating ?? "—"} hint={data.contest?.attended != null ? `${data.contest.attended} contest(s) attended` : "No contest data returned"} icon={<Award size={16} />} tone="success" />
            <Stat label="Top percentage" value={data.contest?.topPercentage != null ? `${data.contest.topPercentage.toFixed(1)}%` : "—"} hint={data.contest?.globalRanking ? `Global rank #${data.contest.globalRanking.toLocaleString()}` : "Contest standing"} icon={<Award size={16} />} tone="warning" />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <CardTitle title="Solved by difficulty" subtitle={`Profile: ${data.username}`} />
              <ChartBars data={[{ label: "Easy", count: data.solved.easy }, { label: "Medium", count: data.solved.medium }, { label: "Hard", count: data.solved.hard }]} xKey="label" yKey="count" height={220} />
            </Card>

            <Card>
              <CardTitle title="Recent accepted submissions" subtitle="Latest accepted submissions visible on the public profile." />
              {data.recentSubmissions.length === 0 ? (
                <p className="text-[13px] text-muted">No recent accepted submissions were returned (the profile may be private or inactive).</p>
              ) : (
                <ul className="space-y-2">
                  {data.recentSubmissions.map((s, i) => (
                    <li key={i} className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-[12.5px]">
                      <span className="truncate font-medium text-ink">{s.title}</span>
                      <span className="flex shrink-0 items-center gap-2">
                        {s.language ? <Badge tone="brand">{s.language}</Badge> : null}
                        <span className="text-[11.5px] text-slate-400">{fmtRelative(s.timestamp)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <Card>
            <CardTitle title="Data provenance" />
            <p className="text-[12.5px] leading-relaxed text-slate-600">{data.note}</p>
            <p className="mt-2 text-[11.5px] text-muted">Fetched {fmtRelative(data.fetchedAt)}{data.cached ? " from cache" : ""}. LeetCode does not publish an official public API; this uses the same unauthenticated endpoint the public profile page calls, and reports failures honestly.</p>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
