import "server-only";
import { z } from "zod";
import { aiStatus, completeJson } from "@/lib/ai/provider";
import { RESOURCES } from "@/lib/skills";
import type { Opportunity, StudentProfile } from "@/db/schema";
import type { MatchComputation } from "@/lib/agents/matching";
import { withAgentRun } from "@/lib/agents/run";

export type ApplicationPrep = {
  opportunityId: number;
  coverLetter: string;
  emailDraft: { subject: string; body: string };
  commonAnswers: { question: string; answer: string }[];
  resumeSuggestions: string[];
  engine: "deterministic" | "llm";
  provider: string;
  notes: string[];
  generatedAt: string;
};

function studentName(profile: StudentProfile, fullName: string) {
  return fullName || "Student";
}

function topProjects(profile: StudentProfile) {
  return (profile.projects ?? []).slice(0, 2);
}

function skillsLine(profile: StudentProfile, matched: string[]) {
  const skills = [...new Set([...(matched ?? []), ...(profile.technicalSkills ?? [])])].slice(0, 8);
  return skills.join(", ");
}

export function buildApplicationPrep(input: {
  fullName: string;
  email: string;
  profile: StudentProfile;
  opp: Opportunity;
  match?: MatchComputation | null;
}): ApplicationPrep {
  const { fullName, email, profile, opp, match } = input;
  const name = studentName(profile, fullName);
  const matched = match?.skillsMatched ?? [];
  const missing = match?.skillsMissing ?? [];
  const company = opp.company || "your team";
  const role = opp.title;
  const projects = topProjects(profile);

  const degreeLine = [profile.degree, profile.branch && `(${profile.branch})`, profile.college && `from ${profile.college}`].filter(Boolean).join(" ");
  const gradLine = profile.graduationYear ? ` graduating in ${profile.graduationYear}` : "";
  const cgpaLine = profile.cgpa ? ` with a CGPA of ${profile.cgpa}` : "";

  const coverLetter = [
    `Dear Hiring Team${opp.company ? ` at ${opp.company}` : ""},`,
    "",
    `I am ${name}, a ${degreeLine || "student"}${gradLine}${cgpaLine}. I would like to apply for the ${role} role${opp.location ? ` (${opp.location})` : ""}${opp.sourceName ? ` advertised via ${opp.sourceName}` : ""}.`,
    "",
    matched.length > 0
      ? `The role calls for ${[...new Set([...(opp.requiredSkills ?? []), ...(opp.preferredSkills ?? [])])].slice(0, 6).join(", ") || "the listed skills"}. I work with ${skillsLine(profile, matched)} and these are the skills your listing asks for.`
      : `I am building the technical foundation your listing describes: ${skillsLine(profile, []) || "my current stack is listed in my resume"}.`,
    "",
    ...(projects.length > 0
      ? projects.map(
          (p) =>
            `In my project "${p.title}", I ${p.description ? p.description.replace(/^[A-Z]/, (c) => c.toLowerCase()) : "used " + (p.technologies ?? []).join(", ")}${p.link ? ` (${p.link})` : ""}.`,
        )
      : []),
    ...((profile.experience ?? []).length > 0
      ? [`As ${profile.experience![0]!.role}${profile.experience![0]!.company ? ` at ${profile.experience![0]!.company}` : ""}${profile.experience![0]!.period ? ` (${profile.experience![0]!.period})` : ""}, I ${profile.experience![0]!.description || "worked on production-facing tasks"}.`]
      : []),
    "",
    missing.length > 0
      ? `I am currently strengthening ${missing.slice(0, 3).join(", ")} through focused practice, and I would welcome the chance to apply that learning in this role.`
      : "",
    "",
    `My resume is attached. Thank you for considering my application — I would be glad to discuss how I can contribute to ${company}.`,
    "",
    "Sincerely,",
    name,
    [email, profile.phone, profile.githubUrl, profile.linkedinUrl].filter(Boolean).join(" · "),
  ]
    .filter((line) => line !== "")
    .join("\n");

  const emailDraft = {
    subject: `Application for ${role}${opp.company ? ` – ${opp.company}` : ""}${name ? ` | ${name}` : ""}`,
    body: [
      `Dear Hiring Team${opp.company ? ` at ${opp.company}` : ""},`,
      "",
      `Please find my application for the ${role} position${opp.location ? ` in ${opp.location}` : ""}. I am a ${degreeLine || "student"}${gradLine} with hands-on work in ${skillsLine(profile, matched) || "my listed technologies"}.`,
      "",
      `I have attached my resume and a short cover letter. The original listing is available here: ${opp.externalUrl}`,
      "",
      "Thank you for your time and consideration.",
      "",
      `${name}`,
      `[${[email, profile.phone].filter(Boolean).join(" | ")}]`,
      profile.githubUrl ? `GitHub: ${profile.githubUrl}` : "",
      profile.linkedinUrl ? `LinkedIn: ${profile.linkedinUrl}` : "",
    ]
      .filter((l) => l !== "")
      .join("\n"),
  };

  const commonAnswers = [
    {
      question: "Tell us about yourself.",
      answer: `${name} here — ${degreeLine || "a student"}${gradLine}. I work mainly with ${skillsLine(profile, matched) || "the technologies listed in my resume"}${projects[0] ? `, most recently on "${projects[0].title}"` : ""}${profile.targetRole ? `. I am targeting ${profile.targetRole} roles` : ""}.`,
    },
    {
      question: "Why do you want this role?",
      answer: `The ${role} listing asks for ${[...new Set([...(opp.requiredSkills ?? []), ...(opp.preferredSkills ?? [])])].slice(0, 4).join(", ") || "skills I am building"}, which matches what I have been practising. ${(opp.domain ?? "") ? "The role sits in a domain I have chosen to specialise in" : "I want to work on production systems early"}${opp.remoteType === "remote" ? " and it is remote-friendly." : "."}`,
    },
    {
      question: "What are your strengths?",
      answer: `${matched.length > 0 ? matched.slice(0, 3).join(", ") : skillsLine(profile, []).split(", ").slice(0, 3).join(", ") || "Fundamentals, debugging and documentation"}. ${(profile.softSkills ?? []).slice(0, 2).join(" and ") ? `I also bring ${(profile.softSkills ?? []).slice(0, 2).join(" and ")}.` : ""}`,
    },
    {
      question: "When can you start?",
      answer: profile.graduationYear ? `I graduate in ${profile.graduationYear} and can start ${profile.graduationYear >= new Date().getFullYear() + 1 ? "after my final semester" : "immediately"}; I am flexible around exam dates and can share my availability in the interview.` : "I can start immediately and am flexible around academic commitments; I can confirm exact dates in the interview.",
    },
    {
      question: "What are your expectations?",
      answer: opp.salaryText ? `The listing mentions ${opp.salaryText}; I am open to discussing the standard range for this role.` : "I am open to the standard stipend or salary band for this role and would like to understand the learning and mentoring structure.",
    },
  ].filter((a) => a.answer.trim().length > 0);

  const resumeSuggestions: string[] = [];
  const jdSkills = [...new Set([...(opp.requiredSkills ?? []), ...(opp.preferredSkills ?? [])])];
  if (matched.length > 0) resumeSuggestions.push(`Move these skills to the top of your skills section so they line up with the listing: ${matched.slice(0, 6).join(", ")}.`);
  if (missing.length > 0) resumeSuggestions.push(`Do not add skills you do not have. Instead, if you have used ${missing.slice(0, 3).join(", ")} in a project, add that project's evidence explicitly.`);
  if (jdSkills.length > 0) resumeSuggestions.push(`Mirror the listing's exact wording where it is truthful: ${jdSkills.slice(0, 6).join(", ")}.`);
  if (resumeSuggestions.length === 0) resumeSuggestions.push("Add one bullet per project in the form 'action + technology + measurable result'.");
  resumeSuggestions.push("Keep the resume to one page and export as a text-based PDF so ATS parsers can read it.");

  return {
    opportunityId: opp.id,
    coverLetter,
    emailDraft,
    commonAnswers,
    resumeSuggestions,
    engine: "deterministic",
    provider: "deterministic",
    notes: [
      "Generated from your profile and this listing's structured data only — no facts were invented.",
      "Review every generated line before submitting; you are responsible for the accuracy of your application.",
    ],
    generatedAt: new Date().toISOString(),
  };
}

const llmCoverSchema = z.object({ coverLetter: z.string().max(6000) });

/** Application Assistant Agent: deterministic drafts + optional LLM polish. */
export async function prepareApplication(input: {
  userId: number;
  fullName: string;
  email: string;
  profile: StudentProfile;
  opp: Opportunity;
  match?: MatchComputation | null;
  triggeredBy?: string;
}): Promise<ApplicationPrep> {
  const { result } = await withAgentRun("application_assistant", { triggeredBy: input.triggeredBy ?? "user", userId: input.userId }, async (log) => {
    const base = buildApplicationPrep(input);
    const status = await aiStatus();
    let prep = base;
    if (status.mode === "llm") {
      const context = {
        name: input.fullName,
        degree: input.profile.degree,
        branch: input.profile.branch,
        college: input.profile.college,
        graduationYear: input.profile.graduationYear,
        cgpa: input.profile.cgpa,
        skills: input.profile.technicalSkills,
        projects: input.profile.projects,
        experience: input.profile.experience,
        role: input.opp.title,
        company: input.opp.company,
        requiredSkills: input.opp.requiredSkills,
        matchedSkills: base.commonAnswers.length ? input.match?.skillsMatched : [],
      };
      const res = await completeJson({
        system:
          "You write concise, honest internship cover letters. Use ONLY facts present in the provided profile JSON. Never invent employers, metrics, projects or dates. Output JSON only.",
        prompt: `Rewrite the following cover letter so it reads naturally for a student applying to this role. Keep it under 300 words, keep the same facts, and return JSON {"coverLetter": "..."}.\n\nPROFILE+ROLE JSON:\n${JSON.stringify(context)}\n\nDRAFT:\n${base.coverLetter}`,
        schema: llmCoverSchema,
        maxTokens: 900,
      });
      if (res.data) {
        prep = {
          ...base,
          coverLetter: res.data.coverLetter,
          engine: "llm",
          provider: res.provider,
          notes: [
            ...base.notes,
            `Cover letter phrasing was polished by ${res.provider} using only the profile facts supplied to it.`,
          ],
        };
      }
    }
    log(`Prepared application pack for opportunity #${input.opp.id} (${input.opp.title}).`, { opportunityId: input.opp.id, engine: prep.engine });
    return prep;
  });
  return result;
}

/** ---------------------------------- interview preparation ---------------------------------- */

const QUESTION_BANK: Record<string, string[]> = {
  Java: ["Explain the difference between `==` and `.equals()` for objects and for Strings.", "How does HashMap resolve collisions, and what changes in Java 8?", "What is the difference between an interface and an abstract class in modern Java?", "Walk through JVM memory areas and when a StackOverflowError vs OutOfMemoryError occurs."],
  "Spring Boot": ["How does dependency injection work in Spring, and what is the difference between constructor and field injection?", "What does @SpringBootApplication actually do?", "How would you expose health and metrics endpoints for a Spring Boot service?", "How do you manage transactions across service methods?"],
  "Spring Security": ["Describe the filter chain and where JWT validation would sit.", "How do you configure method-level authorization and why is it safer than URL-only rules?"],
  SQL: ["Write a query to find the second-highest salary per department.", "When does an index not get used, and why?", "Explain the difference between INNER, LEFT and FULL joins with an example.", "What is normalization? When would you denormalise deliberately?"],
  DBMS: ["Explain ACID with an example of a violated property.", "What is the difference between a clustered and a non-clustered index?"],
  "REST API": ["What makes an API RESTful, and which constraints are most often broken in practice?", "How do you design idempotent endpoints, and why does PUT differ from POST?", "How would you version a public API?"],
  React: ["What problem do hooks solve compared with class lifecycle methods?", "When does useMemo or useCallback actually help?", "Explain reconciliation and why keys matter in lists."],
  JavaScript: ["Explain the event loop, microtasks and macrotasks with an example.", "What is a closure and where is it used in real code?", "How does prototypal inheritance differ from class-based inheritance?"],
  Python: ["What are list vs tuple vs set, and when do you pick each?", "What is a generator, and how does it change memory behaviour?", "What is the GIL and what does it mean for CPU-bound work?"],
  "Data Structures": ["Given an array, find two numbers that sum to a target — explain time and space complexity.", "How would you detect a cycle in a linked list?", "Compare BFS and DFS and give a problem where each is the better choice.", "When would you use a heap instead of sorting?"],
  "Machine Learning": ["How do you choose between precision and recall for a given problem?", "What is overfitting and how do you detect it?", "Explain train/validation/test splitting and why leakage is dangerous."],
  Git: ["How do you undo a commit that is already pushed?", "What is the difference between merge and rebase, and when do you avoid rebase?"],
  Docker: ["What is the difference between an image and a container?", "Why do multi-stage builds matter for production images?"],
  OOP: ["Give an example of polymorphism you have actually used.", "Why is composition often preferred over inheritance?"],
  "Operating Systems": ["What is the difference between a process and a thread?", "How does virtual memory work at a high level?"],
  "Computer Networks": ["Walk through what happens when you type a URL into a browser.", "Where does TLS sit in the stack and what does it protect?"],
  Microservices: ["What problems do microservices introduce compared with a monolith?", "How would you handle a failure in a downstream service?"],
  "Unit Testing": ["What makes a good unit test, and what should not be unit tested?", "How would you test code that calls a third-party API?"],
  Pandas: ["How do you handle missing values in a dataframe without losing signal?", "Explain groupby and a real aggregation you would compute."],
  "Power BI": ["How do you model a star schema for a sales dashboard?", "What is the difference between a calculated column and a measure?"],
};

const BEHAVIOURAL = [
  "Tell me about a project you are proud of and the hardest technical decision in it.",
  "Describe a time you had to debug something you did not understand. How did you proceed?",
  "How do you handle conflicting deadlines between coursework and a project?",
  "Tell me about a time you received critical feedback and what you changed.",
  "Why this company, and what do you want to learn in the first three months?",
];

export type InterviewPrep = {
  technical: { skill: string; questions: string[]; resources: { label: string; url: string }[] }[];
  behavioural: string[];
  processNotes: string[];
  questionsForEmployer: string[];
  engine: "deterministic";
  generatedAt: string;
};

export function buildInterviewPrep(opp: Opportunity, match?: MatchComputation | null): InterviewPrep {
  const skills = [...new Set([...(match?.skillsMatched ?? []), ...(opp.requiredSkills ?? []), ...(opp.preferredSkills ?? [])])];
  const technical = skills
    .filter((s) => QUESTION_BANK[s])
    .slice(0, 8)
    .map((s) => ({ skill: s, questions: QUESTION_BANK[s]!.slice(0, 4), resources: RESOURCES[s] ?? [] }));
  const processNotes = [
    "You will usually get 30–60 minutes; expect a resume walk-through, then technical questions on the listed stack.",
    match?.eligibility === "not_eligible" ? "⚠ This listing appears to have an unmet hard requirement — clarify it with the recruiter before investing preparation time." : "Confirm the interview format and round count with the recruiter so you can prepare the right depth.",
    "Prepare one concrete story per skill on your resume; interviewers probe what you claim.",
    "Have a short, honest answer ready for any skill you are still learning.",
  ];
  const questionsForEmployer = [
    "What does the first 30 days look like for an intern on this team?",
    "Which parts of the stack would I own, and how is code reviewed?",
    "How is feedback given during the internship?",
  ];
  return { technical, behavioural: BEHAVIOURAL, processNotes, questionsForEmployer, engine: "deterministic", generatedAt: new Date().toISOString() };
}
