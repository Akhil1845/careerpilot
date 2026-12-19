"use client";

import Link from "next/link";
import { useState } from "react";
import { BookOpen, ExternalLink, Target } from "lucide-react";
import { Badge, Button, Card, CardTitle, ErrorState, PageHeader, ScoreRing, Select, Skeleton, useToast } from "@/components/ui";
import { api, useApi } from "@/lib/client";

type Report = {
  targetRole: { key: string; title: string; summary: string } | null;
  targetRoleSource: string;
  detectedSkills: string[];
  matchedSkills: string[];
  gaps: { skill: string; importance: string; category: string; resources: { label: string; url: string }[] }[];
  readiness: number;
  roleFits: { key: string; title: string; score: number; matched: string[]; missing: string[] }[];
  recommendations: { projects: { title: string; description: string; stack: string }[]; certifications: { name: string; url: string; why: string }[] };
  engine: string;
  provider: string;
  generatedAt: string;
  advice?: string[];
};

const ROLES = ["Java Backend Developer", "Full Stack Developer (JavaScript)", "Frontend Developer", "Python Backend / AI Engineer", "Data Analyst", "Machine Learning Engineer", "Mobile App Developer", "DevOps / Cloud Engineer", "QA Automation Engineer", "Cybersecurity Analyst"];

export default function SkillsPage() {
  const { push } = useToast();
  const { data, error, loading, refetch } = useApi<{ report: Report }>("/api/ai/skills/analyze");
  const [report, setReport] = useState<Report | null>(null);
  const [role, setRole] = useState("");
  const [busy, setBusy] = useState(false);

  const current = report ?? data?.report ?? null;

  async function analyse() {
    setBusy(true);
    try {
      const res = await api.post<{ report: Report }>("/api/ai/skills/analyze", role ? { targetRole: role } : {});
      setReport(res.report);
      push(`Analysed against ${res.report.targetRole?.title ?? "your profile"}.`, "success");
    } catch (e) {
      push(e instanceof Error ? e.message : "Analysis failed.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Skill Gap Analyzer"
        subtitle="Your profile's skills are compared with the requirement list of a role profile. Everything is deterministic: no model decides which skills you are missing."
        actions={
          <Button loading={busy} onClick={analyse} icon={<Target size={16} />}>
            {role ? "Analyse for selected role" : "Re-run analysis"}
          </Button>
        }
      />

      {error ? <ErrorState message={error.error} onRetry={refetch} /> : null}
      {loading && !current ? <Card><Skeleton lines={6} /></Card> : null}

      {current ? (
        <div className="space-y-5">
          <Card>
            <div className="flex flex-wrap items-center gap-5">
              <ScoreRing value={current.readiness} size={80} />
              <div className="min-w-[220px] flex-1">
                <h2 className="text-[15px] font-semibold text-ink">{current.targetRole ? current.targetRole.title : "No target role set"}</h2>
                <p className="mt-1 text-[13px] leading-relaxed text-slate-600">{current.targetRole?.summary ?? "Set a target role in your profile so the analyzer knows which requirement list to compare against."}</p>
                <p className="mt-1 text-[12px] text-muted">
                  {current.gaps.length} gap(s) · {current.detectedSkills.length} skills detected · role source: {current.targetRoleSource}
                </p>
              </div>
              <div className="w-full sm:w-64">
                <label className="mb-1.5 block text-[12.5px] font-medium text-ink" htmlFor="role-select">
                  Compare against a role
                </label>
                <Select id="role-select" value={role} onChange={(e) => setRole(e.target.value)}>
                  <option value="">Use my profile target role</option>
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            {current.advice && current.advice.length > 0 ? (
              <ul className="mt-4 space-y-1.5 rounded-xl border border-indigo-100 bg-indigo-50/60 px-4 py-3 text-[12.5px] leading-relaxed text-indigo-900">
                {current.advice.map((a) => (
                  <li key={a}>• {a}</li>
                ))}
              </ul>
            ) : null}
          </Card>

          <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
            <Card>
              <CardTitle title="Missing skills" subtitle="Ordered by importance. Resource links point to official documentation or established free material." />
              {current.gaps.length === 0 ? (
                <p className="text-[13px] text-muted">No gaps detected against this role&apos;s requirement list.</p>
              ) : (
                <ul className="space-y-2.5">
                  {current.gaps.map((g) => (
                    <li key={g.skill} className="rounded-xl border border-line px-3.5 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[13.5px] font-medium text-ink">{g.skill}</span>
                        <Badge tone={g.importance === "critical" ? "danger" : "warning"}>{g.importance}</Badge>
                      </div>
                      <p className="mt-0.5 text-[12px] text-muted">{g.category}</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {g.resources.map((r) => (
                          <a key={r.url} href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 rounded-lg bg-surface-2 px-2.5 py-1 text-[12px] font-medium text-brand hover:bg-indigo-50">
                            <BookOpen size={12} /> {r.label} <ExternalLink size={11} />
                          </a>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <div className="space-y-5">
              <Card>
                <CardTitle title="Matched skills" subtitle="Already evidenced in your profile." />
                <div className="flex flex-wrap gap-1.5">
                  {current.matchedSkills.length === 0 ? <span className="text-[13px] text-muted">None yet.</span> : current.matchedSkills.map((s) => <Badge key={s} tone="success">{s}</Badge>)}
                </div>
              </Card>

              <Card>
                <CardTitle title="Role fit ranking" subtitle="Coverage of each role's requirement list." />
                <ul className="space-y-2">
                  {current.roleFits.map((r) => (
                    <li key={r.key} className="flex items-center gap-3">
                      <div className="w-9 shrink-0 text-right text-[12.5px] font-semibold text-ink">{r.score}%</div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12.5px] font-medium text-ink">{r.title}</p>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
                          <div className="h-full rounded-full bg-brand-soft" style={{ width: `${r.score}%` }} />
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <CardTitle title="Recommended projects" subtitle="Build evidence for the gaps instead of only listing keywords." />
              <ul className="space-y-2.5">
                {current.recommendations.projects.map((p) => (
                  <li key={p.title} className="rounded-xl border border-line px-3.5 py-3">
                    <p className="text-[13px] font-medium text-ink">{p.title}</p>
                    <p className="mt-1 text-[12.5px] leading-relaxed text-slate-600">{p.description}</p>
                    <p className="mt-1.5 text-[12px] text-muted">Stack: {p.stack}</p>
                  </li>
                ))}
                {current.recommendations.projects.length === 0 ? <li className="text-[13px] text-muted">No project suggestions for this role yet.</li> : null}
              </ul>
            </Card>
            <Card>
              <CardTitle title="Certifications worth considering" subtitle="Official pages only — verify cost and relevance yourself." />
              <ul className="space-y-2.5">
                {current.recommendations.certifications.map((c) => (
                  <li key={c.name} className="rounded-xl border border-line px-3.5 py-3">
                    <a href={c.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-brand hover:underline">
                      {c.name} <ExternalLink size={12} />
                    </a>
                    <p className="mt-1 text-[12.5px] leading-relaxed text-slate-600">{c.why}</p>
                  </li>
                ))}
              </ul>
              <Link href="/roadmap" className="mt-4 inline-block rounded-xl bg-indigo-50 px-3.5 py-2 text-[13px] font-medium text-brand hover:bg-indigo-100">
                Generate a 30-day roadmap
              </Link>
            </Card>
          </div>
        </div>
      ) : null}
    </div>
  );
}
