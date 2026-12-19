"use client";

import { useState } from "react";
import { CalendarRange, ExternalLink, Flag } from "lucide-react";
import { Badge, Button, Card, CardTitle, PageHeader, Select, Skeleton, useToast } from "@/components/ui";
import { api, cx } from "@/lib/client";

type Roadmap = {
  targetRole: { key: string; title: string } | null;
  totalDays: number;
  gapCount: number;
  phases: { window: string; focus: string; skills: { skill: string; why: string; resources: { label: string; url: string }[] }[]; deliverable: string }[];
  milestones: string[];
  projects: { title: string; description: string; stack: string }[];
  engine: string;
  notes: string[];
  generatedAt: string;
};

export default function RoadmapPage() {
  const { push } = useToast();
  const [days, setDays] = useState<30 | 60 | 90>(30);
  const [roadmap, setRoadmap] = useState<Roadmap | null>(null);
  const [busy, setBusy] = useState(false);

  async function generate(nextDays: 30 | 60 | 90 = days) {
    setBusy(true);
    try {
      const res = await api.post<{ roadmap: Roadmap }>("/api/ai/roadmap", { days: nextDays });
      setRoadmap(res.roadmap);
      push(`Generated a ${nextDays}-day roadmap${res.roadmap.targetRole ? ` for ${res.roadmap.targetRole.title}` : ""}.`, "success");
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not generate the roadmap.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Learning Roadmap"
        subtitle="A phased plan built from the role requirement list and your missing skills. Every resource link is a real documentation or learning URL."
        actions={
          <>
            <Select
              value={days}
              onChange={(e) => {
                const next = Number(e.target.value) as 30 | 60 | 90;
                setDays(next);
                if (roadmap) void generate(next);
              }}
              className="w-auto"
              aria-label="Plan length"
            >
              <option value={30}>30 days</option>
              <option value={60}>60 days</option>
              <option value={90}>90 days</option>
            </Select>
            <Button loading={busy} onClick={() => generate()} icon={<CalendarRange size={16} />}>
              {roadmap ? "Regenerate" : "Generate roadmap"}
            </Button>
          </>
        }
      />

      {!roadmap && !busy ? (
        <Card>
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-indigo-50 text-brand">
              <CalendarRange size={20} />
            </span>
            <h2 className="text-sm font-semibold text-ink">No roadmap generated yet</h2>
            <p className="max-w-lg text-[13px] leading-relaxed text-muted">
              Set a target role in your profile (or use the Skill Gap Analyzer first), then generate a plan. The weeks are ordered by the importance of each missing skill.
            </p>
            <Button loading={busy} onClick={() => generate()} icon={<CalendarRange size={16} />}>
              Generate roadmap
            </Button>
          </div>
        </Card>
      ) : null}

      {busy && !roadmap ? <Card><Skeleton lines={8} /></Card> : null}

      {roadmap ? (
        <div className="space-y-5">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold text-ink">{roadmap.targetRole ? `Plan for ${roadmap.targetRole.title}` : "General plan"}</h2>
                <p className="mt-1 text-[13px] text-muted">
                  {roadmap.totalDays} days · {roadmap.phases.length} phase(s) · {roadmap.gapCount} gap(s) addressed · engine: {roadmap.engine}
                </p>
              </div>
              <Badge tone="brand">generated {new Date(roadmap.generatedAt).toLocaleDateString()}</Badge>
            </div>
            <ul className="mt-3 space-y-1.5">
              {roadmap.notes.map((n) => (
                <li key={n} className="text-[12px] leading-relaxed text-muted">
                  {n}
                </li>
              ))}
            </ul>
          </Card>

          <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
            <div className="space-y-4">
              {roadmap.phases.map((phase, i) => (
                <Card key={phase.window} className={cx(i === 0 && "border-indigo-200")}>
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-brand">{phase.window}</span>
                      <h3 className="mt-1 text-[14px] font-semibold text-ink">{phase.focus}</h3>
                    </div>
                  </div>
                  {phase.skills.length > 0 ? (
                    <ul className="space-y-2.5">
                      {phase.skills.map((s) => (
                        <li key={s.skill} className="rounded-xl border border-line px-3.5 py-3">
                          <p className="text-[13px] font-medium text-ink">{s.skill}</p>
                          <p className="mt-1 text-[12.5px] leading-relaxed text-slate-600">{s.why}</p>
                          <div className="mt-2 flex flex-wrap gap-2">
                            {s.resources.map((r) => (
                              <a key={r.url} href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 rounded-lg bg-surface-2 px-2.5 py-1 text-[12px] font-medium text-brand hover:bg-indigo-50">
                                {r.label} <ExternalLink size={11} />
                              </a>
                            ))}
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <p className="mt-3 rounded-xl bg-surface-2 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-slate-600">
                    <strong className="font-medium text-ink">Deliverable:</strong> {phase.deliverable}
                  </p>
                </Card>
              ))}
            </div>

            <div className="space-y-5">
              <Card>
                <CardTitle title="Milestones" subtitle="Habits that make the plan stick." />
                <ul className="space-y-2">
                  {roadmap.milestones.map((m) => (
                    <li key={m} className="flex gap-2 text-[12.5px] leading-relaxed text-slate-600">
                      <Flag size={14} className="mt-0.5 shrink-0 text-brand" /> {m}
                    </li>
                  ))}
                </ul>
              </Card>
              <Card>
                <CardTitle title="Portfolio projects" subtitle="Evidence beats keyword lists." />
                <ul className="space-y-2.5">
                  {roadmap.projects.map((p) => (
                    <li key={p.title} className="rounded-xl border border-line px-3.5 py-3">
                      <p className="text-[13px] font-medium text-ink">{p.title}</p>
                      <p className="mt-1 text-[12.5px] leading-relaxed text-slate-600">{p.description}</p>
                      <p className="mt-1.5 text-[12px] text-muted">Stack: {p.stack}</p>
                    </li>
                  ))}
                  {roadmap.projects.length === 0 ? <li className="text-[13px] text-muted">Set a target role to get project suggestions.</li> : null}
                </ul>
              </Card>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
