"use client";

import { useState } from "react";
import { CalendarClock, ExternalLink, RefreshCw, Trophy } from "lucide-react";
import { Badge, Button, Card, CardTitle, EmptyState, ErrorState, PageHeader, Skeleton, useToast } from "@/components/ui";
import { fmtDate, fmtRelative, useApi } from "@/lib/client";
import { safeHttpUrl } from "@/lib/url";

type Contest = { platform: string; name: string; startTime: string; durationMinutes: number; url: string; phase?: string };
type Response = { contests: Contest[]; notes: string[]; sources: { provider: string; ok: boolean; detail: string }[]; fetchedAt: string; cached: boolean; error?: string };

export default function ContestsPage() {
  const { push } = useToast();
  const [refreshKey, setRefreshKey] = useState(0);
  const { data, error, loading, refetch } = useApi<Response>(`/api/analytics/contests${refreshKey ? `?refresh=1&k=${refreshKey}` : ""}`);

  return (
    <div>
      <PageHeader
        title="Coding Contest Tracker"
        subtitle="Upcoming contests from the official Codeforces API and LeetCode's public contest list. Times are shown in your local timezone."
        actions={
          <Button
            variant="secondary"
            icon={<RefreshCw size={15} />}
            onClick={() => {
              setRefreshKey((k) => k + 1);
              refetch();
              push("Refreshing contest data from the providers.", "info");
            }}
          >
            Refresh
          </Button>
        }
      />

      {error ? <ErrorState message={error.error} onRetry={refetch} /> : null}
      {loading && !data ? <Card><Skeleton lines={6} /></Card> : null}

      {data ? (
        <div className="space-y-5">
          <Card>
            <CardTitle title="Provider status" subtitle={`Last fetched ${fmtRelative(data.fetchedAt)}${data.cached ? " (cached for 10 minutes)" : ""}`} />
            <ul className="grid gap-2 sm:grid-cols-2">
              {data.sources.map((s) => (
                <li key={s.provider} className="flex items-start justify-between gap-3 rounded-xl border border-line px-3.5 py-2.5">
                  <span className="min-w-0">
                    <span className="block text-[13px] font-medium text-ink">{s.provider}</span>
                    <span className="block text-[12px] leading-snug text-muted">{s.detail}</span>
                  </span>
                  <Badge tone={s.ok ? "success" : "danger"}>{s.ok ? "ok" : "unavailable"}</Badge>
                </li>
              ))}
            </ul>
          </Card>

          {data.contests.length === 0 ? (
            <EmptyState icon={<Trophy size={18} />} title="No upcoming contests returned" message="Both providers responded without future contests. Check the provider status above — this is not an error in CareerPilot." />
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {data.contests.map((c) => (
                <Card key={`${c.platform}-${c.name}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Badge tone={c.platform === "Codeforces" ? "brand" : "warning"}>{c.platform}</Badge>
                      <h2 className="mt-2 text-[15px] font-semibold tracking-tight text-ink">{c.name}</h2>
                    </div>
                    <Trophy size={18} className="shrink-0 text-slate-300" />
                  </div>
                  <p className="mt-2 inline-flex items-center gap-1.5 text-[13px] text-slate-600">
                    <CalendarClock size={14} /> {fmtDate(c.startTime, true)} · {c.durationMinutes} min
                  </p>
                  <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
                    <span className="text-[12px] text-muted">Starts in {Math.max(0, Math.ceil((new Date(c.startTime).getTime() - new Date(data.fetchedAt).getTime()) / 3600000))} hour(s)</span>
                    {safeHttpUrl(c.url) ? (
                      <a href={safeHttpUrl(c.url)!} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-brand hover:underline">
                        Registration / contest page <ExternalLink size={12} />
                      </a>
                    ) : null}
                  </div>
                </Card>
              ))}
            </div>
          )}

          <Card>
            <CardTitle title="Notes" />
            <ul className="list-disc space-y-1.5 pl-4">
              {data.notes.map((n) => (
                <li key={n} className="text-[12.5px] leading-relaxed text-slate-600">
                  {n}
                </li>
              ))}
              <li className="text-[12.5px] leading-relaxed text-slate-600">Registration always happens on the contest platform itself; CareerPilot only links to it.</li>
            </ul>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
