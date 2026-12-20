import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MIN_DISCOVERY_COMPLETION, computeCompletion, profileCompletionGate } from "../src/lib/profile.ts";
import { computeMatch, degreesCompatible } from "../src/lib/agents/matching.ts";
import { analyseListing, verifyOne } from "../src/lib/agents/verification.ts";
import { isRelevant, normalizeOpportunity } from "../src/lib/agents/discovery.ts";
import { analyzeResumeDeterministic } from "../src/lib/agents/resume.ts";
import {
  CONNECTORS,
  mapOracleRequisitionToOpportunity,
  parseAmazonJobsResponse,
  parseBoardList,
  parseGoogleCareersFeed,
  parseOracleRequisitionsResponse,
  pickPrioritizedRows,
} from "../src/lib/agents/connectors.ts";
import type { Opportunity, StudentProfile } from "../src/db/schema.ts";

function makeProfile(overrides: Partial<StudentProfile> = {}): StudentProfile {
  return {
    id: 1,
    userId: 1,
    phone: null,
    college: "ABC Institute",
    degree: "B.Tech",
    branch: "Computer Science",
    graduationYear: 2026,
    cgpa: 8.5,
    location: "Hyderabad",
    preferredLocations: ["Hyderabad", "Bengaluru"],
    workModes: ["remote", "hybrid"],
    preferredDomains: ["software_engineering"],
    technicalSkills: ["TypeScript", "React", "Next.js", "PostgreSQL", "Docker"],
    softSkills: ["Communication"],
    projects: [{ title: "CareerPilot", description: "Fullstack app", technologies: ["Next.js", "PostgreSQL"] }],
    certifications: [],
    experience: [],
    achievements: [],
    githubUrl: "https://github.com/student",
    linkedinUrl: "https://linkedin.com/in/student",
    leetcodeUrl: null,
    portfolioUrl: null,
    otherProfileUrl: null,
    targetRole: "Full Stack Developer",
    yearsExperience: 0,
    headline: "CS Final Year",
    completion: 0,
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeOpportunity(overrides: Partial<Opportunity> = {}): Opportunity {
  return {
    id: 10,
    sourceKey: "arbeitnow",
    sourceName: "Arbeitnow",
    sourceId: "role-10",
    externalUrl: "https://example.com/jobs/10",
    title: "Full Stack Software Engineer Intern",
    company: "Acme Labs",
    companyLogoUrl: null,
    description: "Build web applications using TypeScript, React, Next.js, and PostgreSQL. Minimum CGPA 7.0 required for 2026 batch.",
    opportunityType: "internship",
    employmentType: "internship",
    domain: "software_engineering",
    location: "Remote",
    remoteType: "remote",
    salaryText: null,
    salaryMin: null,
    salaryMax: null,
    currency: null,
    durationText: "6 months",
    postedAt: new Date(),
    deadline: new Date(Date.now() + 7 * 86400_000),
    requiredSkills: ["TypeScript", "React", "PostgreSQL"],
    preferredSkills: ["Docker"],
    tags: ["React", "TypeScript"],
    eligibility: "2026 batch, CGPA 7.0",
    degreeRequirement: "B.Tech",
    experienceRequirement: null,
    fingerprint: "fp-10",
    verificationStatus: "discovered",
    verificationScore: 0,
    verificationNotes: [],
    linkStatus: null,
    verifiedAt: null,
    duplicateOf: null,
    isActive: true,
    firstSeenAt: new Date(),
    lastSeenAt: new Date(),
    createdAt: new Date(),
    ...overrides,
  };
}

describe("profile completion", () => {
  it("computes bounded completion score", () => {
    const score = computeCompletion(makeProfile());
    assert.ok(score > 60 && score <= 100);
    assert.equal(computeCompletion({}), 0);
  });

  it("enforces the 50% minimum profile completion gate before discovery/matching", () => {
    assert.equal(MIN_DISCOVERY_COMPLETION, 50);
    const emptyGate = profileCompletionGate({});
    assert.equal(emptyGate.allowed, false);
    assert.equal(emptyGate.completion, 0);
    assert.equal(emptyGate.remaining, 50);
    assert.ok(emptyGate.missingFields.length > 0);

    const partialGate = profileCompletionGate({ college: "ABC Institute", degree: "B.Tech", technicalSkills: ["Java", "Python", "SQL"] });
    assert.equal(partialGate.allowed, false);
    assert.ok(partialGate.completion < 50);

    const readyGate = profileCompletionGate(makeProfile());
    assert.equal(readyGate.allowed, true);
    assert.equal(readyGate.remaining, 0);
  });
});

describe("matching agent", () => {
  it("scores strong skill matches high and marks eligible", () => {
    const res = computeMatch(makeProfile(), makeOpportunity(), undefined);
    assert.ok(res.score >= 70);
    assert.equal(res.eligibility, "eligible");
    assert.ok(res.skillsMatched.includes("TypeScript"));
    assert.equal(res.skillsMissing.length, 0);
  });

  it("marks not_eligible when CGPA cut-off or deadline fails", () => {
    const lowCgpa = computeMatch(makeProfile({ cgpa: 6.2 }), makeOpportunity(), undefined);
    assert.equal(lowCgpa.eligibility, "not_eligible");

    const expired = computeMatch(makeProfile(), makeOpportunity({ deadline: new Date(Date.now() - 86400_000) }), undefined);
    assert.equal(expired.eligibility, "not_eligible");
  });

  it("handles degree compatibility without substring false positives and keeps unspecified education neutral", () => {
    assert.equal(degreesCompatible("Bachelor's degree in CS", "B.Tech"), true);
    assert.equal(degreesCompatible("Master's or PhD required", "B.Tech"), false);
    assert.equal(degreesCompatible("Backend Systems Specialization", "BE"), true);

    const unspecifiedEdu = computeMatch(
      makeProfile({ technicalSkills: ["Java"], projects: [] }),
      makeOpportunity({
        degreeRequirement: null,
        eligibility: null,
        description: "Looking for a TypeScript and PostgreSQL developer.",
        requiredSkills: ["TypeScript", "PostgreSQL"],
        preferredSkills: ["Docker"],
      }),
      undefined,
    );
    assert.equal(unspecifiedEdu.breakdown.education, 8.3);
    assert.equal(unspecifiedEdu.breakdown.skills, 0);
    assert.ok(unspecifiedEdu.score < 40);
  });
});

describe("verification agent heuristics", () => {
  it("flags recruitment fraud patterns and URL shorteners as critical", () => {
    const notes = analyseListing(
      makeOpportunity({
        externalUrl: "http://bit.ly/apply-now",
        description: "Guaranteed job! Pay a registration fee of 500 and contact hr@gmail.com on WhatsApp.",
      }),
    );
    const codes = new Set(notes.map((n) => n.code));
    assert.ok(codes.has("insecure_application_url"));
    assert.ok(codes.has("url_shortener"));
    assert.ok(codes.has("fee_request"));
    assert.ok(codes.has("off_platform_chat"));
    assert.ok(codes.has("guaranteed_placement"));
    assert.ok(codes.has("personal_email"));
  });

  it("marks expired opportunities as expired and flags invalid application URLs", async () => {
    const expired = await verifyOne(
      makeOpportunity({ deadline: new Date(Date.now() - 86400_000) }),
      { checkLink: false },
    );
    assert.equal(expired.status, "expired");

    const invalidNotes = analyseListing(makeOpportunity({ externalUrl: "javascript:alert(1)" }));
    assert.ok(invalidNotes.some((n) => n.code === "invalid_application_url" && n.level === "critical"));
  });
});

describe("discovery relevance filter", () => {
  it("accepts tech roles and rejects non-tech roles", () => {
    const connectorStub = {
      key: "test",
      name: "Test",
      kind: "api" as const,
      homepage: "https://example.com",
      docsUrl: "https://example.com",
      authRequirement: "none" as const,
      requiredEnv: [],
      permittedUseNote: "test",
      maxPages: 1,
      configured: () => true,
      fetchPage: async () => ({ items: [], hasMore: false, fetched: 0 }),
    };

    const tech = normalizeOpportunity(connectorStub, {
      sourceId: "1",
      url: "https://example.com/1",
      title: "Backend Software Engineer Intern",
      company: "Example",
      description: "Node.js and PostgreSQL internship",
      tags: ["Node.js", "PostgreSQL"],
    });
    assert.equal(isRelevant(tech).keep, true);

    const sales = normalizeOpportunity(connectorStub, {
      sourceId: "2",
      url: "https://example.com/2",
      title: "Regional Account Executive Sales Manager",
      company: "Example",
      description: "Manage B2B sales quota and territory",
      tags: ["Sales"],
    });
    assert.equal(isRelevant(sales).keep, false);

    const xss = normalizeOpportunity(connectorStub, {
      sourceId: "3",
      url: "javascript:alert(1)",
      companyLogoUrl: "javascript:alert(2)",
      title: "Software Engineer Intern",
      company: "Example",
      description: "Build TypeScript services",
    });
    assert.equal(xss.companyLogoUrl, null);
    assert.equal(isRelevant(xss).keep, false);

    const expired = normalizeOpportunity(connectorStub, {
      sourceId: "4",
      url: "https://example.com/4",
      title: "Software Engineer Intern",
      company: "Example",
      description: "Build TypeScript services",
      deadline: new Date(Date.now() - 86400_000),
    });
    assert.equal(isRelevant(expired).keep, false);
    assert.equal(isRelevant(expired).reason, "deadline_passed");
  });

  it("prioritizes internship/engineering roles and parses board token overrides", () => {
    assert.deepEqual(parseBoardList(undefined, ["stripe", "openai"]), ["stripe", "openai"]);
    assert.deepEqual(parseBoardList("none", ["stripe"]), []);
    assert.deepEqual(parseBoardList("stripe, figma, stripe", ["openai"]), ["stripe", "figma"]);

    const rows = [
      { title: "Account Executive", date: new Date("2026-12-01") },
      { title: "Software Engineer Intern", date: new Date("2026-11-01") },
      { title: "Backend Engineer", date: new Date("2026-12-10") },
    ];
    const picked = pickPrioritizedRows(rows, (r) => r.title, (r) => r.date, 2);
    assert.equal(picked[0]?.title, "Software Engineer Intern");
    assert.equal(picked[1]?.title, "Backend Engineer");
  });
});

describe("resume analyzer accuracy", () => {
  it("reads sections past 60 lines and avoids 'to be' degree false positives", () => {
    const fillerLines = Array.from({ length: 70 }, (_, i) => `- Built service module ${i + 1} with Java`).join("\n");
    const resumeText = [
      "Candidate Name",
      "candidate@example.com | github.com/candidate",
      "Summary",
      "Final year engineering student expected to be graduating soon.",
      "Projects",
      fillerLines,
      "Certifications",
      "- AWS Certified Cloud Practitioner by Amazon Web Services",
    ].join("\n");

    const analyzed = analyzeResumeDeterministic(resumeText);
    assert.equal(analyzed.education.degree, null);
    assert.ok(analyzed.sectionsFound.includes("projects"));
    assert.equal(analyzed.certifications.length, 1);
  });
});

describe("keyless enterprise connectors", () => {
  it("parses Google Careers XML feed with HTML-escaped descriptions and India/intern priority", () => {
    const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
    <feed>
      <job>
        <published>2026-04-01T10:00:00Z</published>
        <jobid>101</jobid>
        <title>Financial Analyst &amp; Ops</title>
        <description>&lt;p&gt;Finance team role&lt;/p&gt;</description>
        <url>https://careers.google.com/jobs/results/101</url>
        <jobtype>FULL_TIME</jobtype>
        <employer>Google</employer>
        <categories><category>Finance</category></categories>
        <locations><location><city>Austin</city><state>TX</state><country>United States</country></location></locations>
      </job>
      <job>
        <published>2026-04-05T10:00:00Z</published>
        <jobid>102</jobid>
        <title>Software Engineer, Cloud &amp; AI</title>
        <description>&lt;p&gt;Build distributed systems with Java &amp;amp; Python.&lt;/p&gt;</description>
        <url>https://careers.google.com/jobs/results/102</url>
        <jobtype>FULL_TIME</jobtype>
        <employer>Google</employer>
        <categories><category>Software Engineering</category></categories>
        <locations><location><city>Bengaluru</city><state>Karnataka</state><country>India</country></location></locations>
        <isRemote>No</isRemote>
      </job>
      <job>
        <published>2026-04-04T10:00:00Z</published>
        <jobid>103</jobid>
        <title>Research Scientist Intern</title>
        <description>&lt;p&gt;ML research internship&lt;/p&gt;</description>
        <url>https://careers.google.com/jobs/results/103</url>
        <jobtype>INTERN</jobtype>
        <employer>DeepMind</employer>
        <categories><category>AI &amp; ML</category></categories>
        <locations><location><city>London</city><country>United Kingdom</country></location></locations>
        <isRemote>Yes</isRemote>
      </job>
    </feed>`;

    const { items, fetched } = parseGoogleCareersFeed(sampleXml, 10);
    assert.equal(fetched, 3);
    assert.equal(items.length, 2);
    assert.equal(items[0]?.title, "Research Scientist Intern");
    assert.equal(items[0]?.company, "Google DeepMind");
    assert.equal(items[0]?.remote, true);
    assert.equal(items[1]?.title, "Software Engineer, Cloud & AI");
    assert.equal(items[1]?.location, "Bengaluru, Karnataka, India");
    assert.equal(items[1]?.description, "Build distributed systems with Java & Python.");
  });

  it("registers unique connector keys including keyless enterprise feeds", () => {
    const keys = CONNECTORS.map((c) => c.key);
    assert.equal(new Set(keys).size, keys.length);
    for (const expectedKey of ["google_careers", "amazon_jobs", "oracle_careers", "devglobaljobs", "himalayas", "smartrecruiters"]) {
      const connector = CONNECTORS.find((c) => c.key === expectedKey);
      assert.ok(connector, `Expected connector ${expectedKey}`);
      assert.equal(connector.authRequirement, "none");
      assert.equal(connector.configured(), true);
    }
  });

  it("normalizes Amazon Jobs JSON and Oracle Cloud HCM requisitions cleanly", () => {
    const amz = parseAmazonJobsResponse({
      jobs: [
        {
          id_icims: "10633738",
          title: "Software Dev Engineer Intern",
          company_name: "ADCI - Karnataka",
          job_path: "/en/jobs/10633738/sde-intern",
          description: "<p>Build backend systems.</p>",
          basic_qualifications: "- Java or Python",
          normalized_location: "Bengaluru, Karnataka, IND",
          posted_date: "December 18, 2026",
          is_intern: true,
        },
      ],
    });
    assert.equal(amz.length, 1);
    assert.equal(amz[0]?.company, "Amazon");
    assert.equal(amz[0]?.url, "https://www.amazon.jobs/en/jobs/10633738/sde-intern");
    assert.equal(amz[0]?.employmentType, "internship");
    assert.ok(amz[0]?.description.includes("Java or Python"));

    const reqs = parseOracleRequisitionsResponse({
      items: [
        {
          requisitionList: [
            {
              Id: "338542",
              Title: "Software Engineer Intern",
              PostedDate: "2026-12-16",
              PrimaryLocation: "Bengaluru, Karnataka, India",
              ShortDescriptionStr: "OCI distributed cloud team.",
              WorkplaceType: "Hybrid",
            },
          ],
        },
      ],
    });
    assert.equal(reqs.length, 1);
    const mapped = mapOracleRequisitionToOpportunity(reqs[0]!, {
      Id: "338542",
      Title: "Software Engineer Intern",
      ExternalDescriptionStr: "<p>Work on Oracle Cloud Infrastructure in Java.</p>",
      ExternalQualificationsStr: "<p>Pursuing B.Tech in CS.</p>",
      Category: "Product and Research",
      RequisitionType: "Internship",
    });
    assert.equal(mapped.company, "Oracle");
    assert.equal(mapped.url, "https://eeho.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_45001/job/338542");
    assert.equal(mapped.employmentType, "Internship");
    assert.ok(mapped.description.includes("Oracle Cloud Infrastructure"));
  });
});
