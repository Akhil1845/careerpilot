"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ExternalLink, GraduationCap, MessageSquare } from "lucide-react";
import { Badge, Button, Card, CardTitle, EmptyState, ErrorState, PageHeader, Select, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/client";

type Prep = {
  technical: { skill: string; questions: string[]; resources: { label: string; url: string }[] }[];
  behavioural: string[];
  processNotes: string[];
  questionsForEmployer: string[];
  engine: string;
  generatedAt: string;
};
type InterviewResponse = { opportunity: { id: number; title: string; company: string }; prep: Prep };
type Recs = { items: { id: number; title: string; company: string; matchScore: number | null }[] };

function InterviewContent() {
  const params = useSearchParams();
  const router = useRouter();
  const initialId = params.get("opportunity");
  const [oppId, setOppId] = useState(initialId ?? "");
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const { data, error, loading, refetch } = useApi<InterviewResponse>(oppId ? `/api/ai/interview?opportunity=${oppId}` : "/api/ai/interview");
  const { data: recs } = useApi<Recs>("/api/opportunities/recommendations?limit=25");

  const options = recs?.items ?? [];

  return (
    <div>
      <PageHeader
        title="Interview Preparation"
        subtitle="Question banks are tied to the skills listed in the opportunity. They are curated technical questions, not model-generated filler."
        actions={
          <Select
            value={oppId}
            onChange={(e) => {
              setOppId(e.target.value);
              router.replace(e.target.value ? `/interview?opportunity=${e.target.value}` : "/interview");
            }}
            className="w-auto max-w-[320px]"
            aria-label="Choose opportunity"
          >
            <option value="">Use my best match</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.title}
                {o.company ? ` · ${o.company}` : ""}
                {o.matchScore != null ? ` (${Math.round(o.matchScore)}%)` : ""}
              </option>
            ))}
          </Select>
        }
      />

      {error ? (
        error.error.includes("No opportunity") ? (
          <EmptyState
            icon={<GraduationCap size={18} />}
            title="No opportunity selected"
            message="Run discovery so the matching agent can rank listings, then pick one here to see the question bank for its skills."
            action={
              <Link href="/recommended" className="rounded-xl bg-brand px-4 py-2 text-[13px] font-medium text-white hover:bg-brand-dark">
                Open recommendations
              </Link>
            }
          />
        ) : (
          <ErrorState message={error.error} onRetry={refetch} />
        )
      ) : null}

      {loading && !data ? <Card><Skeleton lines={6} /></Card> : null}

      {data ? (
        <div className="space-y-5">
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[12px] font-medium uppercase tracking-wide text-muted">Preparing for</p>
                <h2 className="mt-0.5 text-[16px] font-semibold tracking-tight text-ink">{data.opportunity.title}</h2>
                <p className="text-[13px] text-slate-600">{data.opportunity.company || "Company not stated"}</p>
              </div>
              <Link href={`/opportunities/${data.opportunity.id}`} className="rounded-xl border border-line bg-white px-3.5 py-2 text-[12.5px] font-medium text-ink hover:bg-surface-2">
                Open opportunity
              </Link>
            </div>
            <ul className="mt-4 space-y-1.5 rounded-xl border border-line bg-surface-2 px-3.5 py-3">
              {data.prep.processNotes.map((n) => (
                <li key={n} className="text-[12.5px] leading-relaxed text-slate-600">
                  {n}
                </li>
              ))}
            </ul>
          </Card>

          <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
            <Card>
              <CardTitle title="Technical question bank" subtitle="Click a skill to reveal its questions and documentation links." />
              {data.prep.technical.length === 0 ? (
                <p className="text-[13px] text-muted">This listing does not name specific skills, so no targeted question bank could be selected. Use the behavioural questions and the general fundamentals listed in the Skill Gap Analyzer.</p>
              ) : (
                <ul className="space-y-2.5">
                  {data.prep.technical.map((t) => {
                    const isOpen = open[t.skill] ?? true;
                    return (
                      <li key={t.skill} className="rounded-xl border border-line">
                        <button onClick={() => setOpen((o) => ({ ...o, [t.skill]: !isOpen }))} className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left">
                          <span className="text-[13.5px] font-medium text-ink">{t.skill}</span>
                          <Badge tone="brand">{t.questions.length} questions</Badge>
                        </button>
                        {isOpen ? (
                          <div className="border-t border-line px-3.5 py-3">
                            <ol className="list-decimal space-y-2 pl-4">
                              {t.questions.map((q) => (
                                <li key={q} className="text-[13px] leading-relaxed text-slate-700">
                                  {q}
                                </li>
                              ))}
                            </ol>
                            {t.resources.length > 0 ? (
                              <div className="mt-2.5 flex flex-wrap gap-2">
                                {t.resources.map((r) => (
                                  <a key={r.url} href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 rounded-lg bg-surface-2 px-2.5 py-1 text-[12px] font-medium text-brand hover:bg-indigo-50">
                                    {r.label} <ExternalLink size={11} />
                                  </a>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>

            <div className="space-y-5">
              <Card>
                <CardTitle title="Behavioural questions" action={<MessageSquare size={16} className="text-slate-400" />} />
                <ol className="list-decimal space-y-2 pl-4">
                  {data.prep.behavioural.map((q) => (
                    <li key={q} className="text-[13px] leading-relaxed text-slate-700">
                      {q}
                    </li>
                  ))}
                </ol>
              </Card>
              <Card>
                <CardTitle title="Questions to ask the employer" />
                <ul className="list-disc space-y-2 pl-4">
                  {data.prep.questionsForEmployer.map((q) => (
                    <li key={q} className="text-[13px] leading-relaxed text-slate-700">
                      {q}
                    </li>
                  ))}
                </ul>
              </Card>
              <Card>
                <CardTitle title="Prepare your application" />
                <p className="text-[13px] leading-relaxed text-slate-600">
                  Generate a tailored cover letter first — the same profile facts are then fresh in your mind for the interview.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link href={`/opportunities/${data.opportunity.id}`} className="rounded-xl bg-brand px-3.5 py-2 text-[12.5px] font-medium text-white hover:bg-brand-dark">
                    Open application pack
                  </Link>
                  <Button variant="secondary" size="sm" onClick={refetch}>
                    Refresh
                  </Button>
                </div>
              </Card>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function InterviewPage() {
  return (
    <Suspense fallback={<Card><Skeleton lines={6} /></Card>}>
      <InterviewContent />
    </Suspense>
  );
}
