"use client";

import Link from "next/link";
import { useState } from "react";
import { ClipboardList, ExternalLink, Trash2 } from "lucide-react";
import { Badge, Button, Card, CardTitle, EmptyState, ErrorState, PageHeader, Select, Skeleton, Textarea, useToast } from "@/components/ui";
import { api, cx, daysUntil, fmtDate, STATUS_LABELS, useApi } from "@/lib/client";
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
  const [filter, setFilter] = useState<string>("all");
  const [busy, setBusy] = useState<number | null>(null);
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

  const items = (data?.items ?? []).filter((i) => filter === "all" || i.status === filter);
  const counts = data?.counts ?? {};

  return (
    <div>
      <PageHeader
        title="Application Tracker"
        subtitle="Every status change is timestamped. CareerPilot only records what you confirm — it never marks an application as submitted on your behalf."
      />

      {error ? <ErrorState message={error.error} onRetry={refetch} /> : null}

      <div className="mb-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
        {["all", "saved", "preparing", "applied", "assessment", "interview", "selected", "rejected"].map((s) => (
          <button
            key={s}
            onClick={() => setFilter(s)}
            className={cx("rounded-xl border px-3 py-2.5 text-left transition-colors", filter === s ? "border-brand bg-indigo-50" : "border-line bg-white hover:bg-surface-2")}
          >
            <span className="block text-[11px] font-medium uppercase tracking-wide text-muted">{s === "all" ? "All" : STATUS_LABELS[s]}</span>
            <span className="mt-0.5 block text-lg font-semibold text-ink">{s === "all" ? (data?.items.length ?? 0) : (counts[s] ?? 0)}</span>
          </button>
        ))}
      </div>

      {loading && !data ? <Card><Skeleton lines={5} /></Card> : null}

      {!loading && items.length === 0 ? (
        <EmptyState
          icon={<ClipboardList size={18} />}
          title="Nothing tracked yet"
          message="Save an opportunity or prepare an application and it will appear here with its status history and deadline."
          action={
            <Link href="/recommended" className="rounded-xl bg-brand px-4 py-2 text-[13px] font-medium text-white hover:bg-brand-dark">
              Browse recommended opportunities
            </Link>
          }
        />
      ) : null}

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
    </div>
  );
}
