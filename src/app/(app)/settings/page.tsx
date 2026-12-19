"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Bell, CheckCircle2, Database, Download, KeyRound, Laptop, Mail, Save, ShieldCheck, Trash2, TriangleAlert } from "lucide-react";
import { Badge, Button, Card, CardTitle, ErrorState, Field, Input, Modal, PageHeader, PasswordInput, Skeleton, useToast } from "@/components/ui";
import { api, cx, fmtDate, fmtRelative, useApi } from "@/lib/client";
import { triggerBlobDownload } from "@/lib/export-doc";

type Prefs = {
  inAppNotifications: boolean;
  emailNotifications: boolean;
  notifyMinScore: number;
  securityAlerts: boolean;
  discoveryIntervalMinutes: number;
  pausedDiscovery: boolean;
  matchWeights: { skills: number; experience: number; education: number; keywords: number };
};
type ProfileResponse = {
  user: { id: number; email: string; fullName: string; role: string; emailVerified?: boolean; hasPassword?: boolean };
  profile: { completion: number; targetRole: string | null };
  preferences: Prefs | null;
};
type SessionsResponse = {
  sessions: { id: number; userAgent: string | null; ip: string | null; rememberMe: boolean; lastUsedAt: string; expiresAt: string; createdAt: string; current: boolean }[];
};
type AiResponse = { ai: { mode: "llm" | "deterministic"; provider: string; model: string | null; detail: string; requiredEnv: string[] } };
type DbReport = { report: { counts: { resumes: number; matches: number; saved: number; applications: number; unreadNotifications: number }; profileCompletion: number; missingFields: string[]; consistency: { level: string; message: string }[]; generatedAt: string } };

export default function SettingsPage() {
  const { push } = useToast();
  const router = useRouter();
  const profileApi = useApi<ProfileResponse>("/api/students/profile");
  const sessionsApi = useApi<SessionsResponse>("/api/auth/sessions");
  const aiApi = useApi<AiResponse>("/api/ai/status");
  const dbApi = useApi<DbReport>("/api/students/db-report");

  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [pw, setPw] = useState({ current: "", next: "", everywhere: false });
  const [savingPw, setSavingPw] = useState(false);
  const [sendingVerify, setSendingVerify] = useState(false);
  const [revokingId, setRevokingId] = useState<number | null>(null);
  const [savingExport, setSavingExport] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteEmail, setDeleteEmail] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);

  const hasPassword = profileApi.data?.user.hasPassword !== false;
  const emailVerified = Boolean(profileApi.data?.user.emailVerified);

  const current = prefs ?? profileApi.data?.preferences ?? { inAppNotifications: true, emailNotifications: false, notifyMinScore: 70, securityAlerts: true, discoveryIntervalMinutes: 180, pausedDiscovery: false, matchWeights: { skills: 40, experience: 25, education: 15, keywords: 20 } };
  const set = <K extends keyof Prefs>(k: K, v: Prefs[K]) => setPrefs({ ...current, [k]: v });

  async function savePrefs() {
    setSavingPrefs(true);
    try {
      const res = await api.put<{ preferences: Prefs }>("/api/students/preferences", current);
      setPrefs(res.preferences);
      push("Preferences saved.", "success");
      profileApi.refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not save preferences.", "error");
    } finally {
      setSavingPrefs(false);
    }
  }

  async function changePassword() {
    setSavingPw(true);
    try {
      const res = await api.post<{ ok: boolean; signedOut: boolean }>("/api/auth/change-password", {
        ...(hasPassword ? { currentPassword: pw.current } : {}),
        newPassword: pw.next,
        signOutEverywhere: pw.everywhere,
      });
      push(res.signedOut ? "Password updated. All sessions were signed out." : "Password updated.", "success");
      setPw({ current: "", next: "", everywhere: false });
      profileApi.refetch();
      if (res.signedOut) {
        router.push("/login");
        router.refresh();
      }
    } catch (e) {
      const err = e as Error & { details?: string[] };
      push(err.details?.join(" · ") ?? err.message ?? "Could not update the password.", "error");
    } finally {
      setSavingPw(false);
    }
  }

  async function resendVerification() {
    setSendingVerify(true);
    try {
      const res = await api.post<{ ok: boolean; alreadyVerified?: boolean }>("/api/auth/send-verification");
      push(res.alreadyVerified ? "Email is already verified." : "Verification link sent to your email.", "success");
      profileApi.refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not send verification email.", "error");
    } finally {
      setSendingVerify(false);
    }
  }

  async function revokeSession(sessionId: number) {
    setRevokingId(sessionId);
    try {
      const res = await api.post<{ ok: boolean; signedOut?: boolean }>("/api/auth/revoke-session", { sessionId });
      push("Session revoked.", "success");
      if (res.signedOut) {
        router.push("/login");
        router.refresh();
      } else {
        sessionsApi.refetch();
      }
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not revoke session.", "error");
    } finally {
      setRevokingId(null);
    }
  }

  async function exportMyData() {
    setSavingExport(true);
    try {
      const data = await api.get<Record<string, unknown>>("/api/students/export");
      triggerBlobDownload(new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" }), "careerpilot-data-export.json");
      push("Downloaded your account data archive.", "success");
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not export account data.", "error");
    } finally {
      setSavingExport(false);
    }
  }

  async function deleteAccount() {
    setDeletingAccount(true);
    try {
      await api.post("/api/auth/delete-account", {
        confirmEmail: deleteEmail,
        ...(hasPassword ? { password: deletePassword } : {}),
      });
      push("Your account and associated records have been deleted.", "info");
      router.push("/register");
      router.refresh();
    } catch (e) {
      const err = e as Error & { details?: string[] };
      push(err.details?.join(" · ") ?? err.message ?? "Could not delete your account.", "error");
    } finally {
      setDeletingAccount(false);
    }
  }

  return (
    <div>
      <PageHeader title="Security & Account Settings" subtitle="Notification preferences, matching weights, credentials and the security posture of your account." />

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardTitle title="Account" action={<Badge tone={profileApi.data?.user.role === "admin" ? "violet" : "brand"}>{profileApi.data?.user.role ?? "student"}</Badge>} />
          {profileApi.loading && !profileApi.data ? (
            <Skeleton lines={3} />
          ) : (
            <dl className="space-y-2.5 text-[13px]">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Name</dt>
                <dd className="font-medium text-ink">{profileApi.data?.user.fullName}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Email</dt>
                <dd className="flex flex-wrap items-center justify-end gap-2 font-medium text-ink">
                  <span>{profileApi.data?.user.email}</span>
                  {profileApi.data ? (
                    emailVerified ? (
                      <Badge tone="success">
                        <CheckCircle2 size={11} /> Verified
                      </Badge>
                    ) : (
                      <Badge tone="warning">Unverified</Badge>
                    )
                  ) : null}
                </dd>
              </div>
              {profileApi.data && !emailVerified ? (
                <div className="pt-1">
                  <Button size="sm" variant="secondary" loading={sendingVerify} onClick={resendVerification} icon={<Mail size={14} />}>
                    Resend verification email
                  </Button>
                </div>
              ) : null}
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Profile completion</dt>
                <dd className="font-medium text-ink">{profileApi.data?.profile.completion ?? 0}%</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Target role</dt>
                <dd className="font-medium text-ink">{profileApi.data?.profile.targetRole ?? "Not set"}</dd>
              </div>
            </dl>
          )}
          <p className="mt-3 rounded-xl bg-surface-2 px-3.5 py-3 text-[12px] leading-relaxed text-muted">
            Your session uses an HttpOnly, SameSite=Lax cookie that expires after 7 days and is stored as a SHA-256 hash on the server. Passwords are hashed with scrypt. You can only ever read records that belong to your own user id.
          </p>
        </Card>

        <Card>
          <CardTitle title={hasPassword ? "Change password" : "Set a password"} subtitle={!hasPassword ? "You signed in with Google. Optionally add a password for email sign-in too." : undefined} action={<KeyRound size={16} className="text-slate-400" />} />
          <div className="space-y-3">
            {hasPassword ? (
              <Field label="Current password" required>
                <PasswordInput value={pw.current} onChange={(e) => setPw((p) => ({ ...p, current: e.target.value }))} autoComplete="current-password" />
              </Field>
            ) : null}
            <Field label="New password" required hint="At least 10 characters.">
              <PasswordInput value={pw.next} onChange={(e) => setPw((p) => ({ ...p, next: e.target.value }))} autoComplete="new-password" />
            </Field>
            <label className="flex items-center gap-2 text-[13px] text-slate-600">
              <input type="checkbox" checked={pw.everywhere} onChange={(e) => setPw((p) => ({ ...p, everywhere: e.target.checked }))} className="h-4 w-4 accent-indigo-600" />
              Sign out of every session after updating the password
            </label>
            <Button loading={savingPw} disabled={(hasPassword && !pw.current) || pw.next.length < 10} onClick={changePassword}>
              {hasPassword ? "Update password" : "Set password"}
            </Button>
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardTitle title="Active sessions" subtitle="Manage browsers and devices signed into your account." action={<Laptop size={16} className="text-slate-400" />} />
          {sessionsApi.loading && !sessionsApi.data ? (
            <Skeleton lines={3} />
          ) : sessionsApi.data?.sessions.length ? (
            <div className="space-y-2.5">
              {sessionsApi.data.sessions.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line px-3.5 py-2.5 text-[12.5px]">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-ink">{s.userAgent ? s.userAgent.slice(0, 80) : "Browser session"}</span>
                      {s.current ? <Badge tone="success">Current</Badge> : null}
                      {s.rememberMe ? <Badge tone="brand">30d</Badge> : <Badge tone="neutral">7d</Badge>}
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-muted">
                      {s.ip ? `IP ${s.ip} · ` : ""}Last active {fmtRelative(s.lastUsedAt)} · Expires {fmtDate(s.expiresAt)}
                    </p>
                  </div>
                  <Button size="sm" variant="ghost" loading={revokingId === s.id} onClick={() => revokeSession(s.id)} icon={<Trash2 size={14} />}>
                    {s.current ? "Sign out" : "Revoke"}
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted">No active sessions found.</p>
          )}
        </Card>

        <Card>
          <CardTitle title="Notifications" action={<Bell size={16} className="text-slate-400" />} />
          <div className="space-y-3.5">
            {[
              { key: "inAppNotifications" as const, label: "In-app notifications", hint: "Show alerts in the notification centre." },
              { key: "emailNotifications" as const, label: "Email notifications", hint: "Requires Gmail SMTP (MAIL_USERNAME + MAIL_PASSWORD) or Resend (RESEND_API_KEY + NOTIFICATION_FROM_EMAIL)." },
              { key: "pausedDiscovery" as const, label: "Pause automatic discovery", hint: "Matching and deadline reminders keep working." },
            ].map((row) => (
              <label key={row.key} className="flex items-start gap-3">
                <input type="checkbox" checked={Boolean(current[row.key])} onChange={(e) => set(row.key, e.target.checked)} className="mt-0.5 h-4 w-4 accent-indigo-600" />
                <span>
                  <span className="block text-[13px] font-medium text-ink">{row.label}</span>
                  <span className="block text-[12px] text-muted">{row.hint}</span>
                </span>
              </label>
            ))}
            <Field label={`Minimum match score for alerts: ${current.notifyMinScore}%`} hint="Only opportunities at or above this score trigger a notification.">
              <input type="range" min={0} max={100} step={5} value={current.notifyMinScore} onChange={(e) => set("notifyMinScore", Number(e.target.value))} className="w-full accent-indigo-600" />
            </Field>
            <Field label="Discovery interval (minutes)" hint="How often the background scheduler may refresh sources (15–1440).">
              <Input type="number" min={15} max={1440} value={current.discoveryIntervalMinutes} onChange={(e) => set("discoveryIntervalMinutes", Number(e.target.value))} />
            </Field>
          </div>
        </Card>

        <Card>
          <CardTitle title="Matching weights" subtitle="Weights are normalised to 100. The score is a weighted sum — an LLM is never involved." />
          <div className="grid grid-cols-2 gap-3">
            {(["skills", "experience", "education", "keywords"] as const).map((k) => (
              <Field key={k} label={k.charAt(0).toUpperCase() + k.slice(1)}>
                <Input type="number" min={0} max={100} value={current.matchWeights[k]} onChange={(e) => set("matchWeights", { ...current.matchWeights, [k]: Number(e.target.value) })} />
              </Field>
            ))}
          </div>
          <p className="mt-3 text-[12px] leading-relaxed text-muted">
            Defaults are skills 40 / experience 25 / education 15 / keywords 20. Changing these affects only your own recommendations; the next matching run applies them.
          </p>
        </Card>

        <Card className="lg:col-span-2">
          <CardTitle title="AI service status" subtitle="CareerPilot works without an LLM. When one is configured, it only explains and rephrases." />
          {aiApi.loading && !aiApi.data ? (
            <Skeleton lines={3} />
          ) : aiApi.data ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={aiApi.data.ai.mode === "llm" ? "success" : "brand"}>{aiApi.data.ai.mode === "llm" ? `LLM active · ${aiApi.data.ai.provider}` : "deterministic engines"}</Badge>
                {aiApi.data.ai.model ? <span className="font-mono text-[12px] text-muted">{aiApi.data.ai.model}</span> : null}
                <button onClick={() => aiApi.refetch()} className="text-[12.5px] font-medium text-brand hover:underline">
                  Re-probe
                </button>
              </div>
              <p className="text-[13px] leading-relaxed text-slate-600">{aiApi.data.ai.detail}</p>
              <p className="text-[12px] leading-relaxed text-muted">
                To enable LLM reasoning, set one of: <span className="font-mono">{aiApi.data.ai.requiredEnv.join(" · ")}</span>. For a fully local setup install Ollama, run <span className="font-mono">ollama pull llama3.1:8b</span> and set{" "}
                <span className="font-mono">OLLAMA_BASE_URL=http://127.0.0.1:11434</span>.
              </p>
            </div>
          ) : null}
        </Card>

        <Card className="lg:col-span-2">
          <CardTitle title="Your data report" subtitle="Generated by the Database Intelligence Agent using parameterised, ownership-checked queries." action={<Database size={16} className="text-slate-400" />} />
          {dbApi.error ? <ErrorState message={dbApi.error.error} onRetry={dbApi.refetch} /> : null}
          {dbApi.loading && !dbApi.data ? <Skeleton lines={4} /> : null}
          {dbApi.data ? (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {[
                  ["Resumes", dbApi.data.report.counts.resumes],
                  ["Matches", dbApi.data.report.counts.matches],
                  ["Saved", dbApi.data.report.counts.saved],
                  ["Applications", dbApi.data.report.counts.applications],
                  ["Unread alerts", dbApi.data.report.counts.unreadNotifications],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-xl border border-line px-3 py-2.5">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</p>
                    <p className="mt-0.5 text-lg font-semibold text-ink">{String(value)}</p>
                  </div>
                ))}
              </div>
              <ul className="mt-3 space-y-1.5">
                {dbApi.data.report.consistency.map((c, i) => (
                  <li key={i} className={cx("rounded-xl px-3.5 py-2.5 text-[12.5px] leading-relaxed", c.level === "warning" ? "border border-amber-200 bg-amber-50 text-amber-900" : "border border-line bg-surface-2 text-slate-600")}>
                    {c.message}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[11.5px] text-muted">Generated {fmtDate(dbApi.data.report.generatedAt, true)}. The agent cannot run arbitrary SQL and cannot read other students&apos; records.</p>
            </>
          ) : null}
        </Card>

        <Card className="lg:col-span-2">
          <CardTitle title="Platform security posture" action={<ShieldCheck size={16} className="text-emerald-600" />} />
          <ul className="grid gap-2 sm:grid-cols-2">
            {[
              "Passwords hashed with scrypt (random salt, 64-byte derived key).",
              "Session tokens are random 256-bit values stored only as SHA-256 hashes.",
              "Every query is parameterised through Drizzle ORM; no string-built SQL.",
              "All student endpoints derive the user from the session cookie, never from request bodies.",
              "Role checks for administrator endpoints are enforced server-side.",
              "Login and registration are rate limited per IP; discovery is throttled per user.",
              "Uploaded resumes are size- and type-validated and never executed.",
              "External job descriptions are stored as text and rendered as text, never as HTML.",
            ].map((line) => (
              <li key={line} className="rounded-xl border border-line bg-surface-2/70 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-slate-600">
                {line}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[12px] leading-relaxed text-muted">
            Administrators can review the latest automated audit findings (secrets, injection patterns, route authorisation, dependency advisories) on the <Link href="/admin" className="font-medium text-brand hover:underline">Admin Dashboard</Link>. Automated scans never modify configuration or code.
          </p>
        </Card>

        <Card className="lg:col-span-2">
          <CardTitle title="Data &amp; privacy" subtitle="Export a copy of all personal data stored in your account, or permanently delete your account." />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button variant="secondary" icon={<Download size={15} />} loading={savingExport} onClick={exportMyData}>
              Export my data (JSON)
            </Button>
            <Button
              variant="secondary"
              className="border-red-200 text-red-700 hover:bg-red-50"
              icon={<Trash2 size={15} />}
              onClick={() => {
                setDeleteEmail("");
                setDeletePassword("");
                setDeleteOpen(true);
              }}
            >
              Delete my account
            </Button>
          </div>
        </Card>
      </div>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Permanently delete your account"
        width="max-w-lg"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              className="bg-red-600 hover:bg-red-700"
              loading={deletingAccount}
              disabled={!deleteEmail.trim() || (hasPassword && !deletePassword)}
              onClick={deleteAccount}
            >
              Delete account permanently
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-[12.5px] leading-relaxed text-red-900">
            <TriangleAlert size={16} className="mt-0.5 shrink-0" />
            <span>This immediately and permanently deletes your profile, uploaded resumes, saved bookmarks, tracked applications, notifications, and chat history.</span>
          </div>
          <Field label="Type your account email to confirm" required>
            <Input value={deleteEmail} onChange={(e) => setDeleteEmail(e.target.value)} placeholder={profileApi.data?.user.email ?? "name@example.com"} />
          </Field>
          {hasPassword ? (
            <Field label="Current password" required>
              <PasswordInput value={deletePassword} onChange={(e) => setDeletePassword(e.target.value)} autoComplete="current-password" />
            </Field>
          ) : null}
        </div>
      </Modal>

      <div className="mt-6 flex justify-end">
        <Button loading={savingPrefs} onClick={savePrefs} icon={<Save size={16} />}>
          Save preferences
        </Button>
      </div>
      <p className="mt-3 text-[12px] text-muted">Need to edit your skills or links? <Link href="/profile" className="font-medium text-brand hover:underline">Open My Profile</Link>.</p>
    </div>
  );
}
