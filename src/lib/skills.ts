/**
 * Career knowledge base: skill taxonomy, role profiles, domain keywords and
 * genuine learning resources. Used by the deterministic parts of the Resume,
 * Matching and Career Guidance agents (no LLM involved here).
 */

export type SkillCategory = "language" | "framework" | "database" | "cloud" | "tool" | "concept" | "soft";

export type SkillDef = {
  name: string;
  aliases: string[];
  category: SkillCategory;
  /** skills shorter than 3 chars or highly ambiguous are matched case-sensitively */
  caseSensitive?: boolean;
};

export const SKILLS: SkillDef[] = [
  { name: "Java", aliases: ["java", "core java", "java 8", "java 17"], category: "language" },
  { name: "Python", aliases: ["python", "python3"], category: "language" },
  { name: "JavaScript", aliases: ["javascript", "js", "es6", "ecmascript"], category: "language" },
  { name: "TypeScript", aliases: ["typescript", "ts"], category: "language" },
  { name: "C++", aliases: ["c++", "cpp"], category: "language" },
  { name: "C", aliases: ["c language", "c programming"], category: "language" },
  { name: "C#", aliases: ["c#", "csharp"], category: "language" },
  { name: "Go", aliases: ["golang", "go lang", "go programming"], category: "language" },
  { name: "Kotlin", aliases: ["kotlin"], category: "language" },
  { name: "Swift", aliases: ["swift"], category: "language" },
  { name: "PHP", aliases: ["php"], category: "language" },
  { name: "Ruby", aliases: ["ruby"], category: "language" },
  { name: "R", aliases: ["r programming", "r language"], category: "language" },
  { name: "SQL", aliases: ["sql", "structured query language"], category: "language" },
  { name: "HTML", aliases: ["html", "html5"], category: "language" },
  { name: "CSS", aliases: ["css", "css3"], category: "language" },
  { name: "Spring Boot", aliases: ["spring boot", "springboot"], category: "framework" },
  { name: "Spring", aliases: ["spring framework", "spring mvc", "spring core"], category: "framework" },
  { name: "Spring Security", aliases: ["spring security"], category: "framework" },
  { name: "Hibernate", aliases: ["hibernate"], category: "framework" },
  { name: "JPA", aliases: ["jpa", "spring data jpa", "jpql"], category: "framework" },
  { name: "React", aliases: ["react", "react.js", "reactjs"], category: "framework" },
  { name: "Next.js", aliases: ["next.js", "nextjs", "next js"], category: "framework" },
  { name: "Angular", aliases: ["angular", "angularjs"], category: "framework" },
  { name: "Vue", aliases: ["vue", "vue.js", "vuejs"], category: "framework" },
  { name: "Node.js", aliases: ["node.js", "nodejs", "node js"], category: "framework" },
  { name: "Express", aliases: ["express", "express.js", "expressjs"], category: "framework" },
  { name: "Django", aliases: ["django"], category: "framework" },
  { name: "Flask", aliases: ["flask"], category: "framework" },
  { name: "FastAPI", aliases: ["fastapi"], category: "framework" },
  { name: "Tailwind CSS", aliases: ["tailwind", "tailwindcss", "tailwind css"], category: "framework" },
  { name: "Bootstrap", aliases: ["bootstrap"], category: "framework" },
  { name: "Redux", aliases: ["redux", "redux toolkit"], category: "framework" },
  { name: "React Native", aliases: ["react native"], category: "framework" },
  { name: "Flutter", aliases: ["flutter"], category: "framework" },
  { name: "Android", aliases: ["android", "android sdk", "jetpack compose"], category: "framework" },
  { name: "REST API", aliases: ["rest api", "restful", "rest apis", "restful api", "rest"], category: "concept" },
  { name: "GraphQL", aliases: ["graphql"], category: "concept" },
  { name: "Microservices", aliases: ["microservices", "microservice"], category: "concept" },
  { name: "MySQL", aliases: ["mysql"], category: "database" },
  { name: "PostgreSQL", aliases: ["postgresql", "postgres"], category: "database" },
  { name: "MongoDB", aliases: ["mongodb", "mongo"], category: "database" },
  { name: "Redis", aliases: ["redis"], category: "database" },
  { name: "Oracle", aliases: ["oracle db", "oracle database"], category: "database" },
  { name: "SQLite", aliases: ["sqlite"], category: "database" },
  { name: "Firebase", aliases: ["firebase", "firestore"], category: "database" },
  { name: "DynamoDB", aliases: ["dynamodb"], category: "database" },
  { name: "Docker", aliases: ["docker"], category: "tool" },
  { name: "Kubernetes", aliases: ["kubernetes", "k8s"], category: "tool" },
  { name: "Git", aliases: ["git", "github", "gitlab", "bitbucket"], category: "tool" },
  { name: "Linux", aliases: ["linux", "unix", "bash", "shell scripting"], category: "tool" },
  { name: "Jenkins", aliases: ["jenkins"], category: "tool" },
  { name: "CI/CD", aliases: ["ci/cd", "ci cd", "continuous integration", "github actions"], category: "concept" },
  { name: "Jira", aliases: ["jira", "confluence"], category: "tool" },
  { name: "Postman", aliases: ["postman"], category: "tool" },
  { name: "Maven", aliases: ["maven"], category: "tool" },
  { name: "Gradle", aliases: ["gradle"], category: "tool" },
  { name: "AWS", aliases: ["aws", "amazon web services", "ec2", "s3", "lambda"], category: "cloud" },
  { name: "Azure", aliases: ["azure", "microsoft azure"], category: "cloud" },
  { name: "Google Cloud", aliases: ["gcp", "google cloud", "google cloud platform"], category: "cloud" },
  { name: "Kafka", aliases: ["kafka", "apache kafka"], category: "tool" },
  { name: "RabbitMQ", aliases: ["rabbitmq"], category: "tool" },
  { name: "Elasticsearch", aliases: ["elasticsearch", "kibana"], category: "tool" },
  { name: "TensorFlow", aliases: ["tensorflow"], category: "framework" },
  { name: "PyTorch", aliases: ["pytorch", "torch"], category: "framework" },
  { name: "scikit-learn", aliases: ["scikit-learn", "sklearn", "scikit learn"], category: "framework" },
  { name: "Pandas", aliases: ["pandas"], category: "framework" },
  { name: "NumPy", aliases: ["numpy"], category: "framework" },
  { name: "LangChain", aliases: ["langchain", "langgraph"], category: "framework" },
  { name: "Machine Learning", aliases: ["machine learning", "ml models", "supervised learning", "deep learning"], category: "concept" },
  { name: "NLP", aliases: ["nlp", "natural language processing"], category: "concept" },
  { name: "Data Analysis", aliases: ["data analysis", "data analytics", "eda", "exploratory data analysis"], category: "concept" },
  { name: "Data Structures", aliases: ["data structures", "dsa", "algorithms", "data structures and algorithms"], category: "concept" },
  { name: "OOP", aliases: ["oop", "object oriented", "object-oriented", "oops"], category: "concept" },
  { name: "System Design", aliases: ["system design", "low level design", "high level design", "lld", "hld"], category: "concept" },
  { name: "Operating Systems", aliases: ["operating systems", "os concepts"], category: "concept" },
  { name: "Computer Networks", aliases: ["computer networks", "networking", "tcp/ip"], category: "concept" },
  { name: "DBMS", aliases: ["dbms", "database management", "database design", "normalization"], category: "concept" },
  { name: "Unit Testing", aliases: ["unit testing", "junit", "jest", "pytest", "test cases"], category: "tool" },
  { name: "Selenium", aliases: ["selenium"], category: "tool" },
  { name: "Manual Testing", aliases: ["manual testing", "test automation"], category: "concept" },
  { name: "Power BI", aliases: ["power bi", "powerbi"], category: "tool" },
  { name: "Tableau", aliases: ["tableau"], category: "tool" },
  { name: "Excel", aliases: ["excel", "advanced excel", "spreadsheets"], category: "tool" },
  { name: "Figma", aliases: ["figma", "ui design", "ux design"], category: "tool" },
  { name: "Agile", aliases: ["agile", "scrum", "kanban"], category: "concept" },
  { name: "Communication", aliases: ["communication skills", "communication"], category: "soft" },
  { name: "Problem Solving", aliases: ["problem solving", "analytical skills", "critical thinking"], category: "soft" },
  { name: "Teamwork", aliases: ["teamwork", "collaboration", "team player"], category: "soft" },
  { name: "Leadership", aliases: ["leadership", "team lead"], category: "soft" },
  { name: "Time Management", aliases: ["time management"], category: "soft" },
  { name: "Adaptability", aliases: ["adaptability", "quick learner", "fast learner"], category: "soft" },
];

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export const SKILL_BY_KEY = new Map<string, SkillDef>(SKILLS.map((s) => [key(s.name), s]));

const ALIAS_MAP = new Map<string, string>();
for (const s of SKILLS) {
  ALIAS_MAP.set(key(s.name), s.name);
  for (const a of s.aliases) ALIAS_MAP.set(key(a), s.name);
}

/** Resolve a free-text skill (from a form, resume or job posting) to a canonical name. */
export function normalizeSkill(input: string): string | null {
  const raw = key(input);
  if (!raw) return null;
  if (ALIAS_MAP.has(raw)) return ALIAS_MAP.get(raw)!;
  // "React Hooks" -> "React" style tolerance: try the longest alias contained in the input
  let best: string | null = null;
  for (const [alias, canonical] of ALIAS_MAP) {
    if (alias.length >= 4 && raw.includes(alias) && (!best || alias.length > best.length)) best = canonical;
  }
  return best ?? titleCaseKnown(input);
}

function titleCaseKnown(input: string): string {
  return input
    .trim()
    .split(/\s+/)
    .map((w) => (w.length > 3 ? w[0]!.toUpperCase() + w.slice(1) : w.toUpperCase()))
    .join(" ");
}

export function normalizeSkills(list: string[]): string[] {
  const out = new Set<string>();
  for (const item of list) {
    const n = normalizeSkill(item);
    if (n) out.add(n);
  }
  return [...out];
}

/**
 * Strict variant: keeps only values that resolve to a known taxonomy skill.
 * Used for external tags, which often contain non-skill labels like "Full Time".
 */
export function normalizeKnownSkills(list: string[]): string[] {
  const out = new Set<string>();
  for (const item of list) {
    const raw = key(item);
    if (!raw) continue;
    const hit = ALIAS_MAP.get(raw);
    if (hit) out.add(hit);
  }
  return [...out];
}

type Matcher = { skill: string; category: SkillCategory; regex: RegExp };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const SINGLE_LETTER_SKILLS = new Set(["C", "R"]);

const MATCHERS: Matcher[] = [];
for (const s of SKILLS) {
  for (const alias of [s.name, ...s.aliases]) {
    const a = alias.trim();
    if (!a) continue;
    if (a.length === 1 && SINGLE_LETTER_SKILLS.has(s.name)) continue;
    const short = a.length <= 3 && /^[a-z#+]+$/i.test(a);
    const flags = s.caseSensitive || short ? "g" : "gi";
    const regex = new RegExp(`(?<![A-Za-z0-9])${escape(a)}(?![A-Za-z0-9])`, flags);
    MATCHERS.push({ skill: s.name, category: s.category, regex });
  }
}

function matchesSingleLetterSkill(sample: string, letter: "C" | "R"): boolean {
  const re = new RegExp(`(?<![A-Za-z0-9&+-])${letter}(?![A-Za-z0-9&+#-])`, "g");
  for (const match of sample.matchAll(re)) {
    const idx = match.index ?? 0;
    const before = sample.slice(Math.max(0, idx - 24), idx);
    const after = sample.slice(idx + 1, idx + 25);
    // Avoid person initials like "John C. Doe" or "A. R. Kumar"
    if (/^\.[ \t]+[A-Z]/.test(after) && /(?:^|\s)(?:[A-Z]\.|[A-Z][a-z]{1,20})\s+$/.test(before)) {
      continue;
    }
    return true;
  }
  return false;
}

/** Deterministic skill extraction from arbitrary text (resume, JD, description). */
export function extractSkillsFromText(text: string): string[] {
  if (!text) return [];
  const found = new Set<string>();
  const sample = text.slice(0, 120000);
  for (const m of MATCHERS) {
    m.regex.lastIndex = 0;
    if (m.regex.test(sample)) found.add(m.skill);
  }
  if (matchesSingleLetterSkill(sample, "C")) found.add("C");
  if (matchesSingleLetterSkill(sample, "R")) found.add("R");
  return [...found];
}

/** True unless the skill is a known *soft* skill. Unknown values count as technical evidence. */
export function isTechnicalSkill(name: string): boolean {
  const def = SKILL_BY_KEY.get(key(name));
  return def ? def.category !== "soft" : true;
}

export function skillCategory(skill: string): SkillCategory {
  return SKILL_BY_KEY.get(key(skill))?.category ?? "tool";
}

/** ------------------------------- role profiles ------------------------------- */

export type RoleProfile = {
  key: string;
  title: string;
  summary: string;
  core: string[];
  advanced: string[];
  domains: string[];
  projects: { title: string; description: string; stack: string }[];
};

export const ROLES: RoleProfile[] = [
  {
    key: "java_backend",
    title: "Java Backend Developer",
    summary: "Build and test server-side services with Java, Spring Boot and relational databases.",
    core: ["Java", "OOP", "SQL", "Data Structures", "Git", "REST API"],
    advanced: ["Spring Boot", "Spring Security", "JPA", "Hibernate", "Maven", "Unit Testing", "Docker", "Microservices", "PostgreSQL"],
    domains: ["backend", "software_engineering", "java"],
    projects: [
      { title: "REST API with Spring Boot + PostgreSQL", description: "CRUD service with validation, pagination, JWT auth and integration tests.", stack: "Java, Spring Boot, PostgreSQL, Maven" },
      { title: "URL shortener with caching", description: "Expose an API, persist mappings, add Redis caching and rate limiting.", stack: "Java, Spring Boot, Redis, Docker" },
    ],
  },
  {
    key: "fullstack_js",
    title: "Full Stack Developer (JavaScript)",
    summary: "Ship end-to-end features across React front-ends and Node.js APIs.",
    core: ["JavaScript", "HTML", "CSS", "React", "Git", "REST API"],
    advanced: ["TypeScript", "Node.js", "Express", "SQL", "MongoDB", "Next.js", "Tailwind CSS", "Unit Testing", "Docker"],
    domains: ["fullstack", "frontend", "backend", "web"],
    projects: [
      { title: "Task manager with auth", description: "React front-end with a Node/Express API, sessions and PostgreSQL persistence.", stack: "React, Node.js, Express, PostgreSQL" },
      { title: "Job board aggregator", description: "Fetch public job feeds on a schedule, normalise, deduplicate and search them.", stack: "Next.js, Node.js, PostgreSQL" },
    ],
  },
  {
    key: "frontend",
    title: "Frontend Developer",
    summary: "Create accessible, responsive interfaces with modern component architecture.",
    core: ["JavaScript", "HTML", "CSS", "React", "Git"],
    advanced: ["TypeScript", "Tailwind CSS", "Redux", "Next.js", "Unit Testing", "Figma"],
    domains: ["frontend", "web"],
    projects: [
      { title: "Component library", description: "Documented, accessible UI kit with theming and tests.", stack: "React, TypeScript, Tailwind CSS" },
      { title: "Dashboard with charts", description: "Responsive analytics dashboard consuming a public API.", stack: "React, Recharts, REST API" },
    ],
  },
  {
    key: "python_backend",
    title: "Python Backend / AI Engineer",
    summary: "Design data-driven services and ML pipelines with Python.",
    core: ["Python", "SQL", "Git", "REST API", "Data Structures"],
    advanced: ["FastAPI", "Flask", "Django", "Pandas", "NumPy", "Docker", "Machine Learning", "PostgreSQL", "Linux"],
    domains: ["backend", "ai_ml", "data"],
    projects: [
      { title: "FastAPI prediction service", description: "Serve a trained scikit-learn model with validation and tests.", stack: "Python, FastAPI, scikit-learn" },
      { title: "Data pipeline", description: "Ingest an open dataset, clean it with Pandas and store results in PostgreSQL.", stack: "Python, Pandas, PostgreSQL" },
    ],
  },
  {
    key: "data_analyst",
    title: "Data Analyst",
    summary: "Turn raw data into clear, decision-ready insight.",
    core: ["SQL", "Excel", "Data Analysis", "Communication"],
    advanced: ["Python", "Pandas", "Power BI", "Tableau", "Statistics", "NumPy"],
    domains: ["data", "analytics", "business"],
    projects: [
      { title: "Sales insight dashboard", description: "Analyse an open dataset in SQL and present findings in a Power BI dashboard.", stack: "SQL, Power BI, Excel" },
      { title: "Cohort analysis notebook", description: "Segment users, compute retention and visualise trends with Pandas.", stack: "Python, Pandas" },
    ],
  },
  {
    key: "ml_engineer",
    title: "Machine Learning Engineer",
    summary: "Build, evaluate and deploy machine learning systems.",
    core: ["Python", "Machine Learning", "Data Structures", "SQL", "Git"],
    advanced: ["PyTorch", "TensorFlow", "scikit-learn", "Pandas", "NumPy", "Docker", "AWS", "Linux"],
    domains: ["ai_ml", "data", "research"],
    projects: [
      { title: "End-to-end classifier", description: "Train, evaluate and serve a model with a documented baseline comparison.", stack: "Python, scikit-learn, FastAPI" },
      { title: "Retrieval assistant", description: "Chunk documents, embed them and answer questions with citations.", stack: "Python, LangChain, vector search" },
    ],
  },
  {
    key: "mobile",
    title: "Mobile App Developer",
    summary: "Deliver polished Android or cross-platform apps.",
    core: ["Java", "Kotlin", "OOP", "Git"],
    advanced: ["Android", "Flutter", "React Native", "REST API", "Firebase", "Unit Testing"],
    domains: ["mobile", "android", "software_engineering"],
    projects: [
      { title: "Offline-first notes app", description: "Local persistence, sync and background refresh.", stack: "Kotlin, Android, Room" },
      { title: "Cross-platform tracker", description: "Habit tracker with charts and notifications.", stack: "Flutter, Firebase" },
    ],
  },
  {
    key: "devops_cloud",
    title: "DevOps / Cloud Engineer",
    summary: "Automate build, release and infrastructure operations.",
    core: ["Linux", "Git", "Docker", "Communication"],
    advanced: ["Kubernetes", "AWS", "CI/CD", "Jenkins", "Azure", "Google Cloud", "Python", "Microservices"],
    domains: ["devops", "cloud", "infrastructure"],
    projects: [
      { title: "CI/CD pipeline for a web app", description: "Build, test and deploy via GitHub Actions with container images.", stack: "Docker, GitHub Actions, Linux" },
      { title: "Infrastructure as code", description: "Provision a small environment and document the rollback plan.", stack: "Terraform, AWS" },
    ],
  },
  {
    key: "qa_automation",
    title: "QA Automation Engineer",
    summary: "Design automated checks that keep releases reliable.",
    core: ["Manual Testing", "Unit Testing", "SQL", "Communication"],
    advanced: ["Selenium", "Java", "Python", "JavaScript", "CI/CD", "Git", "Postman"],
    domains: ["qa", "testing", "software_engineering"],
    projects: [
      { title: "Automated web test suite", description: "Page-object tests with reports across browsers.", stack: "Selenium, Java, TestNG" },
      { title: "API test collection", description: "Contract checks with fixtures and negative cases.", stack: "Postman, Newman" },
    ],
  },
  {
    key: "cybersecurity",
    title: "Cybersecurity Analyst",
    summary: "Find, prioritise and remediate security weaknesses.",
    core: ["Linux", "Computer Networks", "Operating Systems", "Problem Solving"],
    advanced: ["Python", "OWASP", "Cryptography", "SIEM", "SQL", "Cloud Security", "Docker"],
    domains: ["security", "cybersecurity", "infrastructure"],
    projects: [
      { title: "Dependency vulnerability triage", description: "Scan a project, map findings to CVE data and document remediation.", stack: "Trivy, NVD, Python" },
      { title: "Hardened REST API", description: "Implement RBAC, rate limiting and audit logging with tests.", stack: "Node.js, OWASP" },
    ],
  },
];

export const ROLE_BY_KEY = new Map(ROLES.map((r) => [r.key, r]));

export function roleScore(role: RoleProfile, skills: string[]): { score: number; matched: string[]; missing: string[] } {
  const have = new Set(skills.map((s) => s.toLowerCase()));
  const matched: string[] = [];
  const missing: string[] = [];
  let weight = 0;
  let got = 0;
  role.core.forEach((s) => {
    weight += 2;
    if (have.has(s.toLowerCase())) {
      got += 2;
      matched.push(s);
    } else missing.push(s);
  });
  role.advanced.forEach((s) => {
    weight += 1;
    if (have.has(s.toLowerCase())) {
      got += 1;
      matched.push(s);
    } else missing.push(s);
  });
  return { score: weight ? Math.round((got / weight) * 100) : 0, matched, missing };
}

/** ------------------------------- domain classification ------------------------------- */

const DOMAIN_KEYWORDS: { domain: string; label: string; words: string[] }[] = [
  { domain: "software_engineering", label: "Software Engineering", words: ["software engineer", "software developer", "sde", "programmer", "full stack", "fullstack", "backend", "back end", "frontend", "front end", "application developer"] },
  { domain: "data", label: "Data & Analytics", words: ["data analyst", "data engineer", "data scientist", "business intelligence", "analytics", "power bi", "tableau", "etl"] },
  { domain: "ai_ml", label: "AI & Machine Learning", words: ["machine learning", "deep learning", "artificial intelligence", "ml engineer", "ai engineer", "nlp", "computer vision", "data science"] },
  { domain: "mobile", label: "Mobile Development", words: ["android", "ios", "mobile", "flutter", "react native"] },
  { domain: "devops", label: "DevOps & Cloud", words: ["devops", "site reliability", "sre", "cloud engineer", "platform engineer", "kubernetes", "infrastructure"] },
  { domain: "qa", label: "Quality Assurance", words: ["qa", "quality assurance", "test engineer", "testing", "automation tester"] },
  { domain: "security", label: "Cybersecurity", words: ["security analyst", "cyber", "penetration", "soc analyst", "information security", "appsec"] },
  { domain: "product", label: "Product & Design", words: ["product manager", "product design", "ux", "ui designer", "graphic designer"] },
  { domain: "marketing", label: "Marketing & Content", words: ["marketing", "content writer", "seo", "social media", "brand"] },
  { domain: "sales", label: "Sales & Business", words: ["sales", "account executive", "business development", "customer success", "operations"] },
  { domain: "finance", label: "Finance", words: ["finance", "accounting", "audit", "tax", "financial analyst"] },
  { domain: "hr", label: "Human Resources", words: ["recruiter", "human resources", "talent acquisition", "people operations"] },
];

export { DOMAIN_LABELS } from "@/lib/domains";

export function classifyDomain(title: string, description = ""): string {
  const hay = `${title} ${description.slice(0, 1200)}`.toLowerCase();
  let best: { domain: string; hits: number } | null = null;
  for (const d of DOMAIN_KEYWORDS) {
    let hits = 0;
    for (const w of d.words) if (hay.includes(w)) hits += 1;
    if (hits > 0 && (!best || hits > best.hits)) best = { domain: d.domain, hits };
  }
  return best?.domain ?? "other";
}

/** ------------------------------- learning resources ------------------------------- */

/** Real, stable documentation/learning links used by the roadmap generator. */
export const RESOURCES: Record<string, { label: string; url: string }[]> = {
  "Spring Boot": [
    { label: "Spring Boot reference docs", url: "https://docs.spring.io/spring-boot/index.html" },
    { label: "Spring guides (building REST services)", url: "https://spring.io/guides/tutorials/rest" },
  ],
  "Spring Security": [{ label: "Spring Security reference", url: "https://docs.spring.io/spring-security/reference/index.html" }],
  JPA: [{ label: "Spring Data JPA reference", url: "https://docs.spring.io/spring-data/jpa/reference/index.html" }],
  Hibernate: [{ label: "Hibernate ORM user guide", url: "https://docs.jboss.org/hibernate/orm/current/userguide/html_single/Hibernate_User_Guide.html" }],
  Java: [{ label: "dev.java – official Java learning hub", url: "https://dev.java/learn/" }],
  Python: [{ label: "Official Python tutorial", url: "https://docs.python.org/3/tutorial/" }],
  JavaScript: [{ label: "MDN JavaScript guide", url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide" }],
  TypeScript: [{ label: "TypeScript handbook", url: "https://www.typescriptlang.org/docs/handbook/intro.html" }],
  React: [{ label: "React learn docs", url: "https://react.dev/learn" }],
  "Next.js": [{ label: "Next.js documentation", url: "https://nextjs.org/docs" }],
  "Node.js": [{ label: "Node.js learn", url: "https://nodejs.org/en/learn" }],
  SQL: [
    { label: "PostgreSQL SQL tutorial", url: "https://www.postgresql.org/docs/current/tutorial-sql.html" },
    { label: "SQLBolt interactive lessons", url: "https://sqlbolt.com/" },
  ],
  PostgreSQL: [{ label: "PostgreSQL documentation", url: "https://www.postgresql.org/docs/current/index.html" }],
  MySQL: [{ label: "MySQL reference manual", url: "https://dev.mysql.com/doc/refman/8.4/en/" }],
  MongoDB: [{ label: "MongoDB manual", url: "https://www.mongodb.com/docs/manual/tutorial/" }],
  Docker: [{ label: "Docker get started", url: "https://docs.docker.com/get-started/" }],
  Kubernetes: [{ label: "Kubernetes concepts", url: "https://kubernetes.io/docs/concepts/" }],
  AWS: [{ label: "AWS documentation", url: "https://docs.aws.amazon.com/" }],
  Git: [{ label: "Pro Git book (free)", url: "https://git-scm.com/book/en/v2" }],
  Linux: [{ label: "Linux Journey", url: "https://linuxjourney.com/" }],
  "Data Structures": [
    { label: "LeetCode explore – data structures", url: "https://leetcode.com/explore/learn/" },
    { label: "NeetCode practice roadmap", url: "https://neetcode.io/roadmap" },
  ],
  "System Design": [{ label: "The System Design Primer", url: "https://github.com/donnemartin/system-design-primer" }],
  "Machine Learning": [{ label: "scikit-learn user guide", url: "https://scikit-learn.org/stable/user_guide.html" }],
  "scikit-learn": [{ label: "scikit-learn user guide", url: "https://scikit-learn.org/stable/user_guide.html" }],
  Pandas: [{ label: "Pandas user guide", url: "https://pandas.pydata.org/docs/user_guide/index.html" }],
  NumPy: [{ label: "NumPy user guide", url: "https://numpy.org/doc/stable/user/index.html" }],
  "Unit Testing": [
    { label: "Jest documentation", url: "https://jestjs.io/docs/getting-started" },
    { label: "pytest documentation", url: "https://docs.pytest.org/en/stable/" },
  ],
  "REST API": [{ label: "REST API design basics (MDN)", url: "https://developer.mozilla.org/en-US/docs/Glossary/REST" }],
  Microservices: [{ label: "Microservices pattern catalogue", url: "https://microservices.io/patterns/index.html" }],
  OOP: [{ label: "Refactoring.Guru – OOP basics", url: "https://refactoring.guru/design-patterns/what-is-pattern" }],
  "Tailwind CSS": [{ label: "Tailwind CSS docs", url: "https://tailwindcss.com/docs" }],
  "Power BI": [{ label: "Power BI documentation", url: "https://learn.microsoft.com/en-us/power-bi/" }],
  Selenium: [{ label: "Selenium documentation", url: "https://www.selenium.dev/documentation/" }],
  OWASP: [{ label: "OWASP Top 10", url: "https://owasp.org/www-project-top-ten/" }],
  "Computer Networks": [{ label: "Computer networking (Cloudflare Learning)", url: "https://www.cloudflare.com/learning/network-layer/what-is-the-network-layer/" }],
  "Operating Systems": [{ label: "Operating Systems: Three Easy Pieces (free book)", url: "https://pages.cs.wisc.edu/~remzi/OSTEP/" }],
};

export const FALLBACK_RESOURCE = { label: "roadmap.sh – community learning roadmaps", url: "https://roadmap.sh/" };
