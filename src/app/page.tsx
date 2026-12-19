import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  Bell,
  Bot,
  Briefcase,
  ClipboardList,
  Database,
  FileText,
  GitBranch,
  Radar,
  Route,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
} from "lucide-react";
import { getSessionUser } from "@/lib/auth";
import { CONNECTORS } from "@/lib/agents/connectors";
import { aiStatus } from "@/lib/ai/provider";

export const dynamic = "force-dynamic";

const AGENTS = [
  { icon: <Radar size={18} />, title: "Internship Discovery", text: "Pulls live listings from public job APIs on a schedule, normalises every field and rejects out-of-scope roles." },
  { icon: <BadgeCheck size={18} />, title: "Verification", text: "Probes application links, detects expired deadlines, duplicates and recruitment-fraud patterns, and explains every verdict." },
  { icon: <Sparkles size={18} />, title: "Matching", text: "Deterministic weighted scoring (skills 40 / experience 25 / education 15 / keywords 20) with eligibility assessed separately." },
  { icon: <FileText size={18} />, title: "Resume Analysis", text: "Extracts skills, education, projects and experience from PDF/DOCX and reports an ATS checklist. Nothing is invented." },
  { icon: <Target size={18} />, title: "Career Guidance", text: "Skill-gap analysis against real role profiles, project ideas and a phased learning roadmap with documentation links." },
  { icon: <ClipboardList size={18} />, title: "Application Assistant", text: "Tailored cover letters, email drafts and question answers built only from your own profile, plus resume suggestions." },
  { icon: <Bell size={18} />, title: "Notification", text: "Alerts for new high-match opportunities and approaching deadlines, deduplicated so you are not spammed." },
  { icon: <Database size={18} />, title: "Database Intelligence", text: "Parameterised, ownership-checked reporting on your data — no LLM-generated SQL, no cross-student access." },
  { icon: <ShieldCheck size={18} />, title: "Security Audit", text: "Scans the codebase for secrets, injection patterns, missing route auth and vulnerable dependencies on a schedule." },
  { icon: <Bot size={18} />, title: "Manager / Orchestrator", text: "Coordinates discovery → verification → matching → notification → audit as one guarded workflow." },
];

export default async function LandingPage() {
  const user = await getSessionUser();
  const ai = await aiStatus();
  const freeSources = CONNECTORS.filter((c) => c.authRequirement === "none").length;

  return (
    <div className="min-h-screen bg-white">
      <header className="sticky top-0 z-40 border-b border-line bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3.5">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand text-sm font-bold text-white">CP</span>
            <span>
              <span className="block text-[15px] font-semibold leading-tight tracking-tight text-ink">CareerPilot</span>
              <span className="block text-[11px] uppercase tracking-[0.14em] text-muted">Career intelligence</span>
            </span>
          </Link>
          <nav className="flex items-center gap-2">
            {user ? (
              <Link href="/dashboard" className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-dark">
                Open dashboard <ArrowRight size={15} />
              </Link>
            ) : (
              <>
                <Link href="/login" className="rounded-xl px-3.5 py-2 text-sm font-medium text-ink hover:bg-surface-2">
                  Sign in
                </Link>
                <Link href="/register" className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-dark">
                  Create account <ArrowRight size={15} />
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main>
        <section className="border-b border-line bg-gradient-to-b from-indigo-50/70 via-white to-white">
          <div className="mx-auto max-w-6xl px-5 py-16 lg:py-24">
            <div className="grid items-center gap-12 lg:grid-cols-[1.05fr_0.95fr]">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-100 bg-white px-3 py-1 text-[12px] font-medium text-brand">
                  <Sparkles size={13} /> Autonomous internship & job intelligence
                </span>
                <h1 className="mt-5 text-[clamp(2.1rem,4.4vw,3.4rem)] font-semibold leading-[1.06] tracking-tight text-ink">
                  Your career, run by a
                  <span className="text-brand"> team of agents</span> that find and verify real openings.
                </h1>
                <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-slate-600">
                  CareerPilot discovers genuine internships and jobs from public APIs, verifies the listings, scores them against your profile with transparent maths, explains every recommendation, and prepares your application — all from real data.
                </p>
                <div className="mt-7 flex flex-wrap items-center gap-3">
                  <Link href={user ? "/dashboard" : "/register"} className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-3 text-sm font-medium text-white transition-colors hover:bg-brand-dark">
                    {user ? "Open your dashboard" : "Start free — upload your resume"} <ArrowRight size={16} />
                  </Link>
                  <Link href="/login" className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-5 py-3 text-sm font-medium text-ink transition-colors hover:bg-surface-2">
                    Sign in
                  </Link>
                </div>
                <dl className="mt-9 grid grid-cols-2 gap-4 sm:grid-cols-4">
                  {[
                    { k: "10", v: "coordinated agents" },
                    { k: `${freeSources}+`, v: "keyless live sources" },
                    { k: "0", v: "fabricated listings" },
                    { k: ai.mode === "llm" ? "LLM" : "100% deterministic", v: ai.mode === "llm" ? "reasoning enabled" : "scoring engine" },
                  ].map((s) => (
                    <div key={s.v}>
                      <dt className="text-xl font-semibold tracking-tight text-ink">{s.k}</dt>
                      <dd className="text-[12.5px] leading-snug text-muted">{s.v}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="relative">
                <div className="rounded-3xl border border-line bg-white p-5 shadow-[0_30px_80px_-40px_rgba(30,41,59,0.45)]">
                  <div className="mb-4 flex items-center justify-between">
                    <p className="text-[13px] font-semibold text-ink">Pipeline status</p>
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700">live sources</span>
                  </div>
                  <ol className="space-y-3">
                    {[
                      { icon: <Radar size={15} />, label: "Discovery agent", text: "Arbeitnow · Remotive · RemoteOK · Greenhouse · Ashby · Lever · SmartRecruiters", tone: "bg-indigo-50 text-brand" },
                      { icon: <BadgeCheck size={15} />, label: "Verification agent", text: "link probe · expiry · fraud patterns", tone: "bg-emerald-50 text-emerald-700" },
                      { icon: <Sparkles size={15} />, label: "Matching agent", text: "skills 40 · experience 25 · education 15 · keywords 20", tone: "bg-violet-50 text-violet-700" },
                      { icon: <FileText size={15} />, label: "Application assistant", text: "cover letter · email · resume suggestions", tone: "bg-amber-50 text-amber-700" },
                      { icon: <Bell size={15} />, label: "Notification agent", text: "high matches · deadlines", tone: "bg-slate-100 text-slate-700" },
                    ].map((row) => (
                      <li key={row.label} className="flex items-start gap-3 rounded-2xl border border-line p-3.5">
                        <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl ${row.tone}`}>{row.icon}</span>
                        <span>
                          <span className="block text-[13px] font-medium text-ink">{row.label}</span>
                          <span className="block text-[12px] leading-snug text-muted">{row.text}</span>
                        </span>
                      </li>
                    ))}
                  </ol>
                  <p className="mt-4 rounded-xl bg-surface-2 px-3.5 py-3 text-[12px] leading-relaxed text-muted">
                    Scores come from deterministic code. An LLM is optional and only ever explains or rephrases — it never invents listings, companies or numbers.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-5 py-16">
          <h2 className="text-[26px] font-semibold tracking-tight text-ink">Ten agents, one guarded workflow</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">Each agent has a single responsibility, validated input and output, approved tools and its own execution log that administrators can inspect.</p>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {AGENTS.map((a) => (
              <article key={a.title} className="rounded-2xl border border-line bg-white p-5 transition-shadow hover:shadow-[0_18px_40px_-24px_rgba(30,41,59,0.35)]">
                <span className="mb-3 grid h-9 w-9 place-items-center rounded-xl bg-indigo-50 text-brand">{a.icon}</span>
                <h3 className="text-[14px] font-semibold text-ink">{a.title}</h3>
                <p className="mt-1.5 text-[13px] leading-relaxed text-slate-600">{a.text}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="border-y border-line bg-surface-2">
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-16 lg:grid-cols-2">
            <div>
              <h2 className="text-[26px] font-semibold tracking-tight text-ink">How it works</h2>
              <ol className="mt-6 space-y-5">
                {[
                  { n: "01", t: "Create your profile and upload a resume", d: "PDF or DOCX. The resume agent extracts skills, education, projects and experience, then shows you exactly what it found before anything is saved to your profile." },
                  { n: "02", t: "The discovery agent runs on a schedule", d: "New listings appear without you refreshing. Each source's health, last success and error state are visible to administrators." },
                  { n: "03", t: "Get ranked, explained recommendations", d: "Every card shows the score, the matched and missing skills and a separate eligibility verdict — so you know what you can actually apply to." },
                  { n: "04", t: "Prepare and apply", d: "Open the employer's real application page with a tailored cover letter, email draft and resume suggestions in hand. Mark it applied once you have submitted it." },
                ].map((step) => (
                  <li key={step.n} className="flex gap-4">
                    <span className="mt-0.5 text-[13px] font-semibold text-brand">{step.n}</span>
                    <span>
                      <span className="block text-[14px] font-medium text-ink">{step.t}</span>
                      <span className="mt-1 block text-[13px] leading-relaxed text-slate-600">{step.d}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </div>
            <div>
              <h2 className="text-[26px] font-semibold tracking-tight text-ink">What CareerPilot will not do</h2>
              <ul className="mt-6 space-y-3.5">
                {[
                  { icon: <ShieldCheck size={16} className="text-emerald-600" />, t: "No scraped or invented listings", d: "Only documented public APIs and feeds you configure. Every card links to the original posting and shows its source." },
                  { icon: <ShieldCheck size={16} className="text-emerald-600" />, t: "No CAPTCHA or anti-bot bypass", d: "If a provider blocks automated access — as The Muse currently does with a Cloudflare challenge — it is reported as blocked." },
                  { icon: <ShieldCheck size={16} className="text-emerald-600" />, t: "No fake automated submissions", d: "Applications open on the employer's site. There is no button that pretends to submit a form." },
                  { icon: <ShieldCheck size={16} className="text-emerald-600" />, t: "No hidden scoring from an LLM", d: "Match scores are deterministic and reproducible. You can see the weights and the component contributions." },
                ].map((row) => (
                  <li key={row.t} className="flex gap-3 rounded-2xl border border-line bg-white p-4">
                    <span className="mt-0.5">{row.icon}</span>
                    <span>
                      <span className="block text-[13.5px] font-medium text-ink">{row.t}</span>
                      <span className="mt-1 block text-[12.5px] leading-relaxed text-slate-600">{row.d}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-5 py-16">
          <h2 className="text-[26px] font-semibold tracking-tight text-ink">Connected sources</h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">
            Each source has its own connector. Sources that need credentials stay marked <strong>unconfigured</strong> until you provide them — CareerPilot never invents data for them.
          </p>
          <div className="mt-7 overflow-hidden rounded-2xl border border-line">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-surface-2 text-[12px] uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Source</th>
                  <th className="px-4 py-3 font-medium">Access</th>
                  <th className="hidden px-4 py-3 font-medium md:table-cell">Env required</th>
                  <th className="hidden px-4 py-3 font-medium lg:table-cell">Notes</th>
                </tr>
              </thead>
              <tbody>
                {CONNECTORS.map((c) => (
                  <tr key={c.key} className="border-t border-line bg-white">
                    <td className="px-4 py-3">
                      <span className="block font-medium text-ink">{c.name}</span>
                      <a href={c.homepage} target="_blank" rel="noopener noreferrer nofollow" className="text-[12px] text-brand hover:underline">
                        {c.homepage.replace(/^https?:\/\//, "")}
                      </a>
                    </td>
                    <td className="px-4 py-3">
                      <span className={c.authRequirement === "none" ? "rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700" : "rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800"}>
                        {c.authRequirement === "none" ? "No key" : "API key"}
                      </span>
                    </td>
                    <td className="hidden px-4 py-3 font-mono text-[11.5px] text-slate-600 md:table-cell">{c.requiredEnv.join(", ") || "—"}</td>
                    <td className="hidden max-w-md px-4 py-3 text-[12px] leading-relaxed text-slate-600 lg:table-cell">{c.permittedUseNote}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-5 pb-20">
          <div className="grid gap-5 rounded-3xl border border-indigo-100 bg-indigo-50/60 p-8 lg:grid-cols-[1.4fr_1fr] lg:items-center">
            <div>
              <h2 className="text-[24px] font-semibold tracking-tight text-ink">Stop refreshing job boards.</h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">Create your profile, upload a resume and let the agents keep working — discovery, verification and matching keep running in the background.</p>
            </div>
            <div className="flex flex-wrap gap-2 lg:justify-end">
              <Link href={user ? "/dashboard" : "/register"} className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-3 text-sm font-medium text-white hover:bg-brand-dark">
                {user ? "Open dashboard" : "Create your account"} <ArrowRight size={16} />
              </Link>
              <Link href="/login" className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-5 py-3 text-sm font-medium text-ink hover:bg-surface-2">
                Sign in
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-[12.5px] text-muted">
          <span className="inline-flex items-center gap-2">
            <Briefcase size={14} /> CareerPilot — autonomous AI career &amp; internship intelligence
          </span>
          <span className="inline-flex items-center gap-4">
            <span>{ai.mode === "llm" ? `LLM: ${ai.provider} (${ai.model})` : "AI mode: deterministic engines"}</span>
            <span className="inline-flex items-center gap-1.5">
              <GitBranch size={13} /> {process.env.NODE_ENV === "production" ? "production" : "development"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Trophy size={13} /> Contests via Codeforces &amp; LeetCode
            </span>
          </span>
        </div>
      </footer>
    </div>
  );
}
