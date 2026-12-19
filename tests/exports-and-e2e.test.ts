import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildApplicationsCsv, coverLetterDocxBuffer, resumeDocxBuffer, toSafeCsvCell } from "../src/lib/export-doc.ts";
import { ResumeParseError, parseResume } from "../src/lib/resume-parser.ts";
import { rateLimit } from "../src/lib/http.ts";

describe("CSV export and formula safety", () => {
  it("neutralizes leading formula triggers and quotes special characters", () => {
    assert.equal(toSafeCsvCell("=CMD('calc')"), `"'=CMD('calc')"`);
    assert.equal(toSafeCsvCell("+1+2"), `"'+1+2"`);
    assert.equal(toSafeCsvCell("-100"), `"'-100"`);
    assert.equal(toSafeCsvCell("@SUM(A1)"), `"'@SUM(A1)"`);
    assert.equal(toSafeCsvCell('Role, "Backend"'), `"Role, ""Backend"""`);
  });

  it("formats applications rows into valid UTF-8 BOM CSV", () => {
    const csv = buildApplicationsCsv([
      {
        title: "Backend Intern",
        company: 'Acme "Cloud", Inc.',
        opportunityType: "internship",
        status: "Applied",
        matchScore: 87.6,
        location: "Hyderabad",
        sourceName: "Greenhouse",
        deadline: "2026-12-31",
        appliedAt: "2026-12-19",
        updatedAt: "2026-12-19",
        externalUrl: "https://example.com/job/1",
        notes: "=malicious()",
      },
    ]);
    assert.ok(csv.startsWith(`\uFEFF"Title","Company",`));
    assert.ok(csv.includes(`"Acme ""Cloud"", Inc."`));
    assert.ok(csv.includes(",\"88\","));
    assert.ok(csv.includes(`"'=malicious()"`));
  });
});

describe("DOCX generation", () => {
  it("builds valid DOCX ZIP containers for cover letters and resumes", async () => {
    const coverBuf = await coverLetterDocxBuffer({
      title: "Software Engineer Intern",
      company: "Acme Labs",
      coverLetter: "Dear Hiring Team,\n\nI built PostgreSQL and TypeScript services.",
      emailSubject: "Application — Software Engineer Intern",
      emailBody: "Please find my resume attached.",
      resumeSuggestions: ["Highlight distributed caching benchmark"],
    });
    assert.ok(coverBuf.byteLength > 1000);
    assert.equal(coverBuf.subarray(0, 2).toString("latin1"), "PK");

    const resumeBuf = await resumeDocxBuffer({
      fullName: "Candidate Demo",
      filename: "resume.pdf",
      score: 85,
      atsScore: 90,
      contact: {
        email: "candidate@example.com",
        phone: null,
        github: "https://github.com/candidate",
        linkedin: null,
        leetcode: null,
        portfolio: null,
      },
      skills: { technical: ["Java", "PostgreSQL", "Docker"], soft: ["Teamwork"] },
      education: { degree: "B.Tech", branch: "AI & DS", college: "Tech University", graduationYear: 2026, cgpa: 8.7 },
      experience: [{ role: "Backend Intern", company: "Acme", period: "2025" }],
      projects: [{ title: "Job Radar", description: "Automated job aggregator", technologies: ["Next.js", "PostgreSQL"] }],
      certifications: [{ name: "AWS Cloud Practitioner", issuer: "AWS" }],
      achievements: ["Hackathon finalist"],
    });
    assert.ok(resumeBuf.byteLength > 1000);
    assert.equal(resumeBuf.subarray(0, 2).toString("latin1"), "PK");
  });
});

describe("rate limit and scanned PDF fallback", () => {
  it("enforces fixed-window limits in fallback mode cleanly", () => {
    const key = `unit-test-${Date.now()}`;
    assert.equal(rateLimit(key, 2, 10_000).allowed, true);
    assert.equal(rateLimit(key, 2, 10_000).allowed, true);
    const blocked = rateLimit(key, 2, 10_000);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfter >= 1);
  });

  it("throws ResumeParseError cleanly on invalid/unreadable PDF and DOCX bytes", async () => {
    await assert.rejects(() => parseResume(Buffer.from("%PDF-1.4 broken content"), "application/pdf", "scan.pdf"), ResumeParseError);
    await assert.rejects(() => parseResume(Buffer.from("PK\x03\x04brokenzip"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "broken.docx"), ResumeParseError);
  });
});
