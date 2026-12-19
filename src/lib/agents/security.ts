import "server-only";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import type { Dirent } from "node:fs";
import path from "node:path";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { securityFindings, securityScans } from "@/db/schema";
import { withAgentRun } from "@/lib/agents/run";

const execFileAsync = promisify(execFile);

export type Severity = "critical" | "high" | "medium" | "low";
export type SecurityFinding = {
  fingerprint: string;
  severity: Severity;
  category: string;
  title: string;
  file?: string | null;
  line?: number | null;
  evidence?: string | null;
  remediation: string;
  tool: string;
};
export type ToolReport = { tool: string; status: string; detail?: string };

const ROOT = process.cwd();
const TEXT_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json|md|yml|yaml|css|sql)$/;
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "dist", "build", "coverage", ".turbo", "public"]);
const SKIP_FILES = new Set(["package-lock.json", "next-env.d.ts"]);

async function walk(dir: string, acc: string[] = [], depth = 0): Promise<string[]> {
  if (depth > 6 || acc.length > 600) return acc;
  let entries: Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await walk(path.join(dir, entry.name), acc, depth + 1);
    } else if (TEXT_EXT.test(entry.name) && !SKIP_FILES.has(entry.name)) {
      acc.push(path.join(dir, entry.name));
    }
    if (acc.length > 600) break;
  }
  return acc;
}

const fp = (parts: string[]) => createHash("sha1").update(parts.join("|")).digest("hex").slice(0, 40);

/** Redacts a secret-ish value so the report never contains usable credentials. */
function redact(value: string): string {
  const v = value.trim();
  if (v.length <= 8) return "[REDACTED]";
  return `${v.slice(0, 3)}${"•".repeat(Math.min(12, v.length - 6))}${v.slice(-3)} [REDACTED ${v.length} chars]`;
}

const SECRET_RULES: { name: string; re: RegExp; severity: Severity; remediation: string }[] = [
  { name: "AWS access key id", re: /AKIA[0-9A-Z]{16}/, severity: "critical", remediation: "Revoke the key in AWS IAM immediately, rotate credentials and load them from environment/secret storage." },
  { name: "Private key block", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/, severity: "critical", remediation: "Remove the key from the repository, rotate it and store it in a secret manager." },
  { name: "OpenAI-style API key", re: /\bsk-[A-Za-z0-9_-]{20,}\b/, severity: "critical", remediation: "Revoke the API key with the provider and move it to an environment variable." },
  { name: "Google API key", re: /\bAIza[0-9A-Za-z\-_]{30,}\b/, severity: "high", remediation: "Rotate the key and restrict it by referrer/IP in Google Cloud Console." },
  { name: "GitHub personal access token", re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/, severity: "critical", remediation: "Revoke the token on GitHub and use short-lived, least-privilege credentials." },
  { name: "Slack token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, severity: "high", remediation: "Revoke the token in the Slack app settings." },
  { name: "Database URL with inline password", re: /postgres(?:ql)?:\/\/[A-Za-z0-9_.-]+:[^\s@"'`]+@[^\s"'`]+/, severity: "critical", remediation: "Rotate the database password and inject the connection string via environment variables only." },
  { name: "Hardcoded password literal", re: /(?:password|passwd|pwd)\s*[:=]\s*["'][^"']{8,}["']/i, severity: "high", remediation: "Replace the literal with a hashed credential stored in the database or a secret manager." },
  { name: "Hardcoded API key/secret literal", re: /(?:api[_-]?key|api[_-]?secret|client[_-]?secret|auth[_-]?token)\s*[:=]\s*["'][A-Za-z0-9_\-]{12,}["']/i, severity: "high", remediation: "Move the value to an environment variable and read it server-side only." },
];

const CODE_RULES: { id: string; re: RegExp; severity: Severity; category: string; title: string; remediation: string }[] = [
  { id: "xss_dangerous_html", re: /dangerouslySetInnerHTML/, severity: "medium", category: "xss", title: "Raw HTML injected into the DOM", remediation: "Sanitise untrusted HTML before rendering or render structured data as React nodes." },
  { id: "eval_usage", re: /\beval\s*\(|new Function\s*\(/, severity: "high", category: "injection", title: "Dynamic code execution (eval/new Function)", remediation: "Remove dynamic code execution; use explicit parsing or dispatch tables." },
  { id: "sql_raw", re: /sql\.raw\s*\(/, severity: "high", category: "injection", title: "sql.raw() bypasses parameter binding", remediation: "Use the sql`` tagged template with bound parameters instead of sql.raw()." },
  { id: "inner_html", re: /\.innerHTML\s*=/, severity: "medium", category: "xss", title: "Direct innerHTML assignment", remediation: "Assign textContent or sanitise the HTML first." },
  { id: "tls_disabled", re: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/, severity: "high", category: "transport", title: "TLS certificate validation disabled", remediation: "Never disable certificate validation outside local test fixtures." },
  { id: "cors_wildcard", re: /Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*['"]/, severity: "medium", category: "misconfiguration", title: "Wildcard CORS origin", remediation: "Restrict origins to the exact application hostnames." },
  { id: "token_in_storage", re: /localStorage\.setItem\s*\(\s*['"][^'"]*(token|jwt|password)/i, severity: "medium", category: "session", title: "Session token stored in localStorage", remediation: "Keep session tokens in HttpOnly, Secure, SameSite cookies." },
  { id: "secret_in_log", re: /console\.(log|info|debug)\s*\([^)]*(password|secret|token|apiKey|api_key)/i, severity: "medium", category: "logging", title: "Potentially sensitive value written to logs", remediation: "Remove the value from the log statement or mask it." },
];

const PUBLIC_ROUTE_FILES = new Set(["/api/health", "/api/auth/login", "/api/auth/register", "/api/auth/google", "/api/auth/google/callback", "/api/cron/tick"]);

async function scanFiles(findings: SecurityFinding[]): Promise<{ filesScanned: number }> {
  const files = await walk(ROOT);
  let scanned = 0;
  for (const file of files) {
    if (file.includes(`${path.sep}.env`)) continue; // never read real env files into reports
    let content: string;
    try {
      content = await fs.readFile(file, "utf8");
    } catch {
      continue;
    }
    if (content.length > 800_000) continue;
    const rel = path.relative(ROOT, file).split(path.sep).join("/");
    // Documentation uses credential placeholders and the scanner file itself defines
    // detection patterns, so both would only produce false positives.
    if (rel.endsWith(".md") || rel === "src/lib/agents/security.ts") continue;
    scanned += 1;
    const lines = content.split("\n");

    lines.forEach((lineText, idx) => {
      const line = idx + 1;
      // skip lines that only reference environment variables
      const envOnly = /process\.env\.[A-Z0-9_]+/.test(lineText) && !/["'][A-Za-z0-9_\-]{16,}["']/.test(lineText);
      if (!envOnly) {
        for (const rule of SECRET_RULES) {
          const m = lineText.match(rule.re);
          if (m) {
            // Ignore documentation placeholders
            if (/(your|example|placeholder|xxxx|\.\.\.|<|changeme|:password@|:user@)/i.test(m[0])) continue;
            findings.push({
              fingerprint: fp(["secret", rule.name, rel, m[0].slice(0, 12)]),
              severity: rule.severity,
              category: "secrets",
              title: `${rule.name} found in source`,
              file: rel,
              line,
              evidence: redact(m[0]),
              remediation: rule.remediation,
              tool: "careerpilot-secret-scanner",
            });
          }
        }
      }
      for (const rule of CODE_RULES) {
        if (rule.re.test(lineText)) {
          findings.push({
            fingerprint: fp(["code", rule.id, rel]),
            severity: rule.severity,
            category: rule.category,
            title: rule.title,
            file: rel,
            line,
            evidence: lineText.trim().slice(0, 160).replace(/(["'])([A-Za-z0-9_\-]{20,})\1/g, "$1[REDACTED]$1"),
            remediation: rule.remediation,
            tool: "careerpilot-code-scanner",
          });
        }
      }
    });
  }
  return { filesScanned: scanned };
}

/** Route-authorisation audit: every non-public API route must enforce auth or a cron secret. */
async function auditRoutes(findings: SecurityFinding[]): Promise<number> {
  const apiDir = path.join(ROOT, "src", "app", "api");
  const files = await walk(apiDir);
  const routeFiles = files.filter((f) => f.endsWith("route.ts") || f.endsWith("route.js"));
  let audited = 0;
  for (const file of routeFiles) {
    const content = await fs.readFile(file, "utf8").catch(() => "");
    if (!content) continue;
    audited += 1;
    const rel = path.relative(ROOT, file).split(path.sep).join("/");
    const routePath = "/" + path.relative(path.join(ROOT, "src", "app"), path.dirname(file)).split(path.sep).join("/");
    const normalised = routePath.replace(/\[\.\.\.[^\]]+\]/g, "*").replace(/\[[^\]]+\]/g, "*");
    if (PUBLIC_ROUTE_FILES.has(normalised)) continue;
    const guarded = /getSessionUser|requireAdmin|CRON_SECRET|x-cron-secret|cronAuthorized|requireUser/.test(content);
    if (!guarded) {
      findings.push({
        fingerprint: fp(["route_auth", rel]),
        severity: "high",
        category: "access_control",
        title: "API route has no visible authentication or authorization check",
        file: rel,
        line: 1,
        evidence: "No getSessionUser()/requireAdmin()/cron-secret check was found in this route handler.",
        remediation: "Authenticate the caller on the server, load the user from the session and authorise the specific resource before returning data.",
        tool: "careerpilot-route-audit",
      });
    }
  }
  return audited;
}

async function auditCookieConfig(findings: SecurityFinding[]): Promise<void> {
  const authFile = path.join(ROOT, "src", "lib", "auth.ts");
  const content = await fs.readFile(authFile, "utf8").catch(() => "");
  if (!content) return;
  const checks: { ok: boolean; title: string; remediation: string }[] = [
    { ok: /httpOnly:\s*true/.test(content), title: "Session cookie is missing httpOnly", remediation: "Set httpOnly: true on the session cookie so JavaScript cannot read it." },
    { ok: /sameSite:\s*['"](lax|strict)['"]/.test(content), title: "Session cookie is missing a SameSite policy", remediation: "Set sameSite: 'lax' or 'strict' to limit CSRF exposure." },
    { ok: /secure:\s*process\.env\.NODE_ENV\s*===\s*['"]production['"]|secure:\s*true/.test(content), title: "Session cookie is not marked Secure in production", remediation: "Set secure: true in production so the cookie is only sent over HTTPS." },
  ];
  for (const c of checks) {
    if (!c.ok) {
      findings.push({
        fingerprint: fp(["cookie", c.title]),
        severity: "high",
        category: "session",
        title: c.title,
        file: "src/lib/auth.ts",
        line: null,
        evidence: "Static inspection of the cookie helper.",
        remediation: c.remediation,
        tool: "careerpilot-config-audit",
      });
    }
  }
}

async function auditRepoHygiene(findings: SecurityFinding[]): Promise<void> {
  const gitignore = await fs.readFile(path.join(ROOT, ".gitignore"), "utf8").catch(() => null);
  if (gitignore === null) {
    findings.push({
      fingerprint: fp(["gitignore", "missing"]),
      severity: "medium",
      category: "secrets",
      title: "No .gitignore found — .env files could be committed",
      file: ".gitignore",
      line: null,
      evidence: "The file does not exist in the project root.",
      remediation: "Add a .gitignore that excludes .env*, node_modules and build output.",
      tool: "careerpilot-config-audit",
    });
  } else if (!/^\.env/m.test(gitignore) && !/\*\.env/.test(gitignore)) {
    findings.push({
      fingerprint: fp(["gitignore", "env"]),
      severity: "high",
      category: "secrets",
      title: ".gitignore does not exclude .env files",
      file: ".gitignore",
      line: null,
      evidence: "No .env pattern present.",
      remediation: "Add `.env*` (with a `!.env.example` exception) to .gitignore.",
      tool: "careerpilot-config-audit",
    });
  }
  const envExample = await fs.readFile(path.join(ROOT, ".env.example"), "utf8").catch(() => null);
  if (envExample && /postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/.test(envExample)) {
    const m = envExample.match(/postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@[^\s]+/);
    findings.push({
      fingerprint: fp(["env_example", "db_url"]),
      severity: "low",
      category: "secrets",
      title: ".env.example contains a connection string with a password",
      file: ".env.example",
      line: null,
      evidence: m ? redact(m[0]) : null,
      remediation: "Use a placeholder such as postgresql://USER:PASSWORD@HOST:PORT/DB in .env.example.",
      tool: "careerpilot-config-audit",
    });
  }
}

async function auditDependencies(findings: SecurityFinding[], tools: ToolReport[]): Promise<void> {
  try {
    const { stdout } = await execFileAsync("npm", ["audit", "--json", "--omit=dev"], { cwd: ROOT, timeout: 90_000, maxBuffer: 8 * 1024 * 1024 });
    parseNpmAudit(stdout, findings, tools);
  } catch (e) {
    const err = e as { stdout?: string; message?: string };
    if (err.stdout) parseNpmAudit(err.stdout, findings, tools);
    else tools.push({ tool: "npm audit", status: "failed", detail: err.message?.slice(0, 200) ?? "npm audit could not be executed" });
  }
}

function parseNpmAudit(stdout: string, findings: SecurityFinding[], tools: ToolReport[]) {
  try {
    const json = JSON.parse(stdout) as { vulnerabilities?: Record<string, { severity?: string; via?: (string | { title?: string; url?: string; severity?: string })[]; fixAvailable?: unknown; range?: string }> };
    const vulns = json.vulnerabilities ?? {};
    let count = 0;
    for (const [pkg, v] of Object.entries(vulns)) {
      const sev = (v.severity ?? "low").toLowerCase();
      if (!["critical", "high", "medium", "low"].includes(sev)) continue;
      if (sev === "low") continue; // keep the report focused; low findings are noisy in transitive chains
      const advisories = (v.via ?? []).filter((x): x is { title?: string; url?: string } => typeof x === "object").map((x) => x.title ?? x.url ?? "").filter(Boolean);
      count += 1;
      findings.push({
        fingerprint: fp(["npm_audit", pkg, sev]),
        severity: sev as Severity,
        category: "dependency",
        title: `Vulnerable dependency: ${pkg} (${sev})`,
        file: "package-lock.json",
        line: null,
        evidence: `${advisories.slice(0, 2).join("; ") || "Transitive vulnerability reported by npm audit"}${v.range ? ` · affected range ${v.range}` : ""}`.slice(0, 400),
        remediation: v.fixAvailable ? "Run `npm audit fix` or upgrade the parent dependency to a patched version." : "No automatic fix is available; evaluate replacing or pinning the dependency and mitigating the vulnerable code path.",
        tool: "npm audit",
      });
    }
    tools.push({ tool: "npm audit", status: "ran", detail: `${Object.keys(vulns).length} vulnerable package(s) reported, ${count} recorded at medium severity or above.` });
  } catch {
    tools.push({ tool: "npm audit", status: "failed", detail: "Could not parse npm audit output." });
  }
}

/** Runs optional external scanners when the binary is actually installed. */
async function auditWithExternalTools(findings: SecurityFinding[], tools: ToolReport[], run: boolean): Promise<void> {
  const candidates: { tool: string; bin: string; args: string[]; parse: (out: string) => SecurityFinding[] }[] = [
    {
      tool: "gitleaks",
      bin: "gitleaks",
      args: ["detect", "--no-git", "--source", ".", "--report-format", "json", "--report-path", "/dev/stdout", "--redact"],
      parse: (out) => {
        try {
          const arr = JSON.parse(out) as { RuleID?: string; Description?: string; File?: string; StartLine?: number }[];
          return arr.slice(0, 40).map((g) => ({
            fingerprint: fp(["gitleaks", g.RuleID ?? "", g.File ?? ""]),
            severity: "high" as Severity,
            category: "secrets",
            title: `gitleaks: ${g.RuleID ?? "secret detected"}`,
            file: g.File ?? null,
            line: g.StartLine ?? null,
            evidence: g.Description?.slice(0, 200) ?? "Reported by gitleaks (values redacted).",
            remediation: "Remove the secret from history, rotate it and load it from environment variables.",
            tool: "gitleaks",
          }));
        } catch {
          return [];
        }
      },
    },
    {
      tool: "semgrep",
      bin: "semgrep",
      args: ["--config", "p/security-audit", "--json", "--quiet", "--timeout", "120", "src"],
      parse: (out) => {
        try {
          const json = JSON.parse(out) as { results?: { check_id?: string; path?: string; start?: { line?: number }; extra?: { message?: string; severity?: string } }[] };
          return (json.results ?? []).slice(0, 60).map((r) => ({
            fingerprint: fp(["semgrep", r.check_id ?? "", r.path ?? ""]),
            severity: (r.extra?.severity?.toLowerCase() === "error" ? "high" : r.extra?.severity?.toLowerCase() === "warning" ? "medium" : "low") as Severity,
            category: "sast",
            title: `semgrep: ${r.check_id ?? "rule match"}`,
            file: r.path ?? null,
            line: r.start?.line ?? null,
            evidence: (r.extra?.message ?? "").slice(0, 240),
            remediation: "Review the rule documentation and fix the reported code path.",
            tool: "semgrep",
          }));
        } catch {
          return [];
        }
      },
    },
  ];

  for (const c of candidates) {
    try {
      await execFileAsync("which", [c.bin], { timeout: 5000 });
    } catch {
      tools.push({ tool: c.tool, status: "not_installed", detail: `${c.tool} is not installed in this environment; the built-in scanners were used instead.` });
      continue;
    }
    if (!run) {
      tools.push({ tool: c.tool, status: "skipped", detail: `${c.tool} is installed; external scans run only on manual full scans.` });
      continue;
    }
    try {
      const { stdout } = await execFileAsync(c.bin, c.args, { cwd: ROOT, timeout: 180_000, maxBuffer: 12 * 1024 * 1024 });
      const parsed = c.parse(stdout);
      findings.push(...parsed);
      tools.push({ tool: c.tool, status: "ran", detail: `${parsed.length} finding(s) reported by ${c.tool}.` });
    } catch (e) {
      const err = e as { stdout?: string; message?: string };
      const parsed = err.stdout ? c.parse(err.stdout) : [];
      if (parsed.length > 0) findings.push(...parsed);
      tools.push({ tool: c.tool, status: parsed.length > 0 ? "ran" : "failed", detail: (err.message ?? "execution failed").slice(0, 200) });
    }
  }
  // Trivy is optional and heavy; report availability only
  try {
    await execFileAsync("which", ["trivy"], { timeout: 5000 });
    tools.push({ tool: "trivy", status: run ? "available_not_run" : "skipped", detail: "trivy is installed. Filesystem/image scans are intentionally not executed from the web process; run `trivy fs .` in CI." });
  } catch {
    tools.push({ tool: "trivy", status: "not_installed", detail: "trivy is not installed in this environment." });
  }
}

export type SecurityScanResult = {
  scanId: number;
  summary: Record<string, number>;
  findings: SecurityFinding[];
  tools: ToolReport[];
  filesScanned: number;
};

/** Security Audit Agent: real scanners, redacted evidence, auditable history. */
export async function runSecurityScan(opts: { triggeredBy?: string; full?: boolean } = {}): Promise<SecurityScanResult> {
  const { result } = await withAgentRun("security_audit", { triggeredBy: opts.triggeredBy ?? "manual" }, async (log) => {
    const [scanRow] = await db.insert(securityScans).values({ triggeredBy: opts.triggeredBy ?? "manual", status: "running" }).returning({ id: securityScans.id });
    const scanId = scanRow!.id;
    const findings: SecurityFinding[] = [];
    const tools: ToolReport[] = [];
    let filesScanned = 0;
    let routesAudited = 0;

    try {
      const fileResult = await scanFiles(findings);
      filesScanned = fileResult.filesScanned;
      tools.push({ tool: "careerpilot-secret-scanner", status: "ran", detail: `${filesScanned} source file(s) scanned for ${SECRET_RULES.length} credential patterns (values redacted).` });
      tools.push({ tool: "careerpilot-code-scanner", status: "ran", detail: `${CODE_RULES.length} static code patterns evaluated.` });
      routesAudited = await auditRoutes(findings);
      tools.push({ tool: "careerpilot-route-audit", status: "ran", detail: `${routesAudited} API route handler(s) checked for server-side auth guards.` });
      await auditCookieConfig(findings);
      await auditRepoHygiene(findings);
      tools.push({ tool: "careerpilot-config-audit", status: "ran", detail: "Session-cookie flags and repository hygiene checked." });
      await auditDependencies(findings, tools);
      await auditWithExternalTools(findings, tools, Boolean(opts.full));
    } catch (e) {
      tools.push({ tool: "scanner", status: "failed", detail: e instanceof Error ? e.message.slice(0, 200) : "unknown scanner failure" });
    }

    // de-duplicate by fingerprint
    const unique = new Map<string, SecurityFinding>();
    for (const f of findings) if (!unique.has(f.fingerprint)) unique.set(f.fingerprint, f);
    const list = [...unique.values()];

    const summary = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const f of list) summary[f.severity] += 1;

    // persist (upsert) findings; keep the audit trail without deleting resolved items
    const now = new Date();
    for (const f of list) {
      await db
        .insert(securityFindings)
        .values({
          scanId,
          fingerprint: f.fingerprint,
          severity: f.severity,
          category: f.category,
          title: f.title.slice(0, 190),
          file: f.file ?? null,
          line: f.line ?? null,
          evidence: f.evidence ?? null,
          remediation: f.remediation,
          tool: f.tool,
          status: "open",
          firstSeenAt: now,
          lastSeenAt: now,
        })
        .onConflictDoUpdate({
          target: securityFindings.fingerprint,
          set: {
            scanId,
            severity: f.severity,
            title: f.title.slice(0, 190),
            evidence: f.evidence ?? null,
            remediation: f.remediation,
            lastSeenAt: now,
            status: sql`case when ${securityFindings.status} in ('fixed','false_positive','acknowledged') then ${securityFindings.status} else 'open' end`,
          },
        });
    }
    // findings previously recorded that were not re-observed are marked as not-seen (kept for audit)
    if (list.length > 0) {
      await db
        .update(securityFindings)
        .set({ lastSeenAt: now })
        .where(inArray(securityFindings.fingerprint, list.map((f) => f.fingerprint)));
    }

    await db
      .update(securityScans)
      .set({ status: "completed", toolsUsed: tools, filesScanned, summary, finishedAt: new Date() })
      .where(eq(securityScans.id, scanId));

    log(
      `Security scan #${scanId}: ${summary.critical} critical, ${summary.high} high, ${summary.medium} medium, ${summary.low} low finding(s) across ${filesScanned} file(s) and ${routesAudited} API route(s).`,
      { ...summary, filesScanned, routesAudited, scanId },
    );
    return { scanId, summary, findings: list, tools, filesScanned } satisfies SecurityScanResult;
  });
  return result;
}

export async function latestScan() {
  const rows = await db.select().from(securityScans).orderBy(sql`${securityScans.startedAt} desc`).limit(1);
  return rows[0] ?? null;
}

export async function listFindings(status?: string) {
  const rows = status
    ? await db.select().from(securityFindings).where(eq(securityFindings.status, status)).orderBy(sql`${securityFindings.lastSeenAt} desc`).limit(200)
    : await db.select().from(securityFindings).orderBy(sql`${securityFindings.lastSeenAt} desc`).limit(200);
  return rows;
}
