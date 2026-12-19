"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, Bookmark, BookmarkCheck, CalendarClock, CheckCircle2, Copy, Download, FileText, MapPin, Send, Sparkles, TriangleAlert } from "lucide-react";
import { Badge, Button, Modal, ScoreRing, SkillChip, useToast } from "@/components/ui";
import { api, cx, daysUntil, ELIGIBILITY_LABELS, fmtDate, fmtRelative, VERIFICATION_LABELS } from "@/lib/client";
import { coverLetterDocxBlob, triggerBlobDownload } from "@/lib/export-doc";
import { safeHttpUrl } from "@/lib/url";

export type OpportunityCardItem = {
  id: number;
  title: string;
  company: string;
  location: string | null;
  remoteType: string;
  opportunityType: string;
  verificationStatus: string;
  salaryText?: string | null;
  deadline?: string | null;
  postedAt?: string | null;
  firstSeenAt?: string | null;
  sourceName: string;
  externalUrl: string;
  requiredSkills?: string[];
  matchScore?: number | null;
  eligibility?: string | null;
  skillsMatched?: string[];
  skillsMissing?: string[];
  saved?: boolean;
  applyState?: string;
};

type Prep = {
  coverLetter: string;
  emailDraft: { subject: string; body: string };
  commonAnswers: { question: string; answer: string }[];
  resumeSuggestions: string[];
  engine: string;
  provider: string;
  notes: string[];
};

function verificationTone(status: string) {
  if (status === "verified") return "success" as const;
  if (status === "suspicious") return "danger" as const;
  if (status === "expired" || status === "rejected") return "neutral" as const;
  if (status === "pending_verification") return "warning" as const;
  return "neutral" as const;
}

export function OpportunityCard({ item, onChanged, showMatch = true }: { item: OpportunityCardItem; onChanged?: () => void; showMatch?: boolean }) {
  const { push } = useToast();
  const [saved, setSaved] = useState(Boolean(item.saved));
  const [busy, setBusy] = useState<string | null>(null);
  const [prep, setPrep] = useState<Prep | null>(null);
  const [prepOpen, setPrepOpen] = useState(false);
  const [applied, setApplied] = useState(item.applyState === "submitted");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const expired = item.applyState === "expired";
  const closing = daysUntil(item.deadline);
  const applyHref = safeHttpUrl(item.externalUrl);

  async function toggleSave() {
    setBusy("save");
    try {
      if (saved) {
        await api.del(`/api/opportunities/${item.id}/save`);
        setSaved(false);
        push("Removed from saved opportunities.", "info");
      } else {
        await api.post(`/api/opportunities/${item.id}/save`);
        setSaved(true);
        push("Saved. You can track it from the Application Tracker.", "success");
      }
      onChanged?.();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not update saved state.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function prepare() {
    setBusy("prepare");
    try {
      const res = await api.post<{ prep: Prep }>(`/api/opportunities/${item.id}/prepare`, {});
      setPrep(res.prep);
      setPrepOpen(true);
      setSaved(true);
      push("Application pack prepared from your profile and this listing.", "success");
      onChanged?.();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not prepare the application.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function confirmSubmitted() {
    setBusy("submit");
    try {
      await api.post(`/api/opportunities/${item.id}/mark-applied`, { confirmed: true });
      setApplied(true);
      setConfirmOpen(false);
      push("Recorded as applied. You confirmed you submitted it on the employer's site.", "success");
      onChanged?.();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not update the tracker.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      push(`${label} copied to clipboard.`, "success");
    } catch {
      push("Clipboard access was blocked by the browser. Select the text and copy manually.", "error");
    }
  }

  async function downloadCoverLetterDocx() {
    if (!prep) return;
    setBusy("docx");
    try {
      const blob = await coverLetterDocxBlob({
        title: item.title,
        company: item.company,
        coverLetter: prep.coverLetter,
        emailSubject: prep.emailDraft.subject,
        emailBody: prep.emailDraft.body,
        resumeSuggestions: prep.resumeSuggestions,
      });
      const slug = `${item.company || "company"}-${item.title}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60);
      triggerBlobDownload(blob, `${slug}-application-pack.docx`);
      push("Downloaded Word (.docx) application pack.", "success");
    } catch {
      push("Could not generate the Word document.", "error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="cp-enter flex flex-col gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-shadow hover:shadow-[0_10px_30px_-20px_rgba(16,24,40,0.35)]">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
            <Badge tone={item.opportunityType === "internship" ? "brand" : "violet"}>{item.opportunityType === "internship" ? "Internship" : "Job"}</Badge>
            {item.remoteType === "remote" ? <Badge tone="success">Remote</Badge> : item.remoteType === "hybrid" ? <Badge tone="warning">Hybrid</Badge> : null}
            <Badge tone={verificationTone(item.verificationStatus)}>{VERIFICATION_LABELS[item.verificationStatus] ?? item.verificationStatus}</Badge>
            {closing !== null && closing >= 0 && closing <= 7 ? <Badge tone="warning">Closes in {closing}d</Badge> : null}
            {expired ? <Badge tone="neutral">Expired</Badge> : null}
          </div>
          <Link href={`/opportunities/${item.id}`} className="block">
            <h3 className="truncate text-[15px] font-semibold tracking-tight text-ink hover:text-brand">{item.title}</h3>
          </Link>
          <p className="mt-0.5 truncate text-[13px] text-slate-600">
            {item.company || "Company not stated"}
            <span className="text-slate-400"> · </span>
            <span className="text-[12px] text-muted">{item.sourceName}</span>
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
            {item.location ? (
              <span className="inline-flex items-center gap-1">
                <MapPin size={12} />
                {item.location}
              </span>
            ) : null}
            {item.salaryText ? <span>{item.salaryText}</span> : null}
            {item.deadline ? (
              <span className="inline-flex items-center gap-1">
                <CalendarClock size={12} />
                Apply by {fmtDate(item.deadline)}
              </span>
            ) : null}
            <span>Posted {fmtRelative(item.postedAt ?? item.firstSeenAt ?? null)}</span>
          </div>
        </div>
        {showMatch && item.matchScore != null ? (
          <div className="flex flex-col items-center gap-1">
            <ScoreRing value={Math.round(item.matchScore)} />
            {item.eligibility ? (
              <span className={cx("text-[11px] font-medium", item.eligibility === "eligible" || item.eligibility === "likely_eligible" ? "text-emerald-600" : item.eligibility === "not_eligible" ? "text-red-600" : "text-amber-600")}>
                {ELIGIBILITY_LABELS[item.eligibility] ?? item.eligibility}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {(item.skillsMatched?.length || item.skillsMissing?.length || item.requiredSkills?.length) ? (
        <div className="flex flex-wrap gap-1.5">
          {(item.skillsMatched ?? []).slice(0, 5).map((s) => (
            <SkillChip key={`m-${s}`} tone="success">
              {s}
            </SkillChip>
          ))}
          {(item.skillsMissing ?? []).slice(0, 4).map((s) => (
            <SkillChip key={`x-${s}`} tone="warning">
              {s}
            </SkillChip>
          ))}
          {item.skillsMatched === undefined && (item.requiredSkills ?? []).slice(0, 6).map((s) => <SkillChip key={s}>{s}</SkillChip>)}
        </div>
      ) : null}

      <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-3">
        {expired ? (
          <span className="text-[12px] text-muted">This listing is closed. It stays in your history for reference.</span>
        ) : applied ? (
          <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-emerald-700">
            <CheckCircle2 size={15} /> Applied — recorded in your tracker
          </span>
        ) : (
          <>
            {applyHref ? (
              <a href={applyHref} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-3.5 py-2 text-[13px] font-medium text-white transition-colors hover:bg-brand-dark">
                <Send size={14} /> Apply on employer site
                <ArrowUpRight size={13} />
              </a>
            ) : (
              <span className="text-[12px] text-muted">Application URL unavailable</span>
            )}
            <Button variant="secondary" size="sm" icon={<FileText size={14} />} loading={busy === "prepare"} onClick={prepare}>
              {prep ? "Application ready" : "Prepare application"}
            </Button>
          </>
        )}
        <Button variant="ghost" size="sm" onClick={toggleSave} loading={busy === "save"} icon={saved ? <BookmarkCheck size={15} className="text-brand" /> : <Bookmark size={15} />}>
          {saved ? "Saved" : "Save"}
        </Button>
        <Link href={`/opportunities/${item.id}`} className="ml-auto text-[12.5px] font-medium text-brand hover:underline">
          View details
        </Link>
      </div>

      <Modal
        open={prepOpen && Boolean(prep)}
        onClose={() => setPrepOpen(false)}
        title={`Application pack — ${item.title}`}
        footer={
          <>
            {prep ? (
              <>
                <Button variant="secondary" size="sm" icon={<Copy size={14} />} onClick={() => copy(prep.coverLetter, "Cover letter")}>
                  Copy cover letter
                </Button>
                <Button variant="secondary" size="sm" icon={<Download size={14} />} loading={busy === "docx"} onClick={downloadCoverLetterDocx}>
                  Download .docx
                </Button>
              </>
            ) : null}
            {applyHref ? (
              <a href={applyHref} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-3 py-1.5 text-[13px] font-medium text-white hover:bg-brand-dark">
                Open application page <ArrowUpRight size={13} />
              </a>
            ) : null}
            <Button variant="secondary" size="sm" onClick={() => setConfirmOpen(true)} icon={<CheckCircle2 size={14} />}>
              I have submitted this
            </Button>
          </>
        }
      >
        {prep ? (
          <div className="space-y-5 text-sm">
            <p className="rounded-xl border border-indigo-100 bg-indigo-50/70 px-3.5 py-3 text-[12.5px] leading-relaxed text-indigo-900">
              <Sparkles size={14} className="mr-1.5 inline" />
              Generated from your profile and this listing&apos;s structured data only. Nothing was submitted automatically — CareerPilot never submits forms or bypasses site controls.
              {prep.engine === "llm" ? ` Phrasing was polished by ${prep.provider}.` : " Drafted deterministically (no LLM configured)."}
            </p>
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <h4 className="text-[13px] font-semibold text-ink">Cover letter</h4>
                <button onClick={() => copy(prep.coverLetter, "Cover letter")} className="text-[12px] font-medium text-brand hover:underline">
                  Copy
                </button>
              </div>
              <pre className="cp-prose cp-scroll max-h-64 overflow-y-auto rounded-xl border border-line bg-surface-2 p-3.5 text-[12.5px] leading-relaxed text-slate-700">{prep.coverLetter}</pre>
            </div>
            <div>
              <h4 className="mb-1.5 text-[13px] font-semibold text-ink">Application email draft</h4>
              <pre className="cp-prose cp-scroll max-h-48 overflow-y-auto rounded-xl border border-line bg-surface-2 p-3.5 text-[12.5px] leading-relaxed text-slate-700">{`Subject: ${prep.emailDraft.subject}\n\n${prep.emailDraft.body}`}</pre>
            </div>
            <div>
              <h4 className="mb-1.5 text-[13px] font-semibold text-ink">Common application question answers</h4>
              <ul className="space-y-2.5">
                {prep.commonAnswers.map((qa) => (
                  <li key={qa.question} className="rounded-xl border border-line p-3">
                    <p className="text-[12.5px] font-medium text-ink">{qa.question}</p>
                    <p className="mt-1 text-[12.5px] leading-relaxed text-slate-600">{qa.answer}</p>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4 className="mb-1.5 text-[13px] font-semibold text-ink">Resume suggestions for this role</h4>
              <ul className="list-disc space-y-1.5 pl-5 text-[12.5px] leading-relaxed text-slate-600">
                {prep.resumeSuggestions.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-[12.5px] leading-relaxed text-amber-900">
              <TriangleAlert size={15} className="mt-0.5 shrink-0" />
              <span>Check every line before you send it. You are responsible for the accuracy of your application.</span>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirm submission"
        width="max-w-lg"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" loading={busy === "submit"} onClick={confirmSubmitted}>
              Yes, I submitted it
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-slate-600">
          Confirm that you completed and submitted this application on the employer&apos;s own site. CareerPilot cannot verify third-party submissions, so this status is recorded as <strong>your confirmation</strong> and stored with a timestamp in
          your tracker.
        </p>
      </Modal>
    </article>
  );
}
