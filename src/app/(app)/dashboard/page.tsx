"use client";

import Link from "next/link";
import { useState } from "react";
import { Activity, Bell, CalendarClock, CheckCircle2, Clock, FileText, Radar, Sparkles, Target, TrendingUp, Trophy } from "lucide-react";
import { Badge, Button, Card, CardTitle, ErrorState, PageHeader, ScoreRing, Skeleton, Stat, useToast } from "@/components/ui";
import { ChartArea, ChartBars, ChartPie, LegendList } from "@/components/charts";
import { api, daysUntil, fmtDate, fmtRelative, STATUS_LABELS, useApi } from "@/lib/client";
import { safeHttpUrl } from "@/lib/url";

type Dashboard = {
  profile: { completion: number; missingFields: string[]; skillsDetected: string[]; targetRole: string | null; profileLocked?: boolean; requiredCompletion?: number };
  opportunities: { total: number; active: number; newToday: number; internships: number };
  matches: { total: number; high: number; eligible: number; eligibleInternships: number };
  applications: { total: number; submitted: number; selected: number; rejected: number; saved: number; byStatus: { status: string; count: number }[] };
  bestMatches: { id: number; title: string; company: string; opportunityType: string; location: string | null; remoteType: string; score: number; eligibility: string; sourceName: string }[];
  deadlines: { id: number; applicationId: number; title: string; company: string; deadline: string | null; status: string }[];
  closingSoonCount: number;
  notifications: { id: number; title: string; body: string; link: string | null; createdAt: string; readAt: string | null }[];
  skillGap: { readiness: number; targetRole: { key: string; title: string } | null; gaps: { skill: string; importance: string }[] };
  charts: {
    applicationsByStatus: { status: string; count: number }[];
    matchesByDomain: { domain: string; count: number; avgScore: number }[];
    skillDistribution: { category: string; count: number }[];
    weeklyDiscovery: { day: string; count: number }[];
  };
  contests: { platform: string; name: string; startTime: string; url: string; durationMinutes: number }[];
  contestsError: string | null;
  lastSourceSuccessAt: string | null;
  ai: { mode: "llm" | "deterministic"; provider: string; model: string | null; detail: string };
};

export default function DashboardPage() {
  const { push } = useToast();
  const { data, error, loading, refetch } = useApi<Dashboard>("/api/dashboard");
  const [discovering, setDiscovering] = useState(false);

  async function discover() {
    setDiscovering(true);
    try {
      const res = await api.post<{ discovery: { totalAccepted: number; totalFetched: number }; verification: { verified: number; suspicious: number; expired: number }; matches: number }>("/api/opportunities/discover");
      push(`Discovery complete: ${res.discovery.totalAccepted} listings accepted (${res.discovery.totalFetched} fetched), ${res.verification.verified} verified, ${res.matches} matches for you.`, "success");
      refetch();
    } catch (e) {
      const err = e as Error & { retryAfter?: number };
      push(err.retryAfter ? `${err.message} Retry in ${err.retryAfter}s.` : (err.message ?? "Discovery failed."), "error");
    } finally {
      setDiscovering(false);
    }
  }

  if (loading && !data) {
    return (
      <div>
        <PageHeader title="Dashboard" subtitle="Loading your live career intelligence…" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i}>
              <Skeleton lines={2} />
            </Card>
          ))}
        </div>
      </div>
    );
  }
  if (error) return <ErrorState message={error.error} onRetry={refetch} />;
  if (!data) return null;

  const bestScore = data.bestMatches[0]?.score ?? 0;
  const requiredCompletion = data.profile.requiredCompletion ?? 50;
  const profileLocked = Boolean(data.profile.profileLocked ?? data.profile.completion < requiredCompletion);
  const appsChart = data.applications.byStatus.length > 0 ? data.applications.byStatus.map((r) => ({ label: STATUS_LABELS[r.status] ?? r.status, count: r.count })) : [];

  return (
    <div>
      <PageHeader
        title="Dashboard"
        subtitle={
          profileLocked
            ? `Complete at least ${requiredCompletion}% of your profile (currently ${data.profile.completion}%) to unlock job discovery and matching.`
            : data.lastSourceSuccessAt
              ? `Sources last succeeded ${fmtRelative(data.lastSourceSuccessAt)}. All figures below come from your account and the discovered listings.`
              : "No discovery run has completed yet. Trigger discovery to pull live listings from the connected public sources."
        }
        actions={
          <>
            <Link href="/assistant" className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-medium text-ink hover:bg-surface-2">
              <Sparkles size={15} /> Ask the assistant
            </Link>
            {profileLocked ? (
              <Link href="/profile" className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-dark">
                Complete profile ({data.profile.completion}%/{requiredCompletion}%)
              </Link>
            ) : (
              <Button onClick={discover} loading={discovering} icon={<Radar size={16} />}>
                Run discovery now
              </Button>
            )}
          </>
        }
      />

      {profileLocked ? (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3.5">
          <p className="text-[13px] leading-relaxed text-amber-950">
            <strong>Profile {data.profile.completion}% complete — reach {requiredCompletion}% to unlock job discovery &amp; matching.</strong> The agent will not fetch or match jobs until then. Missing: {data.profile.missingFields.slice(0, 5).join(", ") || "—"}.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link href="/profile" className="rounded-xl bg-brand px-3.5 py-2 text-[13px] font-medium text-white hover:bg-brand-dark">
              Complete profile
            </Link>
            <Link href="/resume" className="rounded-xl border border-line bg-white px-3.5 py-2 text-[13px] font-medium text-ink hover:bg-surface-2">
              Upload resume
            </Link>
          </div>
        </div>
      ) : data.profile.completion < 80 ? (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-100 bg-indigo-50/70 px-4 py-3.5">
          <p className="text-[13px] leading-relaxed text-indigo-900">
            <strong>Profile {data.profile.completion}% complete.</strong> Missing: {data.profile.missingFields.slice(0, 5).join(", ") || "—"}. Complete it for sharper matching.
          </p>
          <Link href="/profile" className="rounded-xl bg-brand px-3.5 py-2 text-[13px] font-medium text-white hover:bg-brand-dark">
            Complete profile
          </Link>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Opportunities discovered" value={data.opportunities.total} hint={`${data.opportunities.active} active · ${data.opportunities.newToday} new today`} icon={<Radar size={16} />} />
        <Stat label="Eligible internships" value={data.matches.eligibleInternships} hint={`${data.matches.eligible} eligible listings overall`} icon={<CheckCircle2 size={16} />} tone="success" />
        <Stat label="Best match score" value={bestScore ? `${bestScore}%` : "—"} hint={`${data.matches.high} listing(s) at 70% or above`} icon={<TrendingUp size={16} />} tone="violet" />
        <Stat label="Applications submitted" value={data.applications.submitted} hint={`${data.applications.total} tracked · ${data.applications.saved} saved`} icon={<FileText size={16} />} tone="warning" />
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardTitle title="Best matching opportunities" subtitle="Scores are deterministic — open a listing to see the exact breakdown and the eligibility verdict." action={<Link href="/recommended" className="text-[12.5px] font-medium text-brand hover:underline">View all</Link>} />
          {data.bestMatches.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line bg-surface-2/60 px-4 py-8 text-center text-[13px] text-muted">
              {profileLocked
                ? `Complete at least ${requiredCompletion}% of your profile (currently ${data.profile.completion}%) before CareerPilot fetches and matches opportunities for you.`
                : "No matches computed yet. Run discovery, then the matching agent will score the live listings against your profile."}
            </div>
          ) : (
            <ul className="space-y-2.5">
              {data.bestMatches.map((m) => (
                <li key={m.id} className="flex items-center gap-3.5 rounded-xl border border-line px-3.5 py-3">
                  <ScoreRing value={m.score} size={48} />
                  <div className="min-w-0 flex-1">
                    <Link href={`/opportunities/${m.id}`} className="block truncate text-[13.5px] font-medium text-ink hover:text-brand">
                      {m.title}
                    </Link>
                    <p className="truncate text-[12px] text-muted">
                      {m.company || "Company not stated"} · {m.opportunityType === "internship" ? "Internship" : "Job"} · {m.location ?? (m.remoteType === "remote" ? "Remote" : "Location not stated")} · {m.sourceName}
                    </p>
                  </div>
                  <Badge tone={m.eligibility === "eligible" || m.eligibility === "likely_eligible" ? "success" : m.eligibility === "not_eligible" ? "danger" : "warning"}>{m.eligibility.replace(/_/g, " ")}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle title="Skill readiness" subtitle={data.skillGap.targetRole ? `Against ${data.skillGap.targetRole.title}` : "Set a target role to personalise this"} />
          <div className="flex items-center gap-4">
            <ScoreRing value={data.skillGap.readiness} size={68} />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-ink">{data.profile.skillsDetected.length} skills in your profile</p>
              <p className="mt-1 text-[12px] leading-relaxed text-muted">{data.profile.targetRole ? `Target role: ${data.profile.targetRole}` : "No target role set yet."}</p>
            </div>
          </div>
          {data.skillGap.gaps.length > 0 ? (
            <ul className="mt-4 space-y-1.5">
              {data.skillGap.gaps.map((g) => (
                <li key={g.skill} className="flex items-center justify-between gap-2 text-[12.5px]">
                  <span className="text-slate-600">{g.skill}</span>
                  <Badge tone={g.importance === "critical" ? "danger" : "warning"}>{g.importance}</Badge>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="mt-4 flex gap-2">
            <Link href="/skills" className="rounded-xl bg-indigo-50 px-3 py-1.5 text-[12.5px] font-medium text-brand hover:bg-indigo-100">
              Skill gap report
            </Link>
            <Link href="/roadmap" className="rounded-xl bg-indigo-50 px-3 py-1.5 text-[12.5px] font-medium text-brand hover:bg-indigo-100">
              Roadmap
            </Link>
          </div>
        </Card>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card>
          <CardTitle title="Applications by status" subtitle="Tracked in your Application Tracker." />
          {appsChart.length > 0 ? <ChartBars data={appsChart} xKey="label" yKey="count" /> : <p className="py-8 text-center text-[13px] text-muted">No applications tracked yet. Save an opportunity and prepare your first application.</p>}
        </Card>
        <Card>
          <CardTitle title="Weekly discovery activity" subtitle="Listings first seen per day across all sources (last 7 days)." />
          <ChartArea data={data.charts.weeklyDiscovery} xKey="day" yKey="count" />
        </Card>
        <Card>
          <CardTitle title="Matches by domain" subtitle="Count of matched listings per domain, with the average score." />
          {data.charts.matchesByDomain.length > 0 ? <ChartBars data={data.charts.matchesByDomain} xKey="domain" yKey="count" color="#818cf8" /> : <p className="py-8 text-center text-[13px] text-muted">No domain data yet.</p>}
        </Card>
        <Card>
          <CardTitle title="Skill distribution" subtitle="Your technical skills grouped by taxonomy category." />
          {data.charts.skillDistribution.length > 0 ? (
            <div className="grid grid-cols-2 items-center gap-3">
              <ChartPie data={data.charts.skillDistribution} nameKey="category" valueKey="count" />
              <LegendList data={data.charts.skillDistribution} nameKey="category" valueKey="count" />
            </div>
          ) : (
            <p className="py-8 text-center text-[13px] text-muted">No skills detected yet. Upload a resume or add skills in your profile.</p>
          )}
        </Card>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <Card>
          <CardTitle title="Upcoming deadlines" subtitle={`${data.closingSoonCount} matched listing(s) close within 7 days.`} action={<CalendarClock size={16} className="text-slate-400" />} />
          {data.deadlines.length === 0 ? (
            <p className="text-[13px] leading-relaxed text-muted">No tracked deadlines ahead. Save or prepare an application and its deadline will be monitored here.</p>
          ) : (
            <ul className="space-y-2.5">
              {data.deadlines.map((d) => {
                const days = daysUntil(d.deadline);
                return (
                  <li key={d.id} className="rounded-xl border border-line px-3 py-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <Link href={`/opportunities/${d.id}`} className="text-[13px] font-medium text-ink hover:text-brand">
                        {d.title}
                      </Link>
                      <Badge tone={days !== null && days <= 3 ? "danger" : "warning"}>{days !== null ? `${days}d left` : "—"}</Badge>
                    </div>
                    <p className="mt-0.5 text-[12px] text-muted">
                      {d.company || "Company not stated"} · {fmtDate(d.deadline)} · {STATUS_LABELS[d.status] ?? d.status}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle title="Recent notifications" subtitle="High matches and deadline alerts." action={<Link href="/notifications" className="text-[12.5px] font-medium text-brand hover:underline">All</Link>} />
          {data.notifications.length === 0 ? (
            <p className="text-[13px] leading-relaxed text-muted">No notifications yet. When a strong match is found or a deadline approaches you will see it here.</p>
          ) : (
            <ul className="space-y-2.5">
              {data.notifications.slice(0, 4).map((n) => (
                <li key={n.id} className="rounded-xl border border-line px-3 py-2.5">
                  <div className="flex items-start gap-2">
                    {n.readAt ? <Bell size={14} className="mt-0.5 shrink-0 text-slate-400" /> : <Activity size={14} className="mt-0.5 shrink-0 text-brand" />}
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium leading-snug text-ink">{n.title}</p>
                      <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-muted">{n.body}</p>
                      <p className="mt-1 text-[11.5px] text-slate-400">{fmtRelative(n.createdAt)}</p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle title="Upcoming coding contests" subtitle="Live from Codeforces and LeetCode." action={<Trophy size={16} className="text-slate-400" />} />
          {data.contestsError && data.contests.length === 0 ? (
            <p className="text-[13px] leading-relaxed text-muted">Contest providers could not be reached: {data.contestsError}</p>
          ) : data.contests.length === 0 ? (
            <p className="text-[13px] text-muted">No upcoming contests were returned by the providers.</p>
          ) : (
            <ul className="space-y-2.5">
              {data.contests.map((c) => (
                <li key={`${c.platform}-${c.name}`} className="rounded-xl border border-line px-3 py-2.5">
                  <div className="flex items-start justify-between gap-2">
                    {safeHttpUrl(c.url) ? (
                      <a href={safeHttpUrl(c.url)!} target="_blank" rel="noopener noreferrer nofollow" className="text-[13px] font-medium text-ink hover:text-brand">
                        {c.name}
                      </a>
                    ) : (
                      <span className="text-[13px] font-medium text-ink">{c.name}</span>
                    )}
                    <Badge tone={c.platform === "Codeforces" ? "brand" : "warning"}>{c.platform}</Badge>
                  </div>
                  <p className="mt-0.5 inline-flex items-center gap-1.5 text-[12px] text-muted">
                    <Clock size={12} /> {fmtDate(c.startTime, true)} · {c.durationMinutes} min
                  </p>
                </li>
              ))}
            </ul>
          )}
          <Link href="/contests" className="mt-3 inline-block text-[12.5px] font-medium text-brand hover:underline">
            Open contest tracker
          </Link>
        </Card>
      </div>

      <p className="mt-6 flex items-start gap-2 rounded-2xl border border-line bg-white px-4 py-3 text-[12px] leading-relaxed text-muted">
        <Target size={14} className="mt-0.5 shrink-0 text-brand" />
        AI mode: <strong className="font-medium text-ink">{data.ai.mode === "llm" ? `${data.ai.provider} · ${data.ai.model}` : "deterministic engines"}</strong>. {data.ai.detail}
      </p>
    </div>
  );
}
