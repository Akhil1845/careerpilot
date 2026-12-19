import "server-only";
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { opportunities, type Opportunity } from "@/db/schema";
import { withAgentRun } from "@/lib/agents/run";
import { resolveAndAssertPublicUrl, safeExternalFetch } from "@/lib/ssrf";
import { isSafeHttpUrl } from "@/lib/url";

export type VerificationNote = { code: string; level: "info" | "warning" | "critical"; message: string };
export type VerificationOutcome = {
  status: "verified" | "pending_verification" | "suspicious" | "expired" | "rejected" | "discovered";
  score: number;
  linkStatus: string;
  notes: VerificationNote[];
};

const SUSPICIOUS_PATTERNS: { code: string; re: RegExp; message: string }[] = [
  { code: "fee_request", re: /\b(registration fee|security deposit|pay(?:ment)? (?:a )?fee|training fee|refundable deposit|processing charge)\b/i, message: "Listing mentions a fee or deposit. Legitimate employers do not charge candidates to apply." },
  { code: "off_platform_chat", re: /\b(whatsapp|telegram|dm me on|contact on signal)\b/i, message: "Recruitment asks candidates to continue on WhatsApp/Telegram, a common recruitment-fraud pattern." },
  { code: "guaranteed_placement", re: /\b(guaranteed (?:job|placement|selection)|100% placement|direct joining without interview)\b/i, message: "Guaranteed placement / no-interview claims are not credible for a genuine employer." },
  { code: "unrealistic_pay", re: /\b(earn (?:up to )?(?:₹|\$)?\s?\d{2,3},?000\s*(?:per|\/)\s*(?:day|week)|daily payout|instant payout)\b/i, message: "Unrealistic daily/weekly pay claim." },
  { code: "personal_email", re: /\b[a-z0-9._%+-]+@(gmail|yahoo|outlook|hotmail|rediffmail)\.com\b/i, message: "A free personal email address is used for recruitment contact instead of a company domain." },
];

const SHORTENERS = /(bit\.ly|tinyurl\.com|t\.co|goo\.gl|rb\.gy|adf\.ly|shorturl|linktr\.ee|cutt\.ly)/i;

export function analyseListing(opp: Pick<Opportunity, "title" | "company" | "description" | "externalUrl" | "deadline" | "requiredSkills" | "duplicateOf" | "sourceName">, now = new Date()): VerificationNote[] {
  const notes: VerificationNote[] = [];
  const text = `${opp.title}\n${opp.description}`;

  if (!opp.company || opp.company.trim().length < 2) notes.push({ code: "missing_company", level: "warning", message: "The source did not provide a company name, so the employer cannot be identified." });
  if (!opp.description || opp.description.trim().length < 120) notes.push({ code: "thin_description", level: "warning", message: "The listing has very little description text, so role requirements cannot be assessed." });
  if (!isSafeHttpUrl(opp.externalUrl)) notes.push({ code: "invalid_application_url", level: "critical", message: "The application link is not a valid http(s) URL." });
  else if (!opp.externalUrl.startsWith("https://")) notes.push({ code: "insecure_application_url", level: "warning", message: "The application link is not served over HTTPS." });
  if (SHORTENERS.test(opp.externalUrl)) notes.push({ code: "url_shortener", level: "critical", message: "The application link uses a URL shortener, so the real destination cannot be confirmed." });
  if (opp.deadline && opp.deadline.getTime() < now.getTime()) notes.push({ code: "deadline_passed", level: "critical", message: `The stated application deadline (${opp.deadline.toISOString().slice(0, 10)}) has passed.` });
  if (opp.duplicateOf) notes.push({ code: "duplicate_listing", level: "info", message: `The same role appears to be listed earlier as opportunity #${opp.duplicateOf}; the original listing is kept as the primary record.` });

  for (const p of SUSPICIOUS_PATTERNS) {
    if (p.re.test(text)) notes.push({ code: p.code, level: "critical", message: p.message });
  }

  if (opp.requiredSkills.length === 0) notes.push({ code: "no_skills_extracted", level: "info", message: "No technical skills could be extracted from this listing." });
  notes.push({
    code: "company_not_verified",
    level: "info",
    message: "Automated checks only validate the listing data and link. The employer's legal status has not been independently confirmed.",
  });
  return notes;
}

/** Live link probe with SSRF checks on initial URLs and redirects. Never bypasses provider restrictions. */
export async function probeLink(url: string): Promise<{ status: string; detail: string }> {
  const precheck = await resolveAndAssertPublicUrl(url);
  if (!precheck.ok) return { status: "invalid", detail: precheck.reason };
  try {
    const res = await safeExternalFetch(
      url,
      {
        method: "GET",
        headers: { range: "bytes=0-0", "user-agent": "CareerPilot-LinkCheck/1.0 (+listing verification)" },
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      },
      3,
    );
    // drain a tiny amount and discard; we never store third-party content here
    await res.body?.cancel().catch(() => undefined);
    if (res.status >= 200 && res.status < 300) return { status: "reachable", detail: `HTTP ${res.status}` };
    if ([401, 403, 405, 406, 429].includes(res.status)) return { status: "restricted", detail: `HTTP ${res.status} (provider restricts automated access)` };
    if (res.status === 404 || res.status === 410) return { status: "not_found", detail: `HTTP ${res.status}` };
    return { status: "unreachable", detail: `HTTP ${res.status}` };
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 120) : "request failed";
    if (/private or reserved|non-public URL|Too many redirects/i.test(msg)) return { status: "invalid", detail: msg };
    return { status: "unreachable", detail: msg };
  }
}

export async function verifyOne(opp: Opportunity, opts: { checkLink: boolean }): Promise<VerificationOutcome> {
  const now = new Date();
  const notes = analyseListing(opp, now);
  let linkStatus = opp.linkStatus ?? "unchecked";
  let linkDetail = "";

  const deadlinePassed = Boolean(opp.deadline && opp.deadline.getTime() < now.getTime());
  const structurallySuspicious = notes.some((n) => n.level === "critical" && n.code !== "deadline_passed");

  if (opts.checkLink && !structurallySuspicious && !deadlinePassed) {
    const probe = await probeLink(opp.externalUrl);
    linkStatus = probe.status;
    linkDetail = probe.detail;
    if (probe.status === "invalid") {
      notes.push({ code: "unsafe_application_url", level: "critical", message: `The application link failed safety validation (${probe.detail}).` });
    } else if (probe.status === "not_found") {
      notes.push({ code: "link_not_found", level: "critical", message: `The application link returned ${probe.detail}. The posting may have been removed.` });
    } else if (probe.status === "unreachable") {
      notes.push({ code: "link_unreachable", level: "warning", message: `The application link could not be reached during verification (${probe.detail}).` });
    } else if (probe.status === "restricted") {
      notes.push({ code: "link_restricted", level: "info", message: `The provider blocks automated link checks (${probe.detail}); a human must open the link to confirm. CareerPilot does not bypass this.` });
    } else if (probe.status === "reachable") {
      notes.push({ code: "link_reachable", level: "info", message: `The application link responded successfully (${probe.detail}).` });
    }
  }

  const critical = notes.filter((n) => n.level === "critical");
  const warnings = notes.filter((n) => n.level === "warning");

  let score = 100;
  score -= critical.length * 30;
  score -= warnings.length * 12;
  if (linkStatus === "reachable") score += 0;
  else if (linkStatus === "restricted" || linkStatus === "unchecked") score -= 5;
  else score -= 20;
  score = Math.max(0, Math.min(100, score));

  let status: VerificationOutcome["status"];
  if (deadlinePassed || linkStatus === "not_found") status = "expired";
  else if (critical.length > 0) status = "suspicious";
  else if (warnings.length > 0 || linkStatus !== "reachable") status = "pending_verification";
  else status = "verified";

  return { status, score, linkStatus: `${linkStatus}${linkDetail ? ` (${linkDetail})` : ""}`.slice(0, 180), notes };
}

/** Verification Agent batch: verifies listings that were never checked or are stale. */
export async function verifyOpportunities(opts: { limit?: number; onlyIds?: number[]; checkLinks?: boolean; triggeredBy?: string } = {}) {
  const limit = Math.min(opts.limit ?? 60, 150);
  const { result } = await withAgentRun("internship_verification", { triggeredBy: opts.triggeredBy ?? "system" }, async (log) => {
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const where = opts.onlyIds?.length
      ? inArray(opportunities.id, opts.onlyIds)
      : and(
          eq(opportunities.isActive, true),
          or(isNull(opportunities.verifiedAt), lt(opportunities.verifiedAt, cutoff))!,
        );
    const batch = await db.select().from(opportunities).where(where).orderBy(sql`${opportunities.firstSeenAt} desc`).limit(limit);

    let verified = 0;
    let suspicious = 0;
    let expired = 0;
    let pending = 0;
    // small concurrency pool so we do not flood providers with link probes
    const concurrency = 6;
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, batch.length) }, async () => {
      while (cursor < batch.length) {
        const idx = cursor++;
        const opp = batch[idx]!;
        const outcome = await verifyOne(opp, { checkLink: opts.checkLinks ?? true });
        await db
          .update(opportunities)
          .set({
            verificationStatus: outcome.status,
            verificationScore: outcome.score,
            verificationNotes: outcome.notes,
            linkStatus: outcome.linkStatus,
            verifiedAt: new Date(),
            isActive: outcome.status !== "expired" ? opp.isActive : false,
          })
          .where(eq(opportunities.id, opp.id));
        if (outcome.status === "verified") verified += 1;
        else if (outcome.status === "suspicious") suspicious += 1;
        else if (outcome.status === "expired") expired += 1;
        else pending += 1;
      }
    });
    await Promise.all(workers);

    log(`Verified ${batch.length} listing(s): ${verified} verified, ${pending} pending, ${suspicious} suspicious, ${expired} expired.`, {
      checked: batch.length,
      verified,
      pending,
      suspicious,
      expired,
      linksProbed: (opts.checkLinks ?? true) ? batch.length : 0,
    });
    return { checked: batch.length, verified, pending, suspicious, expired };
  });
  return result;
}
