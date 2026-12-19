# CareerPilot — Autonomous AI Career & Internship Intelligence Platform

CareerPilot discovers **real** internships and jobs from documented public APIs, verifies each listing, scores it against a student profile with deterministic maths, explains the recommendation, prepares the application, and keeps running on a schedule.

It is a single deployable fullstack application:

| Layer | Technology |
| --- | --- |
| Frontend | Next.js 16 App Router (React 19), Tailwind CSS v4, Recharts, Lucide icons |
| Backend | Next.js route handlers under `src/app/api/**` (REST), server-side session auth |
| Database | PostgreSQL + Drizzle ORM (parameterised queries only) |
| AI / agents | TypeScript agent layer (`src/lib/agents/*`) with an LLM provider abstraction (Ollama / OpenAI / Anthropic / Gemini — all optional) |
| Automation | In-process scheduler (`src/instrumentation.ts` → `src/lib/scheduler.ts`) plus `POST /api/cron/tick` for external cron |

> **Architecture note.** The original repository was a bare Next.js + PostgreSQL starter (one landing page, `src/db/index.ts`, `/api/health`, empty `src/db/schema.ts`). It contained **no** authentication, schema, pages or Java/Python services. Rather than introduce a second deployable stack that cannot run in this environment, CareerPilot was implemented on the existing Next.js + PostgreSQL foundation, preserving `/api/health`, the Drizzle pool and the Tailwind wiring. The agent/backend/security requirements from the brief are implemented in full inside this codebase.

---

## 1. What actually works (verified during development)

* **Auth & accounts** — registration, login, logout, scrypt password hashing, server-side sessions (hashed tokens, HttpOnly/SameSite/Secure cookies), password change (+ sign-out everywhere), role-based admin access enforced server-side, rate limiting on login/registration.
* **Student profile** — full profile editor (education, skills, projects, certifications, experience, achievements, links, preferences) with validation, normalisation of skill aliases and a completion score.
* **Resume analysis** — real PDF/DOCX parsing (`unpdf` + `mammoth`), deterministic extraction of skills/education/projects/experience/certifications, weighted resume score, ATS checklist, role suitability, review-before-apply flow.
* **Autonomous discovery** — connectors for Arbeitnow, Remotive, RemoteOK (keyless, live-verified), The Muse, Adzuna, USAJOBS, Greenhouse, Lever and generic RSS. Pagination, retry, timeouts, relevance gate, duplicate detection, per-source health and counters, admin visibility, last-success timestamps.
* **Verification** — HTTP link probes, deadline checks, duplicate flags, fraud heuristics (fee requests, off-platform chat, guaranteed placement, shorteners, personal e-mail domains), scoring, human-readable notes, never auto-deletes.
* **Matching** — deterministic weighted score (defaults 40/25/15/20, configurable per student), component breakdown, matched/missing skills, **separate** eligibility verdict with reasons.
* **Career intelligence** — skill-gap analysis against 10 role profiles with genuine documentation links, project/certification suggestions, deterministic 30/60/90-day roadmaps.
* **Application assistant** — cover letter, e-mail draft, common-question answers and resume suggestions generated only from the student's own profile + the listing's structured data. Cards show the official application link, "Prepare application", and a confirmation step to record submission. No fake auto-submit.
* **Notifications** — high-match and deadline alerts, dedupe keys, in-app delivery (email via Resend when configured).
* **AI chat assistant** — controlled intent router over real DB queries (search with filters, match explanations, skill gaps, resume feedback, cover letter drafts, interview prep). Returns real listings with links.
* **Analytics** — GitHub REST (repos, stars, languages, events), LeetCode public GraphQL (solved, contest rating), Codeforces + LeetCode upcoming contests, all cached with visible fetch timestamps.
* **Admin** — platform totals, source health, agent run statistics, database health/integrity report, security scan history, findings with remediation workflow, registered users.
* **Security audit agent** — secret-pattern scanner, static code-pattern scanner, route-authorisation audit, cookie/repo-hygiene audit, `npm audit` dependency findings, optional gitleaks/semgrep when installed. Evidence is redacted; findings are stored with first/last-seen timestamps.
* **Automation** — scheduler tick (5 min), discovery interval (180 min), verification batch, all-student re-matching, notification sweep, daily security scan, retention cleanup; single-flight guards; every run logged in `agent_runs`.

### Honest limitations (by design, not stub code)

* **The Muse** currently answers HTTP 403 with a Cloudflare challenge from datacenter IPs. The connector reports status `blocked` with that detail and **does not** attempt to bypass it.
* **Adzuna, USAJOBS, Greenhouse, Lever, RSS** stay `unconfigured` until you provide the documented environment variables. No fabricated listings are ever produced for them.
* **Automated application submission** requires an employer-authorised API. None is configured, so `POST /api/opportunities/:id/auto-apply` returns `409` with an explanation and next steps instead of pretending to submit.
* **Email notifications** need `RESEND_API_KEY` + `NOTIFICATION_FROM_EMAIL`; the UI states clearly when e-mail is not configured.
* **LeetCode** has no official public API; the public GraphQL endpoint used by its own profile page is queried without authentication and failures are surfaced as errors.
* **LLM features** are optional. With no provider configured, every agent runs its deterministic engine and the UI says so.

---

## 2. Quick start

```bash
# 1. install dependencies
npm install

# 2. configure environment
cp .env.example .env      # then set DATABASE_URL (and anything else you need)

# 3. create the schema (no migration files needed)
npx drizzle-kit push

# 4. run
npm run dev               # http://localhost:3000
```

Production:

```bash
npm run build && npm run start
```

Windows (PowerShell) works with the same commands; no POSIX-only tooling is required. `psql` is only needed if you want to inspect the database manually.

### Optional: local LLM with Ollama

```bash
ollama pull llama3.1:8b
# in .env
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=llama3.1:8b
```

The **Settings → AI service status** panel probes the provider and shows whether reasoning is active. If Ollama is unreachable the platform silently falls back to deterministic mode (and says so).

### Becoming an administrator

Set `ADMIN_SIGNUP_CODE` in `.env`, then register and enter that code in the “Administrator bootstrap code” field. If the variable is empty, administrator self-registration is disabled. Role checks are enforced on the server for every `/api/admin/**` route.

---

## 3. Environment variables

See `.env.example` for the full annotated list. Summary:

| Group | Variables |
| --- | --- |
| Required | `DATABASE_URL` |
| Server | `ADMIN_SIGNUP_CODE`, `CRON_SECRET`, `ENABLE_SCHEDULER`, `SCHEDULER_TICK_MINUTES`, `DISCOVERY_INTERVAL_MINUTES`, `SECURITY_SCAN_INTERVAL_HOURS` |
| Sources | `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, `ADZUNA_COUNTRY`, `USAJOBS_API_KEY`, `USAJOBS_EMAIL`, `GREENHOUSE_BOARD_TOKENS`, `LEVER_BOARD_TOKENS`, `RSS_FEEDS`, `MUSE_API_KEY` |
| LLM (optional) | `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `GEMINI_API_KEY`, `GEMINI_MODEL` |
| Integrations | `GITHUB_TOKEN`, `RESEND_API_KEY`, `NOTIFICATION_FROM_EMAIL` |

Registration requirements for keyed sources: Adzuna → <https://developer.adzuna.com/>, USAJOBS → <https://developer.usajobs.gov/>, The Muse → <https://www.themuse.com/developers/api/v2>, Greenhouse board tokens come from the company's public board URL, Lever tokens from `jobs.lever.co/<token>`.

---

## 4. Project structure

```
src/
  app/
    page.tsx                     landing page
    login/ register/             auth pages
    (app)/                       authenticated shell + 16 feature pages
    api/
      health/                    liveness + database probe
      auth/[action]/             register | login | logout | me | change-password
      students/[...path]/        profile, preferences, resume, resume/apply, db-report
      opportunities/[...path]/   list, recommendations, saved, sources, detail, discover,
                                 save, prepare, mark-applied, auto-apply
      applications/[...path]/    tracker CRUD, status changes, prepare
      ai/[...path]/              resume/analyze, skills/analyze, roadmap, interview,
                                 career/chat, status
      analytics/[...path]/       github, leetcode, contests
      notifications/[...path]/   list, read, read-all
      admin/[...path]/           dashboard, sources, agents, security, users, run, scan
      cron/[action]/             tick (secret or admin), status
  components/                    UI primitives, shell, charts, opportunity card, explorer
  db/                            Drizzle schema + pool
  lib/
    agents/                      connectors, discovery, verification, matching, resume,
                                 career, application, notification, dbintel, security,
                                 chat, orchestrator, run-log helper
    ai/provider.ts               LLM provider abstraction + health probe
    auth.ts http.ts profile.ts skills.ts weights.ts domains.ts client.ts integrations.ts
    resume-parser.ts scheduler.ts
  instrumentation.ts             starts the in-process scheduler
```

### API surface (all JSON, session-cookie authenticated unless noted)

| Method & path | Purpose |
| --- | --- |
| `GET /api/health` | public liveness + DB probe |
| `POST /api/auth/register` · `login` · `logout` · `change-password` | account lifecycle |
| `GET /api/auth/me` | session, completion, unread count, AI mode |
| `GET/PUT /api/students/profile` | profile read/update |
| `GET/PUT /api/students/preferences` | notification + matching weights |
| `GET/POST /api/students/resume` | active resume/history · upload (multipart) or pasted text |
| `POST /api/students/resume/apply` | copy reviewed resume data into the profile |
| `GET /api/students/db-report` | Database Intelligence report for the caller |
| `GET /api/opportunities` | search/filter/sort/paginate live listings (with your match) |
| `GET /api/opportunities/recommendations` | ranked matches with breakdown + eligibility |
| `GET /api/opportunities/saved` · `sources` | saved list · source health |
| `POST /api/opportunities/discover` | run discovery + verification + matching (throttled per user) |
| `GET /api/opportunities/:id` | detail, match, verification notes, application state |
| `POST/DELETE /api/opportunities/:id/save` | bookmark |
| `POST /api/opportunities/:id/prepare` | generate + store application pack |
| `POST /api/opportunities/:id/mark-applied` | record confirmed external submission |
| `POST /api/opportunities/:id/auto-apply` | `409` — no authorised integration configured |
| `GET/POST /api/applications`, `GET/PATCH/DELETE /api/applications/:id`, `POST /api/applications/:id/status`, `POST /api/applications/prepare` | tracker |
| `GET/POST /api/ai/resume/analyze`, `/api/ai/skills/analyze`, `/api/ai/roadmap`, `GET /api/ai/interview`, `GET/POST /api/ai/career/chat`, `GET /api/ai/status` | AI endpoints |
| `GET /api/analytics/github`, `/leetcode`, `/contests` | cached external analytics |
| `GET/POST /api/notifications`, `POST /api/notifications/:id/read`, `/read-all` | notifications |
| `GET /api/admin/dashboard`, `/sources`, `/agents`, `/security`, `/users` | admin read (admin only) |
| `POST /api/admin/run`, `POST /api/admin/security/scan`, `PATCH /api/admin/security/findings/:id`, `PATCH /api/admin/sources/:key` | admin actions (admin only) |
| `POST /api/cron/tick` | automation trigger (`x-cron-secret` or admin session) |
| `GET /api/cron/status` | scheduler + automation state (admin only) |

Every endpoint validates its body with Zod, derives the user from the session cookie, scopes writes by `user_id` and returns safe error messages.

---

## 5. The ten agents

| Agent | Entry point | Type of work |
| --- | --- | --- |
| Manager / Orchestrator | `lib/agents/orchestrator.ts` | sequential single-flight workflow: discovery → verification → matching → notification → (optional) security → cleanup |
| Internship Discovery | `lib/agents/discovery.ts` + `connectors.ts` | HTTP fetching, normalisation, relevance gate, dedupe, source health |
| Internship Verification | `lib/agents/verification.ts` | link probes, deadline/fraud checks, scoring, explanations |
| Internship Matching | `lib/agents/matching.ts` | deterministic weighted scoring + independent eligibility |
| Resume Analysis | `lib/agents/resume.ts` | deterministic extraction/scoring (+ optional LLM feedback) |
| Career Guidance | `lib/agents/career.ts` | skill gaps, role fits, project/certification suggestions, roadmaps |
| Application Assistant | `lib/agents/application.ts` | cover letter, e-mail, Q&A answers, resume suggestions, interview banks |
| Notification | `lib/agents/notification.ts` | deduped in-app (+ optional e-mail) notifications, deadline sweep, admin security alerts |
| Database Intelligence | `lib/agents/dbintel.ts` | parameterised, ownership-checked student report + platform health |
| Security Audit | `lib/agents/security.ts` | secret/code/route/config scanners + `npm audit` + optional gitleaks/semgrep |

Each run is recorded in `agent_runs` (agent, trigger, status, summary, metrics, duration, error) and surfaced in the admin dashboard.

### Scoring model

```
score = w.skills * skillCoverage
      + w.experience * experienceRatio
      + w.education * educationRatio
      + w.keywords * keywordDomainRatio
```

* Defaults: skills 40, experience 25, education 15, keywords 20 (normalised to 100; editable per student in Settings).
* Skill coverage weights required skills 1.0 and preferred skills 0.5. If a listing states no technical skills at all, a reduced neutral value (0.35) is used and disclosed, so unstated roles never outrank a genuine skills match. Soft skills are excluded from the requirement pool.
* Eligibility is computed **separately** (`eligible`, `likely_eligible`, `not_eligible`, `unknown`) from deadlines, stated experience years, CGPA cut-offs, graduation-year windows and unverifiable requirements (work authorisation, missing CGPA, etc.). A high score never implies eligibility.
* LLMs never produce a score. When configured they may only rephrase an explanation or cover letter from facts already computed, with strict schema validation.

---

## 6. Database

`npx drizzle-kit push` creates these tables (`src/db/schema.ts`):

`users`, `sessions`, `student_profiles`, `resumes`, `preferences`, `sources`, `opportunities`, `opportunity_matches`, `saved_opportunities`, `applications`, `application_events`, `notifications`, `agent_runs`, `security_scans`, `security_findings`, `analytics_cache`, `chat_messages`, `audit_logs`.

Highlights: unique constraints on `(source_key, source_id)`, `(user_id, opportunity_id)` (matches/saved/applications), `(user_id, dedupe_key)` (notifications) and `fingerprint` (security findings); indexes on fingerprint, verification status, posting date, user+score; cascading foreign keys; timestamptz everywhere. Passwords are stored only as scrypt hashes and session tokens only as SHA-256 digests.

---

## 7. Security

* Passwords: `scrypt` with a per-user random salt and a 64-byte derived key; verification is constant-time.
* Sessions: 256-bit random token, stored hashed, 7-day expiry, `HttpOnly`, `SameSite=Lax`, `Secure` in production.
* Authorisation: role checks performed on the server for all admin routes; every student query scoped by the session user id (no id/email/role trusted from the client).
* Injection: all SQL through Drizzle query builders/bound parameters; no string-built SQL; `sql.raw` is flagged by the audit agent.
* XSS: job descriptions and generated text are rendered as text (`white-space: pre-wrap`), never as HTML; `dangerouslySetInnerHTML` is not used and is detected by the scanner.
* Uploads: 5 MB cap, magic-number checks (`%PDF-`, `PK`), PDF/DOCX only, `.doc` rejected, text extracted server-side.
* Rate limits: login (12/10 min/IP), registration (6/10 min/IP), resume analysis (12/h/user), AI chat (30/5 min/user), discovery trigger (1/4 min/user), password change (5/15 min/user).
* Logging: `audit_logs` records auth, profile, resume and admin actions; agent errors are truncated and scrubbed; the security scanner never stores raw secrets (evidence is redacted).
* Untrusted external content: listing text is parsed with regex/heuristics only, is length-capped, and is never evaluated.

Optional tooling: install `gitleaks` and/or `semgrep` and run a **Full scan** from the admin dashboard; `trivy` availability is reported but filesystem/image scans are left to CI (`trivy fs .`). `npm audit` runs as part of every scan.

---

## 8. Background automation

* `src/instrumentation.ts` calls `startScheduler()` when a Node server boots (skipped during builds and when `ENABLE_SCHEDULER=false`).
* Every `SCHEDULER_TICK_MINUTES` (default 5) the scheduler checks whether discovery is due (`DISCOVERY_INTERVAL_MINUTES`, default 180), whether verification/matching/notification should run, and whether a security scan is due (`SECURITY_SCAN_INTERVAL_HOURS`, default 24). A tick with nothing due does no work.
* The browser does **not** need to be open.
* External cron: `curl -X POST -H "x-cron-secret: $CRON_SECRET" http://localhost:3000/api/cron/tick` (add `?force=1` to bypass interval checks).
* Retention: `agent_runs` are pruned after 30 days, `chat_messages` after 90 days, and long-dead listings are deactivated.

---

## 9. Testing performed

Validated during development in this environment:

* `npx next typegen`, `tsc --noEmit`, `npm run build` — all clean.
* Live connector requests from the sandbox: Arbeitnow (HTTP 200, 300 items/page), Remotive (200), RemoteOK (200), Codeforces contests (200), GitHub API (200), LeetCode GraphQL user + contest queries (200), The Muse (403 Cloudflare → recorded as `blocked`).
* Resume parsing was exercised with text input (the API accepts pasted text as well as PDF/DOCX uploads).
* End-to-end data path: register → profile → resume analysis (pasted text) → discovery (281–387 listings accepted from 1012 fetched) → verification (12/12 verified) → matching (200 matches stored) → recommendations → prepare → tracker → status change → notifications, driven through the same API routes the UI uses.
* Access control: admin endpoints were called without an admin session (403), and cross-user notification/application ids (404 from the ownership predicate).

Not covered by automated tests (verify manually before relying on them): real PDF/DOCX with unusual layouts, large feed pages beyond the configured page limits, external mail delivery through Resend, and optional gitleaks/semgrep execution (they are not installed here).

---

## 10. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `DATABASE_URL is required` | `.env` missing or empty; copy `.env.example` and set it. |
| Tables do not exist | Run `npx drizzle-kit push` after setting `DATABASE_URL`. |
| No listings at all | Trigger **Run discovery now**; check the admin Sources tab. The Muse will be `blocked`; keyed sources `unconfigured`. |
| Recommendations empty | Discovery must run first; then matching runs automatically for the triggering user (others on the next scheduler tick). |
| `The Muse … HTTP 403` | Cloudflare challenge against datacenter IPs. Not bypassed by design. |
| LeetCode/GitHub errors | Add the profile URL in My Profile; GitHub without a token allows 60 requests/hour. |
| No notifications | Score is below `notifyMinScore` (default 70) or preferences are off. |
| Scheduler not running | `ENABLE_SCHEDULER=false`, or a serverless runtime that does not keep timers — use `/api/cron/tick`. |
| Email notifications absent | Configure `RESEND_API_KEY` and `NOTIFICATION_FROM_EMAIL`. |
| AI answers look template-like | No LLM configured — deterministic mode is active by design. |
