import {
  pgTable,
  serial,
  text,
  varchar,
  timestamp,
  jsonb,
  boolean,
  integer,
  real,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

/** ---------------------------------- identity ---------------------------------- */

export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    email: varchar("email", { length: 320 }).notNull(),
    passwordHash: text("password_hash").notNull(),
    hasPassword: boolean("has_password").notNull().default(true),
    googleSub: varchar("google_sub", { length: 120 }),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    fullName: varchar("full_name", { length: 160 }).notNull(),
    role: varchar("role", { length: 20 }).notNull().default("student"),
    isActive: boolean("is_active").notNull().default(true),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("users_email_unique").on(t.email), uniqueIndex("users_google_sub_unique").on(t.googleSub)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: varchar("token_hash", { length: 128 }).notNull(),
    userAgent: varchar("user_agent", { length: 300 }),
    ip: varchar("ip", { length: 64 }),
    rememberMe: boolean("remember_me").notNull().default(false),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("sessions_token_unique").on(t.tokenHash), index("sessions_user_idx").on(t.userId)],
);

export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: varchar("token_hash", { length: 128 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("password_reset_token_unique").on(t.tokenHash), index("password_reset_user_idx").on(t.userId)],
);

export const emailVerificationTokens = pgTable(
  "email_verification_tokens",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: varchar("token_hash", { length: 128 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("email_verify_token_unique").on(t.tokenHash), index("email_verify_user_idx").on(t.userId)],
);

/** ---------------------------------- profile ---------------------------------- */

export const studentProfiles = pgTable(
  "student_profiles",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    phone: varchar("phone", { length: 40 }),
    college: varchar("college", { length: 200 }),
    degree: varchar("degree", { length: 120 }),
    branch: varchar("branch", { length: 120 }),
    graduationYear: integer("graduation_year"),
    cgpa: real("cgpa"),
    location: varchar("location", { length: 160 }),
    preferredLocations: jsonb("preferred_locations").$type<string[]>().notNull().default([]),
    workModes: jsonb("work_modes").$type<string[]>().notNull().default([]),
    preferredDomains: jsonb("preferred_domains").$type<string[]>().notNull().default([]),
    technicalSkills: jsonb("technical_skills").$type<string[]>().notNull().default([]),
    softSkills: jsonb("soft_skills").$type<string[]>().notNull().default([]),
    projects: jsonb("projects")
      .$type<{ title: string; description: string; technologies: string[]; link?: string; deploymentUrl?: string }[]>()
      .notNull()
      .default([]),
    certifications: jsonb("certifications")
      .$type<{ name: string; issuer?: string; year?: string; url?: string }[]>()
      .notNull()
      .default([]),
    experience: jsonb("experience")
      .$type<{ company: string; role: string; period?: string; description?: string }[]>()
      .notNull()
      .default([]),
    achievements: jsonb("achievements").$type<string[]>().notNull().default([]),
    githubUrl: varchar("github_url", { length: 300 }),
    linkedinUrl: varchar("linkedin_url", { length: 300 }),
    leetcodeUrl: varchar("leetcode_url", { length: 300 }),
    portfolioUrl: varchar("portfolio_url", { length: 300 }),
    otherProfileUrl: varchar("other_profile_url", { length: 300 }),
    targetRole: varchar("target_role", { length: 120 }),
    yearsExperience: real("years_experience").notNull().default(0),
    headline: varchar("headline", { length: 200 }),
    completion: integer("completion").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("student_profiles_user_unique").on(t.userId)],
);

export const resumes = pgTable(
  "resumes",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    filename: varchar("filename", { length: 255 }).notNull(),
    mimeType: varchar("mime_type", { length: 120 }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    extractedText: text("extracted_text").notNull(),
    analysis: jsonb("analysis").$type<Record<string, unknown>>().notNull().default({}),
    score: integer("score").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("resumes_user_idx").on(t.userId)],
);

export const preferences = pgTable(
  "preferences",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    inAppNotifications: boolean("in_app_notifications").notNull().default(true),
    emailNotifications: boolean("email_notifications").notNull().default(false),
    notifyMinScore: integer("notify_min_score").notNull().default(70),
    securityAlerts: boolean("security_alerts").notNull().default(true),
    matchWeights: jsonb("match_weights")
      .$type<{ skills: number; experience: number; education: number; keywords: number }>()
      .notNull()
      .default({ skills: 40, experience: 25, education: 15, keywords: 20 }),
    discoveryIntervalMinutes: integer("discovery_interval_minutes").notNull().default(180),
    pausedDiscovery: boolean("paused_discovery").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("preferences_user_unique").on(t.userId)],
);

/** ---------------------------------- opportunities ---------------------------------- */

export const sources = pgTable(
  "sources",
  {
    id: serial("id").primaryKey(),
    key: varchar("key", { length: 60 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    kind: varchar("kind", { length: 40 }).notNull(),
    homepage: varchar("homepage", { length: 300 }),
    docsUrl: varchar("docs_url", { length: 300 }),
    authRequirement: varchar("auth_requirement", { length: 60 }).notNull().default("none"),
    requiredEnv: jsonb("required_env").$type<string[]>().notNull().default([]),
    permittedUseNote: text("permitted_use_note"),
    enabled: boolean("enabled").notNull().default(true),
    status: varchar("status", { length: 30 }).notNull().default("idle"),
    statusDetail: text("status_detail"),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    lastError: text("last_error"),
    fetchedTotal: integer("fetched_total").notNull().default(0),
    acceptedTotal: integer("accepted_total").notNull().default(0),
    rejectedTotal: integer("rejected_total").notNull().default(0),
    duplicateTotal: integer("duplicate_total").notNull().default(0),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    avgDurationMs: integer("avg_duration_ms").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("sources_key_unique").on(t.key)],
);

export const opportunities = pgTable(
  "opportunities",
  {
    id: serial("id").primaryKey(),
    sourceKey: varchar("source_key", { length: 60 }).notNull(),
    sourceName: varchar("source_name", { length: 120 }).notNull(),
    sourceId: varchar("source_id", { length: 300 }).notNull(),
    externalUrl: text("external_url").notNull(),
    title: varchar("title", { length: 300 }).notNull(),
    company: varchar("company", { length: 200 }).notNull().default(""),
    companyLogoUrl: text("company_logo_url"),
    description: text("description").notNull().default(""),
    opportunityType: varchar("opportunity_type", { length: 30 }).notNull().default("job"),
    employmentType: varchar("employment_type", { length: 60 }),
    domain: varchar("domain", { length: 60 }),
    location: varchar("location", { length: 200 }),
    remoteType: varchar("remote_type", { length: 20 }).notNull().default("unknown"),
    salaryText: varchar("salary_text", { length: 200 }),
    salaryMin: real("salary_min"),
    salaryMax: real("salary_max"),
    currency: varchar("currency", { length: 10 }),
    durationText: varchar("duration_text", { length: 120 }),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    deadline: timestamp("deadline", { withTimezone: true }),
    requiredSkills: jsonb("required_skills").$type<string[]>().notNull().default([]),
    preferredSkills: jsonb("preferred_skills").$type<string[]>().notNull().default([]),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    eligibility: text("eligibility"),
    degreeRequirement: varchar("degree_requirement", { length: 200 }),
    experienceRequirement: varchar("experience_requirement", { length: 120 }),
    fingerprint: varchar("fingerprint", { length: 80 }).notNull(),
    verificationStatus: varchar("verification_status", { length: 30 }).notNull().default("discovered"),
    verificationScore: integer("verification_score").notNull().default(0),
    verificationNotes: jsonb("verification_notes")
      .$type<{ code: string; level: string; message: string }[]>()
      .notNull()
      .default([]),
    linkStatus: varchar("link_status", { length: 200 }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    duplicateOf: integer("duplicate_of"),
    isActive: boolean("is_active").notNull().default(true),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("opportunities_source_uid_unique").on(t.sourceKey, t.sourceId),
    index("opportunities_fingerprint_idx").on(t.fingerprint),
    index("opportunities_type_idx").on(t.opportunityType),
    index("opportunities_verification_idx").on(t.verificationStatus),
    index("opportunities_posted_idx").on(t.postedAt),
  ],
);

export const opportunityMatches = pgTable(
  "opportunity_matches",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    opportunityId: integer("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "cascade" }),
    score: real("score").notNull(),
    skillsMatched: jsonb("skills_matched").$type<string[]>().notNull().default([]),
    skillsMissing: jsonb("skills_missing").$type<string[]>().notNull().default([]),
    eligibility: varchar("eligibility", { length: 30 }).notNull().default("unknown"),
    eligibilityNotes: jsonb("eligibility_notes").$type<string[]>().notNull().default([]),
    breakdown: jsonb("breakdown").$type<Record<string, number>>().notNull().default({}),
    explanation: text("explanation").notNull().default(""),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("opportunity_matches_unique").on(t.userId, t.opportunityId),
    index("opportunity_matches_user_score_idx").on(t.userId, t.score),
  ],
);

export const savedOpportunities = pgTable(
  "saved_opportunities",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    opportunityId: integer("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "cascade" }),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("saved_opportunities_unique").on(t.userId, t.opportunityId)],
);

/** ---------------------------------- applications ---------------------------------- */

export const applications = pgTable(
  "applications",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    opportunityId: integer("opportunity_id")
      .notNull()
      .references(() => opportunities.id, { onDelete: "cascade" }),
    status: varchar("status", { length: 30 }).notNull().default("saved"),
    coverLetter: text("cover_letter"),
    emailDraft: text("email_draft"),
    notes: text("notes"),
    submissionMethod: varchar("submission_method", { length: 30 }).notNull().default("external"),
    externalReference: varchar("external_reference", { length: 160 }),
    deadline: timestamp("deadline", { withTimezone: true }),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("applications_user_opportunity_unique").on(t.userId, t.opportunityId),
    index("applications_user_status_idx").on(t.userId, t.status),
  ],
);

export const applicationEvents = pgTable(
  "application_events",
  {
    id: serial("id").primaryKey(),
    applicationId: integer("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    fromStatus: varchar("from_status", { length: 30 }),
    toStatus: varchar("to_status", { length: 30 }).notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("application_events_app_idx").on(t.applicationId)],
);

/** ---------------------------------- notifications / logs ---------------------------------- */

export const notifications = pgTable(
  "notifications",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: varchar("type", { length: 40 }).notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    body: text("body").notNull(),
    link: varchar("link", { length: 300 }),
    severity: varchar("severity", { length: 20 }).notNull().default("info"),
    dedupeKey: varchar("dedupe_key", { length: 200 }).notNull(),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("notifications_dedupe_unique").on(t.userId, t.dedupeKey),
    index("notifications_user_idx").on(t.userId, t.createdAt),
  ],
);

export const agentRuns = pgTable(
  "agent_runs",
  {
    id: serial("id").primaryKey(),
    agent: varchar("agent", { length: 60 }).notNull(),
    triggeredBy: varchar("triggered_by", { length: 60 }).notNull().default("system"),
    userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
    status: varchar("status", { length: 20 }).notNull().default("running"),
    summary: text("summary"),
    metrics: jsonb("metrics").$type<Record<string, unknown>>().notNull().default({}),
    error: text("error"),
    durationMs: integer("duration_ms").notNull().default(0),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("agent_runs_agent_idx").on(t.agent, t.startedAt)],
);

export const securityScans = pgTable("security_scans", {
  id: serial("id").primaryKey(),
  triggeredBy: varchar("triggered_by", { length: 60 }).notNull().default("manual"),
  status: varchar("status", { length: 20 }).notNull().default("running"),
  toolsUsed: jsonb("tools_used").$type<{ tool: string; status: string; detail?: string }[]>().notNull().default([]),
  filesScanned: integer("files_scanned").notNull().default(0),
  summary: jsonb("summary").$type<Record<string, number>>().notNull().default({}),
  error: text("error"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

export const securityFindings = pgTable(
  "security_findings",
  {
    id: serial("id").primaryKey(),
    scanId: integer("scan_id").references(() => securityScans.id, { onDelete: "set null" }),
    fingerprint: varchar("fingerprint", { length: 80 }).notNull(),
    severity: varchar("severity", { length: 20 }).notNull(),
    category: varchar("category", { length: 60 }).notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    file: varchar("file", { length: 300 }),
    line: integer("line"),
    evidence: text("evidence"),
    remediation: text("remediation"),
    tool: varchar("tool", { length: 40 }).notNull(),
    status: varchar("status", { length: 20 }).notNull().default("open"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("security_findings_fingerprint_unique").on(t.fingerprint)],
);

export const analyticsCache = pgTable(
  "analytics_cache",
  {
    id: serial("id").primaryKey(),
    provider: varchar("provider", { length: 40 }).notNull(),
    cacheKey: varchar("cache_key", { length: 200 }).notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    ok: boolean("ok").notNull().default(true),
    error: text("error"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("analytics_cache_unique").on(t.provider, t.cacheKey)],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: varchar("role", { length: 20 }).notNull(),
    content: text("content").notNull(),
    cards: jsonb("cards").$type<Record<string, unknown>[]>().notNull().default([]),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("chat_messages_user_idx").on(t.userId, t.createdAt)],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
    action: varchar("action", { length: 80 }).notNull(),
    target: varchar("target", { length: 160 }),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    ip: varchar("ip", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_logs_action_idx").on(t.action, t.createdAt)],
);

export const rateLimits = pgTable("rate_limits", {
  key: varchar("key", { length: 180 }).primaryKey(),
  count: integer("count").notNull().default(1),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
});

export type AssessmentQuestionStored = {
  id: string;
  category: "quant" | "logical" | "coding" | "core_cs";
  topic: string;
  difficulty: "easy" | "medium" | "hard";
  prompt: string;
  code?: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
};

export const assessmentAttempts = pgTable(
  "assessment_attempts",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    category: varchar("category", { length: 30 }).notNull(),
    difficulty: varchar("difficulty", { length: 20 }).notNull(),
    title: varchar("title", { length: 180 }).notNull(),
    status: varchar("status", { length: 24 }).notNull().default("in_progress"),
    totalQuestions: integer("total_questions").notNull().default(10),
    durationMinutes: integer("duration_minutes").notNull().default(15),
    questionsJson: jsonb("questions_json").$type<AssessmentQuestionStored[]>().notNull().default([]),
    answersJson: jsonb("answers_json").$type<Record<string, number>>().notNull().default({}),
    correctCount: integer("correct_count").notNull().default(0),
    score: integer("score").notNull().default(0),
    topicStats: jsonb("topic_stats").$type<{ topic: string; correct: number; total: number; accuracy: number }[]>().notNull().default([]),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [index("assessment_attempts_user_idx").on(t.userId, t.startedAt)],
);

export type User = typeof users.$inferSelect;
export type StudentProfile = typeof studentProfiles.$inferSelect;
export type Opportunity = typeof opportunities.$inferSelect;
export type OpportunityMatch = typeof opportunityMatches.$inferSelect;
export type Application = typeof applications.$inferSelect;
export type Source = typeof sources.$inferSelect;
export type AssessmentAttempt = typeof assessmentAttempts.$inferSelect;
