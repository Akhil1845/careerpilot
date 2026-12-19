"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ExternalLink, GraduationCap, ShieldAlert, ShieldCheck, TriangleAlert } from "lucide-react";
import { Badge, Card, CardTitle, ErrorState, PageHeader, Skeleton } from "@/components/ui";
import { OpportunityCard } from "@/components/opportunity-card";
import { fmtDate, fmtRelative, useApi } from "@/lib/client";
import { safeHttpUrl } from "@/lib/url";

type Detail = {
  opportunity: {
    id: number;
    title: string;
    company: string;
    description: string;
    externalUrl: string;
    sourceName: string;
    sourceKey: string;
    location: string | null;
    remoteType: string;
    opportunityType: string;
    employmentType: string | null;
    salaryText: string | null;
    durationText: string | null;
    postedAt: string | null;
    deadline: string | null;
    firstSeenAt: string;
    lastSeenAt: string;
    verificationStatus: string;
    verificationScore: number;
    verificationNotes: { code: string; level: string; message: string }[];
    linkStatus: string | null;
    requiredSkills: string[];
    preferredSkills: string[];
    tags: string[];
    eligibility: string | null;
    degreeRequirement: string | null;
    experienceRequirement: string | null;
    domain: string | null;
  };
  match: {
    score: number;
    breakdown: Record<string, number>;
    weights: { skills: number; experience: number; education: number; keywords: number };
    skillsMatched: string[];
    skillsMissing: string[];
    eligibility: string;
    eligibilityNotes: string[];
    explanation: string;
    fitNotes: string[];
  } | null;
  saved: boolean;
  application: { id: number; status: string; coverLetter: string | null; notes: string | null; appliedAt: string | null } | null;
  applyState: string;
  authorizedSubmission: { available: boolean; reason: string };
  source: { key: string; name: string; homepage: string; status: string; lastSuccessAt: string | null; permittedUseNote: string } | null;
};

export default function OpportunityDetailPage() {
  const params = useParams<{ id: string }>();
  const id = Number(params?.id);
  const { data, error, loading, refetch } = useApi<Detail>(Number.isInteger(id) && id > 0 ? `/api/opportunities/${id}` : null);

  if (loading && !data) {
    return (
      <div>
        <PageHeader title="Opportunity" subtitle="Loading…" />
        <Card><Skeleton lines={6} /></Card>
      </div>
    );
  }
  if (error) return <ErrorState message={error.error} onRetry={refetch} />;
  if (!data) return null;
  const o = data.opportunity;
  const m = data.match;
  const externalHref = safeHttpUrl(o.externalUrl);

  return (
    <div>
      <Link href="/recommended" className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-brand hover:underline">
        <ArrowLeft size={14} /> Back to opportunities
      </Link>

      <OpportunityCard
        item={{
          id: o.id,
          title: o.title,
          company: o.company,
          location: o.location,
          remoteType: o.remoteType,
          opportunityType: o.opportunityType,
          verificationStatus: o.verificationStatus,
          salaryText: o.salaryText,
          deadline: o.deadline,
          postedAt: o.postedAt,
          firstSeenAt: o.firstSeenAt,
          sourceName: o.sourceName,
          externalUrl: o.externalUrl,
          requiredSkills: o.requiredSkills,
          matchScore: m?.score ?? null,
          eligibility: m?.eligibility ?? null,
          skillsMatched: m?.skillsMatched,
          skillsMissing: m?.skillsMissing,
          saved: data.saved,
          applyState: data.applyState,
        }}
        onChanged={refetch}
      />

      <div className="mt-5 grid gap-5 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-5">
          <Card>
            <CardTitle title="Role details" action={externalHref ? <a href={externalHref} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-brand hover:underline">Original listing <ExternalLink size={13} /></a> : undefined} />
            <dl className="grid gap-3 sm:grid-cols-2">
              {[
                ["Type", o.opportunityType === "internship" ? "Internship" : "Job"],
                ["Employment", o.employmentType ?? "Not stated"],
                ["Location", o.location ?? (o.remoteType === "remote" ? "Remote" : "Not stated")],
                ["Work mode", o.remoteType],
                ["Compensation", o.salaryText ?? "Not stated in the listing"],
                ["Duration", o.durationText ?? "Not stated"],
                ["Posted", o.postedAt ? fmtDate(o.postedAt) : "Not stated"],
                ["Application deadline", o.deadline ? fmtDate(o.deadline) : "Not stated"],
                ["Degree requirement", o.degreeRequirement ?? "Not stated"],
                ["Experience requirement", o.experienceRequirement ?? "Not stated"],
                ["Domain", (o.domain ?? "other").replace(/_/g, " ")],
                ["Eligibility text", o.eligibility ? o.eligibility.slice(0, 220) : "Not stated"],
              ].map(([k, v]) => (
                <div key={String(k)}>
                  <dt className="text-[11.5px] font-medium uppercase tracking-wide text-muted">{k}</dt>
                  <dd className="mt-0.5 text-[13px] capitalize leading-relaxed text-slate-700">{String(v)}</dd>
                </div>
              ))}
            </dl>
          </Card>

          <Card>
            <CardTitle title="Description from the source" subtitle={`Provided by ${o.sourceName}. Treated as untrusted text — never rendered as HTML.`} />
            <pre className="cp-prose cp-scroll max-h-[420px] overflow-y-auto whitespace-pre-wrap text-[13px] leading-relaxed text-slate-700">{o.description || "The source did not provide a description for this listing."}</pre>
          </Card>

          <Card>
            <CardTitle title="Verification report" subtitle="Automated checks only. A verified listing does not mean the employer's legal status was independently confirmed." />
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Badge tone={o.verificationStatus === "verified" ? "success" : o.verificationStatus === "suspicious" ? "danger" : o.verificationStatus === "expired" ? "neutral" : "warning"}>{o.verificationStatus.replace(/_/g, " ")}</Badge>
              <span className="text-[12px] text-muted">Score {o.verificationScore}/100 · link probe: {o.linkStatus ?? "not performed"}</span>
            </div>
            <ul className="space-y-2">
              {o.verificationNotes.map((n, i) => (
                <li key={i} className="flex gap-2 rounded-xl border border-line px-3 py-2.5 text-[12.5px] leading-relaxed">
                  {n.level === "critical" ? <ShieldAlert size={15} className="mt-0.5 shrink-0 text-red-600" /> : n.level === "warning" ? <TriangleAlert size={15} className="mt-0.5 shrink-0 text-amber-600" /> : <ShieldCheck size={15} className="mt-0.5 shrink-0 text-emerald-600" />}
                  <span className="text-slate-700">
                    <span className="mr-1.5 font-mono text-[11px] text-muted">{n.code}</span>
                    {n.message}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardTitle title="Why this was recommended" subtitle="Deterministic scoring — an LLM never produces these numbers." />
            {m ? (
              <>
                <p className="text-[13px] leading-relaxed text-slate-700">{m.explanation}</p>
                <div className="mt-4 space-y-2.5">
                  {(["skills", "experience", "education", "keywords"] as const).map((key) => {
                    const max = m.weights[key] || 1;
                    const got = Number(m.breakdown[key] ?? 0);
                    const pct = Math.max(0, Math.min(100, (got / max) * 100));
                    return (
                      <div key={key}>
                        <div className="mb-1 flex items-center justify-between text-[12px] text-muted">
                          <span className="capitalize">{key}</span>
                          <span>
                            {got.toFixed(1)} / {max.toFixed(0)} pts
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-surface-2">
                          <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-4 flex flex-wrap gap-1.5">
                  {m.skillsMatched.map((s) => (
                    <Badge key={s} tone="success">{s}</Badge>
                  ))}
                  {m.skillsMissing.map((s) => (
                    <Badge key={s} tone="warning">{s}</Badge>
                  ))}
                </div>
                <div className="mt-4 rounded-xl border border-line bg-surface-2 px-3.5 py-3">
                  <p className="text-[12.5px] font-medium text-ink">Eligibility: {m.eligibility.replace(/_/g, " ")}</p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[12px] leading-relaxed text-slate-600">
                    {[...m.eligibilityNotes, ...m.fitNotes].map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                </div>
              </>
            ) : (
              <p className="text-[13px] text-muted">No match has been computed for this listing yet. Run a matching refresh from the dashboard.</p>
            )}
            <Link href={`/interview?opportunity=${o.id}`} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-50 px-3.5 py-2 text-[13px] font-medium text-brand hover:bg-indigo-100">
              <GraduationCap size={15} /> Prepare for the interview
            </Link>
          </Card>

          <Card>
            <CardTitle title="Application status" />
            {data.application ? (
              <div className="space-y-2 text-[13px] text-slate-700">
                <p>
                  Status: <Badge tone={data.application.status === "applied" ? "success" : "brand"}>{data.application.status.replace(/_/g, " ")}</Badge>
                </p>
                {data.application.appliedAt ? <p className="text-[12.5px] text-muted">You confirmed submission on {fmtDate(data.application.appliedAt, true)}.</p> : null}
                {data.application.coverLetter ? <p className="text-[12.5px] text-muted">A prepared cover letter is stored with this application.</p> : null}
                <Link href="/applications" className="inline-block text-[12.5px] font-medium text-brand hover:underline">
                  Open Application Tracker
                </Link>
              </div>
            ) : (
              <p className="text-[13px] leading-relaxed text-muted">Not tracked yet. Use &quot;Prepare application&quot; above to generate a pack and add it to your tracker.</p>
            )}
            <p className="mt-3 rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-[12px] leading-relaxed text-muted">{data.authorizedSubmission.reason}</p>
          </Card>

          <Card>
            <CardTitle title="Source" />
            {data.source ? (
              <div className="space-y-1.5 text-[12.5px] leading-relaxed text-slate-600">
                <p className="font-medium text-ink">{data.source.name}</p>
                <p>
                  Status: <span className="font-medium">{data.source.status}</span> · last success {fmtRelative(data.source.lastSuccessAt)}
                </p>
                <p>Source key: <span className="font-mono text-[11.5px]">{data.source.key}</span></p>
                <p className="text-muted">{data.source.permittedUseNote}</p>
                {externalHref ? (
                  <a href={externalHref} target="_blank" rel="noopener noreferrer nofollow" className="inline-block pt-1 font-medium text-brand hover:underline">
                    Open the original posting
                  </a>
                ) : null}
              </div>
            ) : (
              <p className="text-[13px] text-muted">Source metadata is unavailable.</p>
            )}
            <p className="mt-3 text-[12px] text-muted">First seen {fmtDate(o.firstSeenAt, true)} · last confirmed in a feed {fmtRelative(o.lastSeenAt)}.</p>
          </Card>
        </div>
      </div>
    </div>
  );
}
