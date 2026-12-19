"use client";

import { useState } from "react";
import { Activity, Bot, Database, Play, RefreshCw, ShieldAlert, ShieldCheck, Users } from "lucide-react";
import { Badge, Button, Card, CardTitle, ErrorState, PageHeader, Skeleton, Stat, useToast } from "@/components/ui";
import { api, cx, fmtDate, fmtRelative, useApi } from "@/lib/client";

type Source = {
  key: string;
  name: string;
  kind: string;
  enabled: boolean;
  status: string;
  statusDetail: string | null;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  fetchedTotal: number;
  acceptedTotal: number;
  rejectedTotal: number;
  duplicateTotal: number;
  consecutiveFailures: number;
  authRequirement: string;
  requiredEnv: string[];
  docsUrl: string | null;
  permittedUseNote: string | null;
  avgDurationMs: number;
};

type Dashboard = {
  users: { total: number; students: number; admins: number; active: number; profiles: number };
  opportunities: { total: number; active: number; expired: number; verified: number; pending: number; suspicious: number; today: number };
  applications: { total: number; applied: number; preparing: number };
  matches: number;
  sources: Source[];
  agents: { agent: string; runs: number; successes: number; errors: number; avgDurationMs: number; lastRunAt: string }[];
  failedRuns: { id: number; agent: string; summary: string | null; error: string | null; startedAt: string }[];
  security: { latestScan: { id: number; status: string; startedAt: string; finishedAt: string | null; filesScanned: number; summary: Record<string, number>; toolsUsed: { tool: string; status: string; detail?: string }[] } | null; openBySeverity: { severity: string; c: number }[] };
  database: { tables: Record<string, number>; opportunities: { total: number; active: number; expired: number; suspicious: number; pending: number; verified: number; missingSkills: number; duplicateFingerprints: number; staleListings: number }; sources: { total: number; healthy: number; failing: number; unconfigured: number }; integrity: { level: string; message: string }[]; generatedAt: string };
  ai: { mode: string; provider: string; model: string | null; detail: string };
  automation: { lastDiscoveryAt: string | null; lastScanAt: string | null; lastAgentRunAt: string | null; lastAgent: string | null; busy: boolean; schedulerStarted: boolean };
  scheduler: { started: boolean; tickMs: number; discoveryIntervalMinutes: number; securityIntervalHours: number; lastTickAt: string | null; enabled: boolean };
};

type SecurityResponse = {
  latestScan: Dashboard["security"]["latestScan"];
  scans: { id: number; triggeredBy: string; status: string; startedAt: string; finishedAt: string | null; filesScanned: number; summary: Record<string, number>; toolsUsed: { tool: string; status: string; detail?: string }[]; error: string | null }[];
  findings: { id: number; severity: string; category: string; title: string; file: string | null; line: number | null; evidence: string | null; remediation: string | null; tool: string; status: string; firstSeenAt: string; lastSeenAt: string }[];
};

type UsersResponse = { users: { id: number; email: string; fullName: string; role: string; isActive: boolean; createdAt: string; lastLoginAt: string | null; completion: number | null }[] };

const TABS = ["Overview", "Sources", "Agents", "Security", "Users"] as const;
type Tab = (typeof TABS)[number];

const SEVERITY_TONE: Record<string, "danger" | "warning" | "brand" | "neutral"> = { critical: "danger", high: "warning", medium: "brand", low: "neutral" };
const SOURCE_TONE: Record<string, "success" | "warning" | "danger" | "neutral" | "brand"> = { ok: "success", partial: "warning", blocked: "danger", error: "danger", unconfigured: "neutral", idle: "brand" };

export default function AdminPage() {
  const { push } = useToast();
  const [tab, setTab] = useState<Tab>("Overview");
  const [busy, setBusy] = useState<string | null>(null);
  const dash = useApi<Dashboard>("/api/admin/dashboard");
  const security = useApi<SecurityResponse>(tab === "Security" ? "/api/admin/security" : null, [tab]);
  const users = useApi<UsersResponse>(tab === "Users" ? "/api/admin/users" : null, [tab]);

  async function runWorkflow() {
    setBusy("workflow");
    try {
      const res = await api.post<{ result: { discovery: { accepted: number; fetched: number; sourcesRun: number }; verification: { checked: number; verified: number; suspicious: number }; matching: { studentsProcessed: number; notificationsSent: number }; security: { scanId: number; critical: number; high: number } | null } }>("/api/admin/run", { security: true });
      push(`Workflow finished: ${res.result.discovery.accepted} listings accepted from ${res.result.discovery.sourcesRun} source(s); ${res.result.verification.checked} verified; ${res.result.matching.studentsProcessed} student(s) re-matched${res.result.security ? `; security scan #${res.result.security.scanId} (${res.result.security.critical} critical / ${res.result.security.high} high)` : ""}.`, "success");
      dash.refetch();
      if (tab === "Security") security.refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "The workflow failed.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function runSecurityScan(full: boolean) {
    setBusy(full ? "scan-full" : "scan");
    try {
      const res = await api.post<{ scan: { scanId: number; summary: Record<string, number>; tools: { tool: string; status: string }[] } }>("/api/admin/security/scan", { full });
      push(`Security scan #${res.scan.scanId} complete: ${res.scan.summary.critical ?? 0} critical, ${res.scan.summary.high ?? 0} high, ${res.scan.summary.medium ?? 0} medium, ${res.scan.summary.low ?? 0} low.`, "success");
      security.refetch();
      dash.refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "The scan failed.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function setFindingStatus(id: number, status: string) {
    setBusy(`finding-${id}`);
    try {
      await api.patch(`/api/admin/security/findings/${id}`, { status });
      push(`Finding marked ${status.replace("_", " ")}.`, "success");
      security.refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not update the finding.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function toggleSource(key: string, enabled: boolean) {
    setBusy(`source-${key}`);
    try {
      await api.patch(`/api/admin/sources/${key}`, { enabled });
      push(`Source ${key} ${enabled ? "enabled" : "disabled"}.`, "success");
      dash.refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not update the source.", "error");
    } finally {
      setBusy(null);
    }
  }

  const d = dash.data;

  return (
    <div>
      <PageHeader
        title="Admin Dashboard"
        subtitle="Server-side role check enforced on every admin endpoint. This page never receives secrets, and findings are stored with redacted evidence."
        actions={
          <>
            <Button variant="secondary" icon={<RefreshCw size={15} />} onClick={() => dash.refetch()}>
              Refresh
            </Button>
            <Button loading={busy === "workflow"} onClick={runWorkflow} icon={<Play size={15} />}>
              Run automation workflow
            </Button>
          </>
        }
      />

      {dash.error ? <ErrorState message={dash.error.error} onRetry={dash.refetch} /> : null}
      {dash.loading && !d ? <Card><Skeleton lines={6} /></Card> : null}

      <div className="mb-5 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cx("rounded-xl px-3.5 py-2 text-[13px] font-medium transition-colors", tab === t ? "bg-brand text-white" : "border border-line bg-white text-slate-600 hover:bg-surface-2")}>
            {t}
          </button>
        ))}
      </div>

      {d && tab === "Overview" ? (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Registered users" value={d.users.total} hint={`${d.users.students} students · ${d.users.admins} admin(s) · ${d.users.profiles} profile(s)`} icon={<Users size={16} />} />
            <Stat label="Opportunities discovered" value={d.opportunities.total} hint={`${d.opportunities.active} active · ${d.opportunities.today} new today`} icon={<Activity size={16} />} tone="violet" />
            <Stat label="Verified listings" value={d.opportunities.verified} hint={`${d.opportunities.pending} pending · ${d.opportunities.suspicious} suspicious · ${d.opportunities.expired} expired`} icon={<ShieldCheck size={16} />} tone="success" />
            <Stat label="Applications tracked" value={d.applications.total} hint={`${d.applications.applied} confirmed submitted`} icon={<Bot size={16} />} tone="warning" />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <CardTitle title="Automation" subtitle={d.scheduler.started ? "In-process scheduler is running." : "Scheduler is not running in this process — use /api/cron/tick from an external scheduler."} />
              <dl className="space-y-2 text-[13px]">
                {[
                  ["Scheduler enabled", d.scheduler.enabled ? "yes" : "no"],
                  ["Tick interval", `${Math.round(d.scheduler.tickMs / 60000)} min`],
                  ["Discovery interval", `${d.scheduler.discoveryIntervalMinutes} min`],
                  ["Security scan interval", `${d.scheduler.securityIntervalHours} h`],
                  ["Last discovery", fmtRelative(d.automation.lastDiscoveryAt)],
                  ["Last agent run", `${d.automation.lastAgent ?? "—"} · ${fmtRelative(d.automation.lastAgentRunAt)}`],
                  ["Last security scan", fmtRelative(d.automation.lastScanAt)],
                  ["Workflow busy", d.automation.busy ? "yes" : "no"],
                ].map(([k, v]) => (
                  <div key={String(k)} className="flex justify-between gap-3">
                    <dt className="text-muted">{k}</dt>
                    <dd className="font-medium text-ink">{String(v)}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 rounded-xl bg-surface-2 px-3.5 py-3 text-[12px] leading-relaxed text-muted">
                External trigger: <span className="font-mono">POST /api/cron/tick</span> with header <span className="font-mono">x-cron-secret</span> (set <span className="font-mono">CRON_SECRET</span>) or an admin session.
              </p>
            </Card>

            <Card>
              <CardTitle title="AI service" action={<Badge tone={d.ai.mode === "llm" ? "success" : "brand"}>{d.ai.mode === "llm" ? d.ai.provider : "deterministic"}</Badge>} />
              <p className="text-[13px] leading-relaxed text-slate-600">{d.ai.detail}</p>
              {d.ai.model ? <p className="mt-2 font-mono text-[12px] text-muted">{d.ai.model}</p> : null}
              <ul className="mt-4 space-y-1.5">
                {d.database.integrity.map((i, idx) => (
                  <li key={idx} className={cx("rounded-xl px-3.5 py-2.5 text-[12.5px] leading-relaxed", i.level === "warning" ? "border border-amber-200 bg-amber-50 text-amber-900" : i.level === "critical" ? "border border-red-200 bg-red-50 text-red-800" : "border border-line bg-surface-2 text-slate-600")}>
                    {i.message}
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <Card>
            <CardTitle title="Database health" subtitle={`Read-only report generated ${fmtRelative(d.database.generatedAt)} by the Database Intelligence Agent.`} action={<Database size={16} className="text-slate-400" />} />
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">
              {Object.entries(d.database.tables).map(([table, count]) => (
                <div key={table} className="rounded-xl border border-line px-3 py-2">
                  <p className="truncate font-mono text-[11px] text-muted">{table}</p>
                  <p className="mt-0.5 text-[15px] font-semibold text-ink">{count}</p>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[12.5px] text-muted">
              {d.database.opportunities.duplicateFingerprints} duplicate fingerprint group(s) · {d.database.opportunities.missingSkills} listing(s) without skills · {d.database.sources.healthy}/{d.database.sources.total} source(s) healthy.
            </p>
          </Card>

          {d.failedRuns.length > 0 ? (
            <Card>
              <CardTitle title="Recent agent failures" subtitle="Errors are recorded with the agent name and duration; secrets are never logged." />
              <ul className="space-y-2">
                {d.failedRuns.map((r) => (
                  <li key={r.id} className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-red-800">
                    <span className="font-medium">{r.agent}</span> · {fmtDate(r.startedAt, true)}
                    <span className="mt-0.5 block">{r.error ?? r.summary ?? "No error detail recorded."}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      ) : null}

      {d && tab === "Sources" ? (
        <div className="space-y-4">
          {d.sources.map((s) => (
            <Card key={s.key}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[14.5px] font-semibold text-ink">{s.name}</h2>
                    <Badge tone={SOURCE_TONE[s.status] ?? "neutral"}>{s.status}</Badge>
                    <Badge tone={s.authRequirement === "none" ? "success" : "warning"}>{s.authRequirement === "none" ? "no key" : "api key"}</Badge>
                    <span className="font-mono text-[11.5px] text-muted">{s.key}</span>
                  </div>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-slate-600">{s.statusDetail ?? s.permittedUseNote}</p>
                  <div className="mt-2 grid gap-x-6 gap-y-1 text-[12px] text-muted sm:grid-cols-2 lg:grid-cols-4">
                    <span>Last run: {fmtRelative(s.lastRunAt)}</span>
                    <span>Last success: {fmtRelative(s.lastSuccessAt)}</span>
                    <span>Fetched total: {s.fetchedTotal}</span>
                    <span>Accepted total: {s.acceptedTotal}</span>
                    <span>Rejected (filtered): {s.rejectedTotal}</span>
                    <span>Duplicates: {s.duplicateTotal}</span>
                    <span>Consecutive failures: {s.consecutiveFailures}</span>
                    <span>Avg duration: {s.avgDurationMs} ms</span>
                  </div>
                  {s.requiredEnv.length > 0 ? <p className="mt-1.5 text-[12px] text-muted">Required env: <span className="font-mono">{s.requiredEnv.join(", ")}</span></p> : null}
                  {s.lastError ? <p className="mt-1.5 text-[12px] text-red-700">Last error: {s.lastError}</p> : null}
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : null}

      {d && tab === "Agents" ? (
        <div className="space-y-5">
          <Card>
            <CardTitle title="Agent execution statistics" subtitle="Every agent run is logged with status, duration and metrics." />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-[12.5px]">
                <thead className="text-[11.5px] uppercase tracking-wide text-muted">
                  <tr>
                    <th className="px-2 py-2 font-medium">Agent</th>
                    <th className="px-2 py-2 font-medium">Runs</th>
                    <th className="px-2 py-2 font-medium">Success</th>
                    <th className="px-2 py-2 font-medium">Errors</th>
                    <th className="px-2 py-2 font-medium">Avg duration</th>
                    <th className="px-2 py-2 font-medium">Last run</th>
                  </tr>
                </thead>
                <tbody>
                  {d.agents.map((a) => (
                    <tr key={a.agent} className="border-t border-line">
                      <td className="px-2 py-2.5 font-medium text-ink">{a.agent.replace(/_/g, " ")}</td>
                      <td className="px-2 py-2.5">{a.runs}</td>
                      <td className="px-2 py-2.5 text-emerald-700">{a.successes}</td>
                      <td className="px-2 py-2.5 text-red-700">{a.errors}</td>
                      <td className="px-2 py-2.5">{a.avgDurationMs} ms</td>
                      <td className="px-2 py-2.5 text-muted">{fmtRelative(a.lastRunAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {d.agents.length === 0 ? <p className="mt-3 text-[13px] text-muted">No agent has run yet. Trigger the automation workflow above.</p> : null}
          </Card>
        </div>
      ) : null}

      {tab === "Security" ? (
        <div className="space-y-5">
          <Card>
            <CardTitle
              title="Security Audit Agent"
              subtitle="Secret patterns, static code patterns, route-authorisation audit, cookie/repo hygiene and dependency advisories. External tools run only when installed."
              action={
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" loading={busy === "scan"} onClick={() => runSecurityScan(false)}>
                    Quick scan
                  </Button>
                  <Button size="sm" loading={busy === "scan-full"} onClick={() => runSecurityScan(true)}>
                    Full scan
                  </Button>
                </div>
              }
            />
            {security.error ? <ErrorState message={security.error.error} onRetry={security.refetch} /> : null}
            {security.loading && !security.data ? <Skeleton lines={4} /> : null}
            {security.data ? (
              <>
                {security.data.latestScan ? (
                  <div className="mb-4 rounded-2xl border border-line bg-surface-2/70 px-4 py-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="brand">scan #{security.data.latestScan.id}</Badge>
                      <span className="text-[12.5px] text-muted">{fmtDate(security.data.latestScan.startedAt, true)} · {security.data.latestScan.filesScanned} file(s) scanned</span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {Object.entries(security.data.latestScan.summary).map(([sev, count]) => (
                        <Badge key={sev} tone={SEVERITY_TONE[sev] ?? "neutral"}>
                          {count} {sev}
                        </Badge>
                      ))}
                    </div>
                    <ul className="mt-3 space-y-1">
                      {security.data.latestScan.toolsUsed.map((t) => (
                        <li key={t.tool} className="text-[12px] leading-relaxed text-slate-600">
                          <span className="font-medium text-ink">{t.tool}</span> · {t.status}
                          {t.detail ? ` — ${t.detail}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="text-[13px] text-muted">No security scan has been executed yet. Run a quick scan to collect findings.</p>
                )}

                <ul className="space-y-2.5">
                  {security.data.findings.map((f) => (
                    <li key={f.id} className="rounded-2xl border border-line px-4 py-3.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={SEVERITY_TONE[f.severity] ?? "neutral"}>{f.severity}</Badge>
                            <Badge tone="neutral">{f.category}</Badge>
                            <Badge tone={f.status === "open" ? "warning" : f.status === "fixed" ? "success" : "neutral"}>{f.status.replace("_", " ")}</Badge>
                            <span className="font-mono text-[11px] text-muted">{f.tool}</span>
                          </div>
                          <h3 className="mt-1.5 text-[13.5px] font-semibold text-ink">{f.title}</h3>
                          {f.file ? <p className="mt-0.5 font-mono text-[11.5px] text-muted">{f.file}{f.line ? `:${f.line}` : ""}</p> : null}
                          {f.evidence ? <p className="mt-1.5 rounded-lg bg-surface-2 px-3 py-2 font-mono text-[11.5px] leading-relaxed text-slate-600">{f.evidence}</p> : null}
                          {f.remediation ? <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-600"><strong className="font-medium text-ink">Fix:</strong> {f.remediation}</p> : null}
                          <p className="mt-1 text-[11.5px] text-slate-400">First seen {fmtDate(f.firstSeenAt)} · last seen {fmtRelative(f.lastSeenAt)}</p>
                        </div>
                        <div className="flex flex-col gap-1.5">
                          {(["acknowledged", "fixed", "false_positive", "open"] as const).map((status) => (
                            <button key={status} disabled={f.status === status || busy === `finding-${f.id}`} onClick={() => setFindingStatus(f.id, status)} className="rounded-lg border border-line px-2.5 py-1 text-[11.5px] font-medium text-slate-600 transition-colors hover:bg-surface-2 disabled:opacity-40">
                              Mark {status.replace("_", " ")}
                            </button>
                          ))}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
                {security.data.findings.length === 0 && security.data.latestScan ? <p className="mt-3 text-[13px] text-muted">No findings recorded by the last scan.</p> : null}
              </>
            ) : null}
          </Card>

          {security.data && security.data.scans.length > 0 ? (
            <Card>
              <CardTitle title="Scan history" />
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left text-[12.5px]">
                  <thead className="text-[11.5px] uppercase tracking-wide text-muted">
                    <tr>
                      <th className="px-2 py-2 font-medium">Scan</th>
                      <th className="px-2 py-2 font-medium">Trigger</th>
                      <th className="px-2 py-2 font-medium">Started</th>
                      <th className="px-2 py-2 font-medium">Status</th>
                      <th className="px-2 py-2 font-medium">Critical / High</th>
                    </tr>
                  </thead>
                  <tbody>
                    {security.data.scans.map((s) => (
                      <tr key={s.id} className="border-t border-line">
                        <td className="px-2 py-2.5 font-medium text-ink">#{s.id}</td>
                        <td className="px-2 py-2.5 text-muted">{s.triggeredBy}</td>
                        <td className="px-2 py-2.5 text-muted">{fmtDate(s.startedAt, true)}</td>
                        <td className="px-2 py-2.5">{s.status}</td>
                        <td className="px-2 py-2.5">
                          {s.summary.critical ?? 0} / {s.summary.high ?? 0}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}
        </div>
      ) : null}

      {tab === "Users" ? (
        <Card>
          <CardTitle title="Registered users" subtitle="Administrator-only view. Passwords and session tokens are never exposed by any API." />
          {users.error ? <ErrorState message={users.error.error} onRetry={users.refetch} /> : null}
          {users.loading && !users.data ? <Skeleton lines={5} /> : null}
          {users.data ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-[12.5px]">
                <thead className="text-[11.5px] uppercase tracking-wide text-muted">
                  <tr>
                    <th className="px-2 py-2 font-medium">Name</th>
                    <th className="px-2 py-2 font-medium">Email</th>
                    <th className="px-2 py-2 font-medium">Role</th>
                    <th className="px-2 py-2 font-medium">Profile</th>
                    <th className="px-2 py-2 font-medium">Registered</th>
                    <th className="px-2 py-2 font-medium">Last login</th>
                  </tr>
                </thead>
                <tbody>
                  {users.data.users.map((u) => (
                    <tr key={u.id} className="border-t border-line">
                      <td className="px-2 py-2.5 font-medium text-ink">{u.fullName}</td>
                      <td className="px-2 py-2.5 text-muted">{u.email}</td>
                      <td className="px-2 py-2.5">
                        <Badge tone={u.role === "admin" ? "violet" : "brand"}>{u.role}</Badge>
                      </td>
                      <td className="px-2 py-2.5">{u.completion ?? 0}%</td>
                      <td className="px-2 py-2.5 text-muted">{fmtDate(u.createdAt)}</td>
                      <td className="px-2 py-2.5 text-muted">{u.lastLoginAt ? fmtRelative(u.lastLoginAt) : "never"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Card>
      ) : null}

      {d && tab === "Sources" ? (
        <Card className="mt-5">
          <CardTitle title="Enable or disable a source" subtitle="Disabled sources are skipped by discovery without deleting their listings." />
          <div className="flex flex-wrap gap-2">
            {d.sources.map((s) => (
              <Button key={s.key} size="sm" variant="secondary" loading={busy === `source-${s.key}`} onClick={() => toggleSource(s.key, !s.enabled)}>
                {s.enabled ? `Disable ${s.key}` : `Enable ${s.key}`}
              </Button>
            ))}
          </div>
          <p className="mt-2 text-[12px] text-muted">A disabled source is skipped by every discovery run; its existing listings stay in the database.</p>
        </Card>
      ) : null}
    </div>
  );
}
