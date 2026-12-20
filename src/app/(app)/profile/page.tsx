"use client";

import { useState } from "react";
import { ExternalLink, Pencil, Plus, Save, Trash2, X } from "lucide-react";
import { Badge, Button, Card, CardTitle, Field, Input, PageHeader, Select, Skeleton, Textarea, useToast } from "@/components/ui";
import { api, useApi } from "@/lib/client";
import { DOMAIN_LABELS } from "@/lib/domains";
import { PROJECT_LIMITS } from "@/lib/profile";
import { safeHttpUrl } from "@/lib/url";

type Profile = {
  fullName?: string;
  phone: string | null;
  college: string | null;
  degree: string | null;
  branch: string | null;
  graduationYear: number | null;
  cgpa: number | null;
  location: string | null;
  preferredLocations: string[];
  workModes: string[];
  preferredDomains: string[];
  technicalSkills: string[];
  softSkills: string[];
  projects: { title: string; description: string; technologies: string[]; link?: string; deploymentUrl?: string }[];
  certifications: { name: string; issuer?: string; year?: string; url?: string }[];
  experience: { company: string; role: string; period?: string; description?: string }[];
  achievements: string[];
  githubUrl: string | null;
  linkedinUrl: string | null;
  leetcodeUrl: string | null;
  portfolioUrl: string | null;
  targetRole: string | null;
  yearsExperience: number;
  headline: string | null;
  completion: number;
};
type Response = { user: { id: number; email: string; fullName: string; role: string }; profile: Profile };

const ROLE_OPTIONS = ["Java Backend Developer", "Full Stack Developer (JavaScript)", "Frontend Developer", "Python Backend / AI Engineer", "Data Analyst", "Machine Learning Engineer", "Mobile App Developer", "DevOps / Cloud Engineer", "QA Automation Engineer", "Cybersecurity Analyst"];

function ProjectUrlField({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (value: string) => void; placeholder: string }) {
  const safe = safeHttpUrl(value);
  return (
    <Field label={label} hint="Must start with https:// or http://">
      <div className="flex items-center gap-1.5">
        <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
        {safe ? (
          <a href={safe} target="_blank" rel="noopener noreferrer nofollow" className="shrink-0 rounded-lg border border-line p-2 text-brand hover:bg-indigo-50" aria-label={`Open ${label}`}>
            <ExternalLink size={14} />
          </a>
        ) : null}
      </div>
    </Field>
  );
}

export default function ProfilePage() {
  const { push } = useToast();
  const { data, loading, error, refetch } = useApi<Response>("/api/students/profile");
  const [draft, setDraft] = useState<Profile | null>(null);
  const [fullNameDraft, setFullNameDraft] = useState<string | null>(null);
  const [rawText, setRawText] = useState<Record<string, string>>({});
  const [savedProjectsSnapshot, setSavedProjectsSnapshot] = useState<Profile["projects"] | null>(null);
  const [editingProjects, setEditingProjects] = useState<number[]>([]);
  const [savingProject, setSavingProject] = useState<number | "remove" | null>(null);
  const [saving, setSaving] = useState(false);

  const form = draft ?? data?.profile ?? null;
  const fullName = fullNameDraft ?? data?.user.fullName ?? "";
  const savedProjects = savedProjectsSnapshot ?? data?.profile.projects ?? [];

  if (loading && !form) return <div><PageHeader title="My Profile" subtitle="Loading profile…" /><Card><Skeleton lines={6} /></Card></div>;
  if (error) return <div><PageHeader title="My Profile" /><Card><p className="text-[13px] text-danger">{error.error}</p></Card></div>;
  if (!form) return null;

  const set = <K extends keyof Profile>(key: K, value: Profile[K]) =>
    setDraft((f) => {
      const base = f ?? data?.profile;
      return base ? { ...base, [key]: value } : f;
    });
  const list = (value: string, sep: "," | "\n" = ",") => value.split(sep === "," ? /[,\n]+/ : /\n+/).map((s) => s.trim()).filter(Boolean);
  const listValue = (key: string, items: string[], sep: ", " | "\n" = ", ") => rawText[key] ?? items.join(sep);
  const updateListField = (key: string, raw: string, sep: "," | "\n", apply: (parsed: string[]) => void) => {
    setRawText((prev) => ({ ...prev, [key]: raw }));
    apply(list(raw, sep));
  };
  const clearProjectTechDrafts = () =>
    setRawText((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(next)) if (k.startsWith("proj-tech-")) delete next[k];
      return next;
    });

  async function save() {
    if (!form) return;
    const incompleteProject = form.projects.find((p) => !p.title.trim() && (p.description.trim() || p.technologies.length > 0 || p.link?.trim() || p.deploymentUrl?.trim()));
    if (incompleteProject) {
      push("Please enter a project title (or click Cancel) before saving.", "error");
      return;
    }
    setSaving(true);
    try {
      const res = await api.put<{ profile: Profile; matchesUpdated?: number; requiredCompletion?: number; discoveryUnlocked?: boolean }>("/api/students/profile", {
        fullName,
        phone: form.phone ?? "",
        college: form.college ?? "",
        degree: form.degree ?? "",
        branch: form.branch ?? "",
        graduationYear: form.graduationYear ? Number(form.graduationYear) : null,
        cgpa: form.cgpa !== null && form.cgpa !== undefined && `${form.cgpa}` !== "" ? Number(form.cgpa) : null,
        location: form.location ?? "",
        preferredLocations: form.preferredLocations,
        workModes: form.workModes.length ? form.workModes : ["onsite"],
        preferredDomains: form.preferredDomains,
        technicalSkills: form.technicalSkills,
        softSkills: form.softSkills,
        projects: form.projects.filter((p) => p.title.trim()),
        certifications: form.certifications.filter((c) => c.name.trim()),
        experience: form.experience.filter((e) => e.company.trim() && e.role.trim()),
        achievements: form.achievements,
        githubUrl: form.githubUrl ?? "",
        linkedinUrl: form.linkedinUrl ?? "",
        leetcodeUrl: form.leetcodeUrl ?? "",
        portfolioUrl: form.portfolioUrl ?? "",
        targetRole: form.targetRole ?? "",
        yearsExperience: Number(form.yearsExperience ?? 0),
        headline: form.headline ?? "",
      });
      setDraft(res.profile);
      setSavedProjectsSnapshot(res.profile.projects);
      setEditingProjects([]);
      setRawText({});
      const minReq = res.requiredCompletion ?? 50;
      const unlocked = res.discoveryUnlocked ?? res.profile.completion >= minReq;
      push(
        unlocked
          ? `Profile saved — ${res.profile.completion}% complete · Job discovery unlocked${typeof res.matchesUpdated === "number" ? ` · ${res.matchesUpdated} match(es) updated` : ""}.`
          : `Profile saved — ${res.profile.completion}% complete. Reach ${minReq}% to unlock job discovery & matching.`,
        "success",
      );
      refetch();
    } catch (e) {
      const err = e as Error & { details?: string[] };
      push(err.details?.join(" · ") ?? err.message ?? "Could not save profile.", "error");
    } finally {
      setSaving(false);
    }
  }

  async function persistProjectsList(nextProjects: Profile["projects"], loadingKey: number | "remove", successMessage: string) {
    if (!form) return;
    setSavingProject(loadingKey);
    try {
      const blankDrafts = typeof loadingKey === "number" ? nextProjects.filter((proj, idx) => idx !== loadingKey && !proj.title.trim()) : nextProjects.filter((proj) => !proj.title.trim());
      const toPersist = nextProjects.filter((proj) => proj.title.trim().length > 0);
      const res = await api.put<{ profile: Profile; matchesUpdated?: number; requiredCompletion?: number; discoveryUnlocked?: boolean }>("/api/students/profile", { projects: toPersist });
      setSavedProjectsSnapshot(res.profile.projects);
      setDraft((prev) => {
        const base = prev ?? data?.profile;
        return base ? { ...base, projects: [...res.profile.projects, ...blankDrafts], completion: res.profile.completion } : prev;
      });
      setEditingProjects(blankDrafts.map((_, k) => res.profile.projects.length + k));
      clearProjectTechDrafts();
      push(`${successMessage}${typeof res.matchesUpdated === "number" ? ` · ${res.matchesUpdated} match(es) updated` : ""}`, "success");
      refetch();
    } catch (e) {
      const err = e as Error & { details?: string[] };
      push(err.details?.join(" · ") ?? err.message ?? "Could not update projects.", "error");
    } finally {
      setSavingProject(null);
    }
  }

  function validateProject(p: Profile["projects"][number]): string | null {
    if (!p.title.trim()) return "Please enter a project title before saving.";
    if (p.title.length > PROJECT_LIMITS.titleMaxChars) return `Title exceeds ${PROJECT_LIMITS.titleMaxChars} characters.`;
    if (p.description.length > PROJECT_LIMITS.descriptionMaxChars) return `Description exceeds ${PROJECT_LIMITS.descriptionMaxChars} characters.`;
    if (p.technologies.length > PROJECT_LIMITS.techMaxItems) return `Technologies exceed ${PROJECT_LIMITS.techMaxItems} items.`;
    const longTech = p.technologies.find((t) => t.length > PROJECT_LIMITS.techItemMaxChars);
    if (longTech) return `Technology "${longTech.slice(0, 24)}…" exceeds ${PROJECT_LIMITS.techItemMaxChars} characters.`;
    return null;
  }

  function cancelProjectEdit(index: number) {
    if (!form) return;
    clearProjectTechDrafts();
    if (index < savedProjects.length) {
      set("projects", form.projects.map((x, j) => (j === index ? { ...savedProjects[index]! } : x)));
      setEditingProjects((prev) => prev.filter((idx) => idx !== index));
      return;
    }
    set("projects", form.projects.filter((_, j) => j !== index));
    setEditingProjects((prev) => prev.filter((idx) => idx !== index).map((idx) => (idx > index ? idx - 1 : idx)));
  }

  async function removeProject(index: number) {
    if (!form) return;
    const nextProjects = form.projects.filter((_, j) => j !== index);
    clearProjectTechDrafts();
    set("projects", nextProjects);
    setEditingProjects((prev) => prev.filter((idx) => idx !== index).map((idx) => (idx > index ? idx - 1 : idx)));
    if (index < savedProjects.length) {
      await persistProjectsList(nextProjects, "remove", "Project removed.");
    }
  }

  return (
    <div>
      <PageHeader
        title="My Profile"
        subtitle="This data drives matching, eligibility checks and application drafts. Nothing here is shared with other students."
        actions={
          <>
            <Badge tone={form.completion >= 80 ? "success" : form.completion >= 50 ? "warning" : "danger"}>{form.completion}% complete</Badge>
            <Button onClick={save} loading={saving} icon={<Save size={16} />}>
              Save profile
            </Button>
          </>
        }
      />

      {form.completion < 50 ? (
        <div className="mb-5 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-[13px] leading-relaxed text-amber-950">
          <strong>Profile {form.completion}% complete (50% minimum required).</strong> Add your technical skills, education, projects, or target role and click <strong>Save profile</strong> to unlock job discovery and matching.
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardTitle title="Personal details" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" required>
              <Input value={fullName} onChange={(e) => setFullNameDraft(e.target.value)} />
            </Field>
            <Field label="Email">
              <Input value={data?.user.email ?? ""} disabled />
            </Field>
            <Field label="Phone">
              <Input value={form.phone ?? ""} onChange={(e) => set("phone", e.target.value)} placeholder="+91 98xxxxxx" />
            </Field>
            <Field label="Current location">
              <Input value={form.location ?? ""} onChange={(e) => set("location", e.target.value)} placeholder="Hyderabad, India" />
            </Field>
            <Field label="Headline" hint="One line describing you, e.g. 'Final-year CSE student · Java & Spring Boot'">
              <Input value={form.headline ?? ""} onChange={(e) => set("headline", e.target.value)} maxLength={160} />
            </Field>
            <Field label="Years of experience" hint="Internships and freelance work count.">
              <Input type="number" min={0} max={50} step={0.5} value={form.yearsExperience} onChange={(e) => set("yearsExperience", Number(e.target.value))} />
            </Field>
          </div>
        </Card>

        <Card>
          <CardTitle title="Education" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="College / university">
              <Input value={form.college ?? ""} onChange={(e) => set("college", e.target.value)} />
            </Field>
            <Field label="Degree">
              <Input value={form.degree ?? ""} onChange={(e) => set("degree", e.target.value)} placeholder="B.Tech" />
            </Field>
            <Field label="Branch / specialisation">
              <Input value={form.branch ?? ""} onChange={(e) => set("branch", e.target.value)} placeholder="Computer Science" />
            </Field>
            <Field label="Graduation year">
              <Input type="number" min={1990} max={2040} value={form.graduationYear ?? ""} onChange={(e) => set("graduationYear", e.target.value ? Number(e.target.value) : null)} />
            </Field>
            <Field label="CGPA / percentage" hint="0–10 scale. Used for eligibility checks that mention a CGPA cut-off.">
              <Input type="number" min={0} max={10} step={0.01} value={form.cgpa ?? ""} onChange={(e) => set("cgpa", e.target.value ? Number(e.target.value) : null)} />
            </Field>
          </div>
        </Card>

        <Card>
          <CardTitle title="Skills" subtitle="Comma separated. Aliases such as 'js', 'reactjs' or 'postgres' are normalised to canonical names." />
          <div className="space-y-4">
            <Field label="Technical skills" hint={`${form.technicalSkills.length} / 80 skills · ${listValue("technicalSkills", form.technicalSkills).length} characters`}>
              <Textarea value={listValue("technicalSkills", form.technicalSkills)} onChange={(e) => updateListField("technicalSkills", e.target.value, ",", (v) => set("technicalSkills", v))} placeholder="Java, Spring Boot, SQL, Git, React" />
            </Field>
            <Field label="Soft skills" hint={`${form.softSkills.length} / 30 skills · ${listValue("softSkills", form.softSkills).length} characters`}>
              <Textarea value={listValue("softSkills", form.softSkills)} onChange={(e) => updateListField("softSkills", e.target.value, ",", (v) => set("softSkills", v))} placeholder="Communication, Teamwork, Problem Solving" />
            </Field>
            <div className="flex flex-wrap gap-1.5">
              {form.technicalSkills.slice(0, 24).map((s) => (
                <Badge key={s} tone="brand">
                  {s}
                </Badge>
              ))}
            </div>
          </div>
        </Card>

        <Card>
          <CardTitle title="Preferences" subtitle="Used for the keyword/domain score component and location compatibility." />
          <div className="space-y-4">
            <Field label="Target role">
              <Select value={form.targetRole ?? ""} onChange={(e) => set("targetRole", e.target.value || null)}>
                <option value="">Not set</option>
                {ROLE_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Preferred locations" hint="Comma separated, e.g. Hyderabad, Bangalore, Remote">
              <Input value={listValue("preferredLocations", form.preferredLocations)} onChange={(e) => updateListField("preferredLocations", e.target.value, ",", (v) => set("preferredLocations", v))} />
            </Field>
            <Field label="Preferred domains">
              <div className="flex flex-wrap gap-2">
                {Object.entries(DOMAIN_LABELS).map(([key, label]) => {
                  const active = form.preferredDomains.includes(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => set("preferredDomains", active ? form.preferredDomains.filter((d) => d !== key) : [...form.preferredDomains, key])}
                      className={active ? "rounded-full bg-brand px-3 py-1 text-[12px] font-medium text-white" : "rounded-full border border-line px-3 py-1 text-[12px] text-slate-600 hover:bg-surface-2"}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </Field>
            <Field label="Work mode">
              <div className="flex flex-wrap gap-2">
                {["remote", "hybrid", "onsite"].map((mode) => {
                  const active = form.workModes.includes(mode);
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => set("workModes", active ? form.workModes.filter((m) => m !== mode) : [...form.workModes, mode])}
                      className={active ? "rounded-full bg-brand px-3 py-1 text-[12px] font-medium capitalize text-white" : "rounded-full border border-line px-3 py-1 text-[12px] capitalize text-slate-600 hover:bg-surface-2"}
                    >
                      {mode}
                    </button>
                  );
                })}
              </div>
            </Field>
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardTitle
            title="Projects"
            subtitle="Concrete evidence strengthens both matching and application drafts."
            action={
              <Button
                variant="secondary"
                size="sm"
                icon={<Plus size={14} />}
                onClick={() => {
                  const nextIdx = form.projects.length;
                  set("projects", [...form.projects, { title: "", description: "", technologies: [], link: "", deploymentUrl: "" }]);
                  setEditingProjects((prev) => (prev.includes(nextIdx) ? prev : [...prev, nextIdx]));
                }}
              >
                Add project
              </Button>
            }
          />
          {form.projects.length === 0 ? <p className="text-[13px] text-muted">No projects yet. Add at least two with the problem, your stack and the outcome.</p> : null}
          <div className="space-y-4">
            {form.projects.map((p, i) => {
              const isEditing = editingProjects.includes(i) || i >= savedProjects.length || !p.title.trim();
              if (!isEditing) {
                const links = [
                  { label: "GitHub / Repository", href: safeHttpUrl(p.link) },
                  { label: "Deployment Link", href: safeHttpUrl(p.deploymentUrl) },
                ].filter((item): item is { label: string; href: string } => Boolean(item.href));
                return (
                  <div key={i} className="rounded-xl border border-line bg-white p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-2">
                        <h4 className="text-sm font-semibold text-ink">{p.title}</h4>
                        {p.description ? <p className="whitespace-pre-line text-[13px] leading-relaxed text-slate-600">{p.description}</p> : <p className="text-[12.5px] text-muted">No description added yet.</p>}
                        {p.technologies.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {p.technologies.map((tech) => (
                              <Badge key={tech} tone="brand">
                                {tech}
                              </Badge>
                            ))}
                          </div>
                        ) : null}
                        {links.length > 0 ? (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {links.map((item) => (
                              <a key={item.label} href={item.href} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-2 px-2.5 py-1 text-[12px] font-medium text-brand hover:bg-indigo-50">
                                {item.label} <ExternalLink size={12} />
                              </a>
                            ))}
                          </div>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button variant="secondary" size="sm" icon={<Pencil size={13} />} onClick={() => setEditingProjects((prev) => (prev.includes(i) ? prev : [...prev, i]))}>
                          Edit
                        </Button>
                        <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} loading={savingProject === "remove"} onClick={() => removeProject(i)}>
                          Remove
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              }

              const updateProject = (patch: Partial<Profile["projects"][number]>) =>
                set("projects", form.projects.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              const techRaw = listValue(`proj-tech-${i}`, p.technologies);
              const longTech = p.technologies.find((t) => t.length > PROJECT_LIMITS.techItemMaxChars);
              const techError =
                p.technologies.length > PROJECT_LIMITS.techMaxItems
                  ? `Too many items: ${p.technologies.length} / ${PROJECT_LIMITS.techMaxItems} technologies max`
                  : longTech
                    ? `Entry "${longTech.slice(0, 24)}…" is ${longTech.length} chars (max ${PROJECT_LIMITS.techItemMaxChars} chars per item)`
                    : undefined;
              const descError =
                p.description.length > PROJECT_LIMITS.descriptionMaxChars
                  ? `Too long: ${p.description.length} / ${PROJECT_LIMITS.descriptionMaxChars} characters (remove ${p.description.length - PROJECT_LIMITS.descriptionMaxChars})`
                  : undefined;
              return (
                <div key={i} className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/20 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-[220px] flex-1">
                      <Field label="Title" hint={`Character limit: ${p.title.length} / ${PROJECT_LIMITS.titleMaxChars} characters`} error={p.title.length > PROJECT_LIMITS.titleMaxChars ? `Too long: ${p.title.length} / ${PROJECT_LIMITS.titleMaxChars} characters` : undefined}>
                        <Input value={p.title} onChange={(e) => updateProject({ title: e.target.value })} placeholder="REST API with Spring Boot" />
                      </Field>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-6">
                      <Button
                        size="sm"
                        icon={<Save size={14} />}
                        loading={savingProject === i}
                        onClick={() => {
                          const validationError = validateProject(p);
                          if (validationError) {
                            push(validationError, "error");
                            return;
                          }
                          persistProjectsList(form.projects, i, "Project saved.");
                        }}
                      >
                        Save project
                      </Button>
                      <Button variant="secondary" size="sm" icon={<X size={14} />} onClick={() => cancelProjectEdit(i)}>
                        Cancel
                      </Button>
                      <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} loading={savingProject === "remove"} onClick={() => removeProject(i)}>
                        Remove
                      </Button>
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Description" hint={`Character limit: ${p.description.length} / ${PROJECT_LIMITS.descriptionMaxChars} characters`} error={descError}>
                      <Textarea rows={4} value={p.description} onChange={(e) => updateProject({ description: e.target.value })} placeholder="Built a CRUD service with JWT auth, integration tests, and automated CI checks." />
                    </Field>
                    <Field label="Technologies (comma or newline separated)" hint={`Limit: ${p.technologies.length} / ${PROJECT_LIMITS.techMaxItems} technologies · ${techRaw.length} chars (max ${PROJECT_LIMITS.techItemMaxChars} chars per item)`} error={techError}>
                      <Textarea rows={4} value={techRaw} onChange={(e) => updateListField(`proj-tech-${i}`, e.target.value, ",", (v) => updateProject({ technologies: v }))} placeholder={"Next.js 16, React 19, TypeScript\nPostgreSQL, Drizzle ORM, Tailwind CSS"} />
                    </Field>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <ProjectUrlField label="GitHub / Repository Link" value={p.link ?? ""} onChange={(v) => updateProject({ link: v })} placeholder="https://github.com/username/repo" />
                    <ProjectUrlField label="Deployment Link" value={p.deploymentUrl ?? ""} onChange={(v) => updateProject({ deploymentUrl: v })} placeholder="https://your-app.vercel.app" />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <Card>
          <CardTitle title="Experience" action={<Button variant="secondary" size="sm" icon={<Plus size={14} />} onClick={() => set("experience", [...form.experience, { company: "", role: "", period: "", description: "" }])}>Add</Button>} />
          {form.experience.length === 0 ? <p className="text-[13px] text-muted">No internships or work experience yet.</p> : null}
          <div className="space-y-3">
            {form.experience.map((x, i) => (
              <div key={i} className="rounded-xl border border-line p-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Role">
                    <Input value={x.role} onChange={(e) => set("experience", form.experience.map((y, j) => (j === i ? { ...y, role: e.target.value } : y)))} placeholder="Backend Intern" />
                  </Field>
                  <Field label="Company">
                    <Input value={x.company} onChange={(e) => set("experience", form.experience.map((y, j) => (j === i ? { ...y, company: e.target.value } : y)))} placeholder="Acme Labs" />
                  </Field>
                  <Field label="Period">
                    <Input value={x.period ?? ""} onChange={(e) => set("experience", form.experience.map((y, j) => (j === i ? { ...y, period: e.target.value } : y)))} placeholder="Jun 2025 – Aug 2025" />
                  </Field>
                  <Field label="What you did">
                    <Input value={x.description ?? ""} onChange={(e) => set("experience", form.experience.map((y, j) => (j === i ? { ...y, description: e.target.value } : y)))} placeholder="Built 3 REST endpoints, reduced query time by 40%" />
                  </Field>
                </div>
                <Button variant="ghost" size="sm" className="mt-2" icon={<Trash2 size={14} />} onClick={() => set("experience", form.experience.filter((_, j) => j !== i))}>
                  Remove
                </Button>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <CardTitle title="Certifications & achievements" />
          <div className="space-y-3">
            {form.certifications.map((c, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
                <Input value={c.name} onChange={(e) => set("certifications", form.certifications.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} placeholder="Certificate name" aria-label="Certification name" />
                <Input value={c.issuer ?? ""} onChange={(e) => set("certifications", form.certifications.map((x, j) => (j === i ? { ...x, issuer: e.target.value } : x)))} placeholder="Issuer" aria-label="Certification issuer" />
                <div className="flex items-center gap-1.5">
                  <Input value={c.url ?? ""} onChange={(e) => set("certifications", form.certifications.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} placeholder="https://credential-url…" aria-label="Certification URL" />
                  {safeHttpUrl(c.url) ? (
                    <a href={safeHttpUrl(c.url)!} target="_blank" rel="noopener noreferrer nofollow" className="shrink-0 rounded-lg border border-line p-2 text-brand hover:bg-indigo-50" aria-label="Open certificate link">
                      <ExternalLink size={14} />
                    </a>
                  ) : null}
                </div>
                <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} onClick={() => set("certifications", form.certifications.filter((_, j) => j !== i))}>
                  Remove
                </Button>
              </div>
            ))}
            <Button variant="secondary" size="sm" icon={<Plus size={14} />} onClick={() => set("certifications", [...form.certifications, { name: "", issuer: "", url: "" }])}>
              Add certification
            </Button>
            <Field label="Achievements" hint="One per line.">
              <Textarea value={listValue("achievements", form.achievements, "\n")} onChange={(e) => updateListField("achievements", e.target.value, "\n", (v) => set("achievements", v))} placeholder={"Winner, college hackathon 2025\nRanked 450 in CodeChef Starters"} />
            </Field>
          </div>
        </Card>

        <Card>
          <CardTitle title="Profile links" subtitle="Used by the GitHub and LeetCode analytics agents." />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="GitHub URL">
              <Input value={form.githubUrl ?? ""} onChange={(e) => set("githubUrl", e.target.value)} placeholder="https://github.com/username" />
            </Field>
            <Field label="LinkedIn URL">
              <Input value={form.linkedinUrl ?? ""} onChange={(e) => set("linkedinUrl", e.target.value)} placeholder="https://linkedin.com/in/username" />
            </Field>
            <Field label="LeetCode URL">
              <Input value={form.leetcodeUrl ?? ""} onChange={(e) => set("leetcodeUrl", e.target.value)} placeholder="https://leetcode.com/u/username" />
            </Field>
            <Field label="Portfolio URL">
              <Input value={form.portfolioUrl ?? ""} onChange={(e) => set("portfolioUrl", e.target.value)} placeholder="https://yourname.dev" />
            </Field>
          </div>
        </Card>
      </div>

      <div className="mt-6 flex justify-end">
        <Button onClick={save} loading={saving} icon={<Save size={16} />}>
          Save profile
        </Button>
      </div>
    </div>
  );
}
