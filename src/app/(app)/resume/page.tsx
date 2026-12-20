"use client";

import { useRef, useState } from "react";
import { CheckCircle2, Download, FileText, Sparkles, Trash2, Upload } from "lucide-react";
import { Badge, Button, Card, CardTitle, EmptyState, Field, PageHeader, ScoreRing, Skeleton, Textarea, useToast } from "@/components/ui";
import { api, fmtDate, useApi } from "@/lib/client";
import { resumeDocxBlob, triggerBlobDownload } from "@/lib/export-doc";

type Analysis = {
  engine: string;
  provider: string;
  score: number;
  atsScore: number;
  wordCount: number;
  contact: { email: string | null; phone: string | null; github: string | null; linkedin: string | null; leetcode: string | null; portfolio: string | null };
  skills: { technical: string[]; soft: string[]; byCategory: Record<string, string[]> };
  education: { degree: string | null; branch: string | null; college: string | null; graduationYear: number | null; cgpa: number | null };
  experience: { role: string; company: string; period: string | null }[];
  projects: { title: string; description: string; technologies: string[] }[];
  certifications: { name: string; issuer: string | null }[];
  achievements: string[];
  sectionsFound: string[];
  missingInformation: string[];
  suggestions: { area: string; priority: string; message: string }[];
  ats: { passes: string[]; issues: string[] };
  roleSuitability: { role: string; score: number; matched: string[]; missing: string[] }[];
  improvements: string[];
  notes: string[];
  analyzedAt: string;
};
type ResumeResponse = {
  active: { id: number; filename: string; score: number; analysis: Analysis; createdAt: string; extractedText?: string } | null;
  history: { id: number; filename: string; score: number; isActive: boolean; createdAt: string }[];
};

export default function ResumePage() {
  const { push } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const { data, loading, refetch } = useApi<ResumeResponse>("/api/students/resume");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [resumeId, setResumeId] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [paste, setPaste] = useState("");
  const [apply, setApply] = useState({ skills: true, education: true, projects: true, certifications: true, experience: true, links: true });

  const current = analysis ?? data?.active?.analysis ?? null;
  const currentId = resumeId ?? data?.active?.id ?? null;

  async function uploadFile(file: File) {
    setBusy("upload");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await api.upload<{ resume: { id: number }; analysis: Analysis; ocrUsed?: boolean }>("/api/students/resume", form);
      setAnalysis(res.analysis);
      setResumeId(res.resume.id);
      push(
        `Resume analysed${res.ocrUsed ? " via OCR" : ""}: ${res.analysis.score}/100 (ATS ${res.analysis.atsScore}/100).`,
        "success",
      );
      refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "Upload failed.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function analyzePasted() {
    if (paste.trim().length < 120) {
      push("Paste at least a few lines of resume text (120+ characters).", "error");
      return;
    }
    setBusy("paste");
    try {
      const res = await api.post<{ resume: { id: number }; analysis: Analysis }>("/api/students/resume", { text: paste, filename: "pasted-resume.txt" });
      setAnalysis(res.analysis);
      setResumeId(res.resume.id);
      setPaste("");
      push("Pasted resume analysed.", "success");
      refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "Analysis failed.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function applyToProfile() {
    if (!current) return;
    setBusy("apply");
    try {
      const res = await api.post<{ profile?: { completion?: number }; matchesUpdated?: number; requiredCompletion?: number; discoveryUnlocked?: boolean }>("/api/students/resume/apply", {
        resumeId: currentId ?? undefined,
        ...(apply.skills ? { technicalSkills: current.skills.technical, softSkills: current.skills.soft } : {}),
        ...(apply.education ? { education: current.education } : {}),
        ...(apply.projects ? { projects: current.projects } : {}),
        ...(apply.certifications ? { certifications: current.certifications.map((c) => ({ name: c.name, issuer: c.issuer })) } : {}),
        ...(apply.experience ? { experience: current.experience.map((e) => ({ company: e.company || "Not stated", role: e.role, period: e.period })) } : {}),
        ...(apply.links ? { githubUrl: current.contact.github, linkedinUrl: current.contact.linkedin, leetcodeUrl: current.contact.leetcode } : {}),
      });
      const completion = res.profile?.completion ?? 0;
      const minReq = res.requiredCompletion ?? 50;
      const unlocked = res.discoveryUnlocked ?? completion >= minReq;
      push(
        unlocked
          ? `Resume applied (${completion}% complete · job discovery unlocked)${typeof res.matchesUpdated === "number" ? ` · ${res.matchesUpdated} match(es) updated` : ""}.`
          : `Resume applied (${completion}% complete). Complete your profile to at least ${minReq}% to unlock job discovery.`,
        "success",
      );
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not apply to profile.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function activateResume(id: number) {
    setBusy(`activate-${id}`);
    try {
      const res = await api.post<{ active: { id: number; analysis: Analysis } }>(`/api/students/resume/${id}/activate`, {});
      setAnalysis(res.active.analysis);
      setResumeId(res.active.id);
      push("Switched active resume and loaded its analysis.", "success");
      refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not switch active resume.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function deleteResume(id: number) {
    setBusy(`delete-${id}`);
    try {
      await api.del(`/api/students/resume/${id}`);
      if (currentId === id) {
        setAnalysis(null);
        setResumeId(null);
      }
      push("Resume deleted.", "info");
      refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not delete resume.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function downloadDocx() {
    if (!current) return;
    setBusy("docx");
    try {
      const blob = await resumeDocxBlob({
        filename: data?.active?.filename ?? "resume",
        score: current.score,
        atsScore: current.atsScore,
        contact: current.contact,
        skills: { technical: current.skills.technical, soft: current.skills.soft },
        education: current.education,
        experience: current.experience,
        projects: current.projects,
        certifications: current.certifications,
        achievements: current.achievements,
      });
      triggerBlobDownload(blob, "careerpilot-resume-summary.docx");
      push("Downloaded structured ATS resume (.docx).", "success");
    } catch {
      push("Could not build the .docx file.", "error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <PageHeader title="Resume Manager" subtitle="Upload a PDF or DOCX (max 5 MB). The analysis agent extracts only what appears in your file — review everything before it touches your profile." />

      <div className="grid gap-5 lg:grid-cols-[1fr_1.4fr]">
        <div className="space-y-5">
          <Card>
            <CardTitle title="Upload resume" subtitle="PDF or DOCX (supports automatic OCR for scanned image PDFs)." />
            <input ref={fileRef} type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="hidden" onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void uploadFile(f);
            }} />
            <Button className="w-full" loading={busy === "upload"} icon={<Upload size={16} />} onClick={() => fileRef.current?.click()}>
              Choose file &amp; analyse
            </Button>
            <p className="mt-3 text-[12px] leading-relaxed text-muted">Files are parsed in memory on the server and stored with your account only. Legacy .doc files are rejected.</p>
          </Card>

          <Card>
            <CardTitle title="Or paste your resume text" subtitle="Useful if you keep your resume in a document you cannot export right now." />
            <Field label="Resume text">
              <Textarea value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Paste the full text of your resume…" className="min-h-[140px]" />
            </Field>
            <Button className="mt-3" variant="secondary" loading={busy === "paste"} icon={<Sparkles size={15} />} onClick={analyzePasted}>
              Analyse pasted text
            </Button>
          </Card>

          <Card>
            <CardTitle title="Resume history" subtitle="Newest first. Only the active resume drives profile extraction." />
            {loading && !data ? <Skeleton lines={3} /> : null}
            {(data?.history ?? []).length === 0 ? (
              <p className="text-[13px] text-muted">No resumes uploaded yet.</p>
            ) : (
              <ul className="space-y-2">
                {(data?.history ?? []).map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-[12.5px]">
                    <span className="min-w-0 flex-1 truncate">
                      <FileText size={13} className="mr-1.5 inline text-slate-400" />
                      {r.filename}
                      <span className="ml-1.5 text-muted">· {fmtDate(r.createdAt)}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <Badge tone={r.isActive ? "success" : "neutral"}>{r.score}/100</Badge>
                      {!r.isActive ? (
                        <Button size="sm" variant="ghost" loading={busy === `activate-${r.id}`} onClick={() => activateResume(r.id)}>
                          Set active
                        </Button>
                      ) : null}
                      <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} aria-label={`Delete ${r.filename}`} loading={busy === `delete-${r.id}`} onClick={() => deleteResume(r.id)} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-5">
          {!current ? (
            <EmptyState icon={<FileText size={18} />} title="No analysis yet" message="Upload a resume or paste its text and the Resume Analysis Agent will extract skills, education, projects, experience and certifications, then score ATS readiness." />
          ) : (
            <>
              <Card>
                <div className="flex flex-wrap items-center gap-5">
                  <div className="flex items-center gap-3">
                    <ScoreRing value={current.score} size={70} />
                    <div>
                      <p className="text-[13px] font-semibold text-ink">Resume score</p>
                      <p className="text-[12px] text-muted">{current.wordCount} words</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <ScoreRing value={current.atsScore} size={70} />
                    <div>
                      <p className="text-[13px] font-semibold text-ink">ATS readiness</p>
                      <p className="text-[12px] text-muted">parsability checklist</p>
                    </div>
                  </div>
                  <div className="ml-auto flex flex-col items-end gap-1.5 text-right">
                    <Badge tone={current.engine === "llm" ? "violet" : "brand"}>{current.engine === "llm" ? `LLM: ${current.provider}` : "deterministic engine"}</Badge>
                    <p className="text-[11.5px] text-muted">Analysed {fmtDate(current.analyzedAt, true)}</p>
                    <Button size="sm" variant="secondary" icon={<Download size={13} />} loading={busy === "docx"} onClick={downloadDocx}>
                      Export .docx
                    </Button>
                  </div>
                </div>
                <ul className="mt-4 space-y-1.5">
                  {current.notes.map((n) => (
                    <li key={n} className="text-[12px] leading-relaxed text-muted">
                      {n}
                    </li>
                  ))}
                </ul>
              </Card>

              <Card>
                <CardTitle title="What the agent extracted" subtitle="Review each section. Only ticked sections are copied into your profile." />
                <div className="space-y-4">
                  <div>
                    <h4 className="mb-1.5 text-[13px] font-medium text-ink">Contact</h4>
                    <p className="text-[12.5px] leading-relaxed text-slate-600">
                      {[current.contact.email, current.contact.phone, current.contact.github, current.contact.linkedin, current.contact.leetcode, current.contact.portfolio].filter(Boolean).join(" · ") || "No contact details detected."}
                    </p>
                  </div>

                  <div className="rounded-xl border border-line p-3.5">
                    <label className="mb-2 flex items-center gap-2 text-[13px] font-medium text-ink">
                      <input type="checkbox" checked={apply.skills} onChange={(e) => setApply((a) => ({ ...a, skills: e.target.checked }))} className="h-4 w-4 accent-indigo-600" />
                      Technical skills ({current.skills.technical.length})
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {current.skills.technical.length === 0 ? <span className="text-[12.5px] text-muted">None detected.</span> : current.skills.technical.map((s) => <Badge key={s} tone="brand">{s}</Badge>)}
                      {current.skills.soft.map((s) => (
                        <Badge key={s} tone="violet">{s}</Badge>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl border border-line p-3.5">
                    <label className="mb-2 flex items-center gap-2 text-[13px] font-medium text-ink">
                      <input type="checkbox" checked={apply.education} onChange={(e) => setApply((a) => ({ ...a, education: e.target.checked }))} className="h-4 w-4 accent-indigo-600" />
                      Education
                    </label>
                    <p className="text-[12.5px] leading-relaxed text-slate-600">
                      {[current.education.degree, current.education.branch, current.education.college, current.education.graduationYear, current.education.cgpa ? `CGPA ${current.education.cgpa}` : null].filter(Boolean).join(" · ") || "Nothing detected. Existing profile values are kept."}
                    </p>
                  </div>

                  <div className="rounded-xl border border-line p-3.5">
                    <label className="mb-2 flex items-center gap-2 text-[13px] font-medium text-ink">
                      <input type="checkbox" checked={apply.projects} onChange={(e) => setApply((a) => ({ ...a, projects: e.target.checked }))} className="h-4 w-4 accent-indigo-600" />
                      Projects ({current.projects.length})
                    </label>
                    <ul className="space-y-1.5">
                      {current.projects.length === 0 ? <li className="text-[12.5px] text-muted">None detected.</li> : current.projects.map((p, i) => (
                        <li key={i} className="text-[12.5px] leading-relaxed text-slate-600">
                          <span className="font-medium text-ink">{p.title}</span> — {p.description?.slice(0, 160) || "no description in the resume"}
                          {p.technologies.length > 0 ? <span className="text-muted"> · {p.technologies.join(", ")}</span> : null}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl border border-line p-3.5">
                    <label className="mb-2 flex items-center gap-2 text-[13px] font-medium text-ink">
                      <input type="checkbox" checked={apply.experience} onChange={(e) => setApply((a) => ({ ...a, experience: e.target.checked }))} className="h-4 w-4 accent-indigo-600" />
                      Experience ({current.experience.length})
                    </label>
                    <ul className="space-y-1.5">
                      {current.experience.length === 0 ? <li className="text-[12.5px] text-muted">None detected.</li> : current.experience.map((x, i) => (
                        <li key={i} className="text-[12.5px] text-slate-600">
                          <span className="font-medium text-ink">{x.role}</span>
                          {x.company ? ` · ${x.company}` : ""}
                          {x.period ? ` · ${x.period}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl border border-line p-3.5">
                    <label className="mb-2 flex items-center gap-2 text-[13px] font-medium text-ink">
                      <input type="checkbox" checked={apply.certifications} onChange={(e) => setApply((a) => ({ ...a, certifications: e.target.checked }))} className="h-4 w-4 accent-indigo-600" />
                      Certifications ({current.certifications.length})
                    </label>
                    <ul className="space-y-1">
                      {current.certifications.length === 0 ? <li className="text-[12.5px] text-muted">None detected.</li> : current.certifications.map((c, i) => (
                        <li key={i} className="text-[12.5px] text-slate-600">
                          {c.name}
                          {c.issuer ? ` · ${c.issuer}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl border border-line p-3.5">
                    <label className="flex items-center gap-2 text-[13px] font-medium text-ink">
                      <input type="checkbox" checked={apply.links} onChange={(e) => setApply((a) => ({ ...a, links: e.target.checked }))} className="h-4 w-4 accent-indigo-600" />
                      Profile links (only filled where your profile is empty)
                    </label>
                  </div>

                  <Button loading={busy === "apply"} onClick={applyToProfile} icon={<CheckCircle2 size={16} />}>
                    Apply selected sections to my profile
                  </Button>
                </div>
              </Card>

              <div className="grid gap-5 lg:grid-cols-2">
                <Card>
                  <CardTitle title="ATS checklist" />
                  <ul className="space-y-1.5">
                    {current.ats.passes.map((p) => (
                      <li key={p} className="flex gap-2 text-[12.5px] leading-relaxed text-emerald-700">
                        <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> {p}
                      </li>
                    ))}
                    {current.ats.issues.map((p) => (
                      <li key={p} className="flex gap-2 text-[12.5px] leading-relaxed text-amber-800">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" /> {p}
                      </li>
                    ))}
                  </ul>
                </Card>

                <Card>
                  <CardTitle title="Improvement suggestions" subtitle={current.missingInformation.length ? `Not found in the file: ${current.missingInformation.join(", ")}` : "No missing sections detected."} />
                  <ul className="space-y-2">
                    {current.suggestions.map((s, i) => (
                      <li key={i} className="rounded-xl border border-line px-3 py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12.5px] font-medium text-ink">{s.area}</span>
                          <Badge tone={s.priority === "high" ? "danger" : s.priority === "medium" ? "warning" : "neutral"}>{s.priority}</Badge>
                        </div>
                        <p className="mt-1 text-[12.5px] leading-relaxed text-slate-600">{s.message}</p>
                      </li>
                    ))}
                    {current.improvements
                      .filter((imp) => !current.suggestions.some((s) => s.message === imp))
                      .map((imp) => (
                        <li key={imp} className="rounded-xl border border-indigo-100 bg-indigo-50/60 px-3 py-2.5 text-[12.5px] leading-relaxed text-indigo-900">
                          {imp}
                        </li>
                      ))}
                  </ul>
                </Card>
              </div>

              <Card>
                <CardTitle title="Role suitability" subtitle="Coverage of each role's requirement list, computed from the skills detected in your resume." />
                <ul className="space-y-2.5">
                  {current.roleSuitability.map((r) => (
                    <li key={r.role} className="flex items-start gap-3 rounded-xl border border-line px-3.5 py-3">
                      <ScoreRing value={r.score} size={46} />
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-ink">{r.role}</p>
                        {r.missing.length > 0 ? <p className="mt-0.5 text-[12px] leading-relaxed text-muted">Missing: {r.missing.slice(0, 8).join(", ")}</p> : <p className="mt-0.5 text-[12px] text-emerald-700">All listed requirements are covered.</p>}
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
