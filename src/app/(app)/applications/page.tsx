"use client";

import Link from "next/link";
import { useState } from "react";
import { Bookmark, ClipboardList, Download, ExternalLink, Plus, Search, Trash2 } from "lucide-react";
import { Badge, Button, Card, EmptyState, ErrorState, Input, PageHeader, Select, Skeleton, Textarea, useToast } from "@/components/ui";
import { api, cx, daysUntil, fmtDate, STATUS_LABELS, useApi } from "@/lib/client";
import { buildApplicationsCsv, triggerBlobDownload } from "@/lib/export-doc";
import { safeHttpUrl } from "@/lib/url";

type ApplicationRow = {
  id: number;
  status: string;
  notes: string | null;
  coverLetter: string | null;
  appliedAt: string | null;
  deadline: string | null;
  updatedAt: string;
  submissionMethod: string;
  externalReference: string | null;
  opportunity: { id: number; title: string; company: string; location: string | null; sourceName: string; externalUrl: string; deadline: string | null; opportunityType: string; verificationStatus: string };
  matchScore: number | null;
};
type ListResponse = { items: ApplicationRow[]; counts: Record<string, number> };
type SavedItem = {
  id: number;
  title: string;
  company: string;
  location: string | null;
  sourceName: string;
  externalUrl: string;
  deadline: string | null;
  opportunityType: string;
  savedAt: string;
  applicationStatus: string | null;
  applyState: string;
};
type SavedResponse = { items: SavedItem[] };

const STATUS_TONE: Record<string, "neutral" | "brand" | "success" | "warning" | "danger" | "violet"> = {
  saved: "neutral",
  preparing: "brand",
  applied: "violet",
  assessment: "warning",
  interview: "warning",
  selected: "success",
  rejected: "danger",
  withdrawn: "neutral",
};

export default function ApplicationsPage() {
  const { push } = useToast();
  const { data, error, loading, refetch } = useApi<ListResponse>("/api/applications");
  const savedApi = useApi<SavedResponse>("/api/opportunities/saved");
  const [filter, setFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | number | null>(null);
  const [openNotes, setOpenNotes] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState("");

  async function updateStatus(id: number, status: string) {
    setBusy(id);
    try {
      await api.post(`/api/applications/${id}/status`, { status });
      push(`Status updated to ${STATUS_LABELS[status] ?? status}.`, "success");
      refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not update status.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function saveNotes(id: number) {
    setBusy(id);
    try {
      await api.patch(`/api/applications/${id}`, { notes: noteDraft });
      push("Notes saved.", "success");
      setOpenNotes(null);
      refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not save notes.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: number) {
    setBusy(id);
    try {
      await api.del(`/api/applications/${id}`);
      push("Removed from your tracker.", "success");
      refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not remove the application.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function trackSaved(opportunityId: number) {
    setBusy(`track-${opportunityId}`);
    try {
      await api.post("/api/applications", { opportunityId, status: "saved" });
      push("Added to your Application Tracker.", "success");
      refetch();
      savedApi.refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not add to tracker.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function removeBookmark(opportunityId: number) {
    setBusy(`unsave-${opportunityId}`);
    try {
      await api.del(`/api/opportunities/${opportunityId}/save`);
      push("Removed from bookmarks.", "info");
      savedApi.refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not remove bookmark.", "error");
    } finally {
      setBusy(null);
    }
  }

  function exportCsv() {
    const csv = buildApplicationsCsv(
      items.map((a) => ({
        title: a.opportunity.title,
        company: a.opportunity.company,
        opportunityType: a.opportunity.opportunityType,
        status: STATUS_LABELS[a.status] ?? a.status,
        matchScore: a.matchScore,
        location: a.opportunity.location,
        sourceName: a.opportunity.sourceName,
        deadline: a.opportunity.deadline ?? a.deadline,
        appliedAt: a.appliedAt,
        updatedAt: a.updatedAt,
        externalUrl: a.opportunity.externalUrl,
        notes: a.notes,
      })),
    );
    triggerBlobDownload(new Blob([csv], { type: "text/csv;charset=utf-8" }), "careerpilot-applications.csv");
    push("Exported tracked applications to CSV.", "success");
  }

  const q = search.trim().toLowerCase();
  const matchesSearch = (title: string, company: string, location: string | null, notes?: string | null) =>
    !q || [title, company, location ?? "", notes ?? ""].some((s) => s.toLowerCase().includes(q));

  const items = (data?.items ?? [])
    .filter((i) => filter === "all" || i.status === filter)
    .filter((i) => matchesSearch(i.opportunity.title, i.opportunity.company, i.opportunity.location, i.notes));
  const trackedOppIds = new Set((data?.items ?? []).map((a) => a.opportunity.id));
  const savedItems = (savedApi.data?.items ?? []).filter((s) => matchesSearch(s.title, s.company, s.location));
  const counts = data?.counts ?? {};
  const isBookmarkTab = filter === "bookmarked";

  return (
    <div>
      <PageHeader
        title="Application Tracker"
        subtitle="Every status change is timestamped. CareerPilot only records what you confirm — it never marks an application as submitted on your behalf."
        actions={
          <Button variant="secondary" icon={<Download size={15} />} disabled={items.length === 0 || isBookmarkTab} onClick={exportCsv}>
            Export CSV
          </Button>
        }
      />

      {error ? <ErrorState message={error.error} onRetry={refetch} /> : null}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by role, company, location, or notes" className="pl-9" aria-label="Search applications" />
        </div>
      </div>

      <div className="mb-5 grid grid-cols-2 gap-2.5 sm:grid-cols-5 lg:grid-cols-10">
        {["all", "bookmarked", "saved", "preparing", "applied", "assessment", "interview", "selected", "rejected", "withdrawn"].map((s) => (
          <button
            key={s}
            onClick={() => setFilter(s)}
            className={cx("rounded-xl border px-3 py-2.5 text-left transition-colors", filter === s ? "border-brand bg-indigo-50" : "border-line bg-white hover:bg-surface-2")}
          >
            <span className="block truncate text-[11px] font-medium uppercase tracking-wide text-muted">
              {s === "all" ? "All" : s === "bookmarked" ? "Bookmarked" : STATUS_LABELS[s]}
            </span>
            <span className="mt-0.5 block text-lg font-semibold text-ink">
              {s === "all" ? (data?.items.length ?? 0) : s === "bookmarked" ? (savedApi.data?.items.length ?? 0) : (counts[s] ?? 0)}
            </span>
          </button>
        ))}
      </div>

      {loading && !data ? <Card><Skeleton lines={5} /></Card> : null}

      {isBookmarkTab ? (
        savedItems.length === 0 ? (
          <EmptyState
            icon={<Bookmark size={18} />}
            title="No bookmarked listings"
            message="Click Save on any listing in Discovery or Recommended to bookmark it here for quick review."
            action={
              <Link href="/recommended" className="rounded-xl bg-brand px-4 py-2 text-[13px] font-medium text-white hover:bg-brand-dark">
                Browse recommended opportunities
              </Link>
            }
          />
        ) : (
          <div className="space-y-3">
            {savedItems.map((s) => {
              const tracked = trackedOppIds.has(s.id);
              const ext = safeHttpUrl(s.externalUrl);
              return (
                <Card key={s.id}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex flex-wrap items-center gap-2">
                        <Badge tone="brand">{s.opportunityType === "internship" ? "Internship" : "Job"}</Badge>
                        {tracked ? <Badge tone="success">In tracker ({STATUS_LABELS[s.applicationStatus ?? "saved"] ?? s.applicationStatus})</Badge> : null}
                      </div>
                      <Link href={`/opportunities/${s.id}`} className="text-[15px] font-semibold text-ink hover:text-brand">
                        {s.title}
                      </Link>
                      <p className="mt-0.5 text-[13px] text-slate-600">
                        {s.company || "Company not stated"} · {s.location ?? "Location not stated"} · via {s.sourceName}
                      </p>
                      <p className="mt-1 text-[12px] text-muted">
                        Saved {fmtDate(s.savedAt)}
                        {s.deadline ? ` · Deadline ${fmtDate(s.deadline)}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {!tracked ? (
                        <Button size="sm" icon={<Plus size={14} />} loading={busy === `track-${s.id}`} onClick={() => trackSaved(s.id)}>
                          Add to tracker
                        </Button>
                      ) : null}
                      {ext ? (
                        <a href={ext} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3 py-2 text-[12.5px] font-medium text-ink hover:bg-surface-2">
                          Open listing <ExternalLink size={12} />
                        </a>
                      ) : null}
                      <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} loading={busy === `unsave-${s.id}`} onClick={() => removeBookmark(s.id)}>
                        Remove
                      </Button>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )
      ) : null}

      {!isBookmarkTab && !loading && items.length === 0 ? (
        <EmptyState
          icon={<ClipboardList size={18} />}
          title={search || filter !== "all" ? "No matching tracked applications" : "Nothing tracked yet"}
          message={search || filter !== "all" ? "Try clearing your search or choosing another status tab." : "Save an opportunity or prepare an application and it will appear here with its status history and deadline."}
          action={
            <Link href="/recommended" className="rounded-xl bg-brand px-4 py-2 text-[13px] font-medium text-white hover:bg-brand-dark">
              Browse recommended opportunities
            </Link>
          }
        />
      ) : null}

      {!isBookmarkTab ? (
      <div className="space-y-4">
        {items.map((app) => {
          const days = daysUntil(app.deadline ?? app.opportunity.deadline);
          return (
            <Card key={app.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="mb-1.5 flex flex-wrap items-center gap-2">
                    <Badge tone={STATUS_TONE[app.status] ?? "neutral"}>{STATUS_LABELS[app.status] ?? app.status}</Badge>
                    {app.matchScore != null ? <Badge tone="brand">{Math.round(app.matchScore)}% match</Badge> : null}
                    {days !== null && days >= 0 && ["saved", "preparing", "applied", "assessment", "interview"].includes(app.status) ? <Badge tone={days <= 3 ? "danger" : "warning"}>{days}d to deadline</Badge> : null}
                    {app.status === "applied" ? <Badge tone="success">confirmed by you {fmtDate(app.appliedAt)}</Badge> : null}
                  </div>
                  <Link href={`/opportunities/${app.opportunity.id}`} className="text-[15px] font-semibold tracking-tight text-ink hover:text-brand">
                    {app.opportunity.title}
                  </Link>
                  <p className="mt-0.5 text-[13px] text-slate-600">
                    {app.opportunity.company || "Company not stated"} · {app.opportunity.opportunityType === "internship" ? "Internship" : "Job"} · {app.opportunity.location ?? "Location not stated"} · via {app.opportunity.sourceName}
                  </p>
                  <p className="mt-1 text-[12px] text-muted">
                    {fmtDate(app.opportunity.deadline ?? app.deadline) !== "—" ? `Application deadline: ${fmtDate(app.opportunity.deadline ?? app.deadline)} · ` : ""}
                    Updated {fmtDate(app.updatedAt, true)}
                  </p>
                </div>
                <div className="flex flex-col items-stretch gap-2">
                  <Select value={app.status} onChange={(e) => updateStatus(app.id, e.target.value)} disabled={busy === app.id} aria-label={`Status for ${app.opportunity.title}`} className="min-w-[160px] py-2 text-[13px]">
                    {Object.entries(STATUS_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                  <div className="flex gap-2">
                    {safeHttpUrl(app.opportunity.externalUrl) ? (
                      <a href={safeHttpUrl(app.opportunity.externalUrl)!} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-line bg-white px-3 py-2 text-[12.5px] font-medium text-ink hover:bg-surface-2">
                        Open job page <ExternalLink size={12} />
                      </a>
                    ) : null}
                    <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} onClick={() => remove(app.id)} loading={busy === app.id}>
                      Remove
                    </Button>
                  </div>
                </div>
              </div>

              {app.coverLetter ? (
                <details className="mt-3 rounded-xl border border-line bg-surface-2/60 px-3.5 py-3">
                  <summary className="cursor-pointer text-[12.5px] font-medium text-ink">Prepared cover letter</summary>
                  <pre className="cp-prose cp-scroll mt-2 max-h-56 overflow-y-auto text-[12.5px] leading-relaxed text-slate-700">{app.coverLetter}</pre>
                </details>
              ) : null}

              <div className="mt-3 border-t border-line pt-3">
                {openNotes === app.id ? (
                  <div className="space-y-2">
                    <Textarea value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} placeholder="Interview notes, recruiter contact, assessment details…" className="min-h-[90px]" />
                    <div className="flex gap-2">
                      <Button size="sm" loading={busy === app.id} onClick={() => saveNotes(app.id)}>
                        Save notes
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setOpenNotes(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-[12.5px] leading-relaxed text-slate-600">{app.notes ? app.notes : <span className="text-muted">No notes yet.</span>}</p>
                    <button
                      className="shrink-0 text-[12.5px] font-medium text-brand hover:underline"
                      onClick={() => {
                        setOpenNotes(app.id);
                        setNoteDraft(app.notes ?? "");
                      }}
                    >
                      {app.notes ? "Edit notes" : "Add notes"}
                    </button>
                  </div>
                )}
              </div>
            </Card>
          );
        })}
      </div>
      ) : null}
    </div>
  );
}
