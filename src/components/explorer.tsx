"use client";

import { useMemo, useState } from "react";
import { Filter, Radar, RefreshCw, Search, X } from "lucide-react";
import { Badge, Button, Card, EmptyState, ErrorState, Input, PageHeader, Select, Skeleton, useToast } from "@/components/ui";
import { OpportunityCard, type OpportunityCardItem } from "@/components/opportunity-card";
import { api, fmtRelative, useApi } from "@/lib/client";

type ListResponse = { items: OpportunityCardItem[]; total: number; page: number; limit: number; lastSourceSuccessAt: string | null };
type SourcesResponse = { sources: { key: string; name: string; status: string; statusDetail: string | null; lastSuccessAt: string | null; acceptedTotal: number; authRequirement: string; requiredEnv: string[] }[] };

const SOURCE_TONE: Record<string, "success" | "warning" | "danger" | "neutral" | "brand"> = {
  ok: "success",
  partial: "warning",
  blocked: "danger",
  error: "danger",
  unconfigured: "neutral",
  idle: "brand",
};

export function SourceStrip() {
  const { data, refetch, loading } = useApi<SourcesResponse>("/api/opportunities/sources");
  if (loading && !data) return <Skeleton lines={1} className="mb-4" />;
  const sources = data?.sources ?? [];
  return (
    <Card className="mb-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold text-ink">Source health</h2>
          <p className="text-[12px] text-muted">Live status of every connector. Unconfigured or blocked sources are never faked.</p>
        </div>
        <Button variant="ghost" size="sm" icon={<RefreshCw size={13} />} onClick={refetch}>
          Refresh
        </Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {sources.map((s) => (
          <div key={s.key} className="rounded-xl border border-line bg-surface-2/70 px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[13px] font-medium text-ink">{s.name}</span>
              <Badge tone={SOURCE_TONE[s.status] ?? "neutral"}>{s.status}</Badge>
            </div>
            <p className="mt-1 line-clamp-2 text-[11.5px] leading-snug text-muted">
              {s.status === "ok" ? `${s.acceptedTotal} listings accepted · last success ${fmtRelative(s.lastSuccessAt)}` : (s.statusDetail ?? `Required env: ${s.requiredEnv.join(", ") || "none"}`)}
            </p>
          </div>
        ))}
      </div>
    </Card>
  );
}

export function OpportunityExplorer({ mode }: { mode: "internships" | "jobs" | "recommended" }) {
  const { push } = useToast();
  const [query, setQuery] = useState("");
  const [location, setLocation] = useState("");
  const [skill, setSkill] = useState("");
  const [source, setSource] = useState("");
  const [remote, setRemote] = useState(false);
  const [closing, setClosing] = useState(false);
  const [sort, setSort] = useState(mode === "recommended" ? "match" : "recent");
  const [page, setPage] = useState(1);
  const [discovering, setDiscovering] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [showFilters, setShowFilters] = useState(false);

  const url = useMemo(() => {
    if (mode === "recommended") {
      const p = new URLSearchParams({ limit: "40" });
      if (query) p.set("minScore", "0");
      return `/api/opportunities/recommendations?${p.toString()}`;
    }
    const p = new URLSearchParams({ type: mode === "internships" ? "internship" : "job", page: String(page), limit: "24", sort });
    if (query) p.set("q", query);
    if (location) p.set("location", location);
    if (skill) p.set("skill", skill);
    if (source) p.set("source", source);
    if (remote) p.set("remote", "1");
    if (closing) p.set("closing", "1");
    return `/api/opportunities?${p.toString()}`;
  }, [mode, page, query, location, skill, source, remote, closing, sort]);

  const { data, error, loading, refetch } = useApi<ListResponse & { count?: number }>(url, [refreshKey]);
  const { data: sourcesData } = useApi<SourcesResponse>("/api/opportunities/sources");

  const updateFilter = (fn: () => void) => {
    fn();
    setPage(1);
  };

  async function discover() {
    setDiscovering(true);
    try {
      const res = await api.post<{ discovery: { totalAccepted: number; totalFetched: number; sourcesRun: number; perSource: { sourceKey: string; status: string; fetched: number; accepted: number; detail: string }[] }; verification: { checked: number; verified: number; suspicious: number; expired: number }; matches: number; notified: number }>("/api/opportunities/discover");
      push(`Discovery finished: ${res.discovery.totalAccepted} listings accepted from ${res.discovery.totalFetched} fetched (${res.discovery.sourcesRun} sources). ${res.verification.checked} verified, ${res.matches} matches recalculated.`, "success");
      setRefreshKey((k) => k + 1);
      refetch();
    } catch (e) {
      const err = e as Error & { retryAfter?: number };
      push(err.retryAfter ? `${err.message} Try again in ${err.retryAfter}s.` : (err.message ?? "Discovery failed."), "error");
    } finally {
      setDiscovering(false);
    }
  }

  const items = data?.items ?? [];
  const total = data?.total ?? data?.count ?? items.length;

  const titles = {
    internships: { title: "Internship Discovery", subtitle: "Live internship listings pulled from public sources, verified and scored against your profile. Nothing here is hardcoded." },
    jobs: { title: "Job Discovery", subtitle: "Early-career and graduate roles from the same verified sources." },
    recommended: { title: "Recommended Opportunities", subtitle: "Ranked by the matching agent's deterministic score with eligibility assessed separately." },
  }[mode];

  return (
    <div>
      <PageHeader
        title={titles.title}
        subtitle={titles.subtitle}
        actions={
          <Button onClick={discover} loading={discovering} icon={<Radar size={16} />}>
            Run discovery now
          </Button>
        }
      />

      <SourceStrip />

      <Card className="mb-5">
        <div className="flex flex-wrap items-center gap-2">
          {mode !== "recommended" ? (
            <>
              <div className="relative min-w-[200px] flex-1">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <Input value={query} onChange={(e) => updateFilter(() => setQuery(e.target.value))} placeholder="Search title, company or description" className="pl-9" aria-label="Search opportunities" />
              </div>
              <Button variant="secondary" icon={<Filter size={15} />} onClick={() => setShowFilters((v) => !v)}>
                Filters {(location || skill || source || remote || closing) ? "•" : ""}
              </Button>
              <Select value={sort} onChange={(e) => updateFilter(() => setSort(e.target.value))} className="w-auto" aria-label="Sort order">
                <option value="recent">Newest first</option>
                <option value="match">Best match first</option>
                <option value="deadline">Closing soonest</option>
              </Select>
            </>
          ) : (
            <p className="text-[13px] text-muted">
              {data?.lastSourceSuccessAt ? `Matching recalculated against listings discovered up to ${fmtRelative(data.lastSourceSuccessAt)}.` : "Run a discovery refresh to pull listings, then matches will appear here."}
              <button onClick={() => setRefreshKey((k) => k + 1)} className="ml-2 font-medium text-brand hover:underline">
                Refresh
              </button>
            </p>
          )}
        </div>

        {showFilters && mode !== "recommended" ? (
          <div className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-4">
            <Input value={location} onChange={(e) => updateFilter(() => setLocation(e.target.value))} placeholder="Location (e.g. Hyderabad)" aria-label="Location filter" />
            <Input value={skill} onChange={(e) => updateFilter(() => setSkill(e.target.value))} placeholder="Required skill (e.g. Java)" aria-label="Skill filter" />
            <Select value={source} onChange={(e) => updateFilter(() => setSource(e.target.value))} aria-label="Source filter">
              <option value="">All sources</option>
              {(sourcesData?.sources ?? []).map((s) => (
                <option key={s.key} value={s.key}>
                  {s.name}
                </option>
              ))}
            </Select>
            <div className="flex items-center gap-4">
              <label className="inline-flex items-center gap-2 text-[13px] text-slate-600">
                <input type="checkbox" checked={remote} onChange={(e) => updateFilter(() => setRemote(e.target.checked))} className="h-4 w-4 rounded border-line accent-indigo-600" />
                Remote only
              </label>
              <label className="inline-flex items-center gap-2 text-[13px] text-slate-600">
                <input type="checkbox" checked={closing} onChange={(e) => updateFilter(() => setClosing(e.target.checked))} className="h-4 w-4 rounded border-line accent-indigo-600" />
                Closing in 7 days
              </label>
            </div>
            {(location || skill || source || remote || closing) && (
              <button
                className="inline-flex items-center gap-1 text-[12.5px] font-medium text-brand hover:underline"
                onClick={() =>
                  updateFilter(() => {
                    setLocation("");
                    setSkill("");
                    setSource("");
                    setRemote(false);
                    setClosing(false);
                  })
                }
              >
                <X size={13} /> Clear filters
              </button>
            )}
          </div>
        ) : null}
      </Card>

      {error ? <ErrorState message={error.error} onRetry={refetch} /> : null}

      {loading && items.length === 0 ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i}>
              <Skeleton lines={4} />
            </Card>
          ))}
        </div>
      ) : null}

      {!loading && !error && items.length === 0 ? (
        <EmptyState
          icon={<Radar size={18} />}
          title="No listings match yet"
          message={
            mode === "recommended"
              ? "Recommendations appear after a discovery run and a matching refresh. Trigger discovery to pull live listings from the connected sources."
              : "Nothing matches these filters in the current data set. Clear the filters, or run discovery to fetch fresh listings from the connected sources."
          }
          action={
            <Button onClick={discover} loading={discovering} icon={<Radar size={15} />}>
              Run discovery now
            </Button>
          }
        />
      ) : null}

      {items.length > 0 ? (
        <>
          <div className="mb-3 flex items-center justify-between text-[12.5px] text-muted">
            <span>
              Showing {items.length} of {total} listing(s)
              {data?.lastSourceSuccessAt ? ` · sources last succeeded ${fmtRelative(data.lastSourceSuccessAt)}` : ""}
            </span>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            {items.map((item) => (
              <OpportunityCard key={item.id} item={item} onChanged={() => setRefreshKey((k) => k + 1)} />
            ))}
          </div>
          {mode !== "recommended" && total > (data?.limit ?? 24) ? (
            <div className="mt-6 flex items-center justify-center gap-3">
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Previous
              </Button>
              <span className="text-[13px] text-muted">Page {page}</span>
              <Button variant="secondary" size="sm" disabled={page * (data?.limit ?? 24) >= total} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
