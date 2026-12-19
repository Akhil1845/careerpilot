import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_WEIGHTS, normalizeWeights } from "../src/lib/weights.ts";
import { classifyDomain, extractSkillsFromText, isTechnicalSkill, normalizeSkills } from "../src/lib/skills.ts";

describe("normalizeWeights", () => {
  it("falls back to defaults when input is missing or all zeros", () => {
    assert.deepEqual(normalizeWeights(), DEFAULT_WEIGHTS);
    assert.deepEqual(normalizeWeights({ skills: 0, experience: 0, education: 0, keywords: 0 }), DEFAULT_WEIGHTS);
  });

  it("normalizes arbitrary positive weights to sum to 100", () => {
    const w = normalizeWeights({ skills: 2, experience: 1, education: 1, keywords: 1 });
    assert.equal(Math.round(w.skills + w.experience + w.education + w.keywords), 100);
    assert.equal(w.skills, 40);
  });
});

describe("skills and domain classification", () => {
  it("normalizes aliases and separates technical from soft skills", () => {
    const normalized = normalizeSkills(["reactjs", "ts", "postgres", "communication"]);
    assert.ok(normalized.includes("React"));
    assert.ok(normalized.includes("TypeScript"));
    assert.ok(normalized.includes("PostgreSQL"));
    assert.equal(isTechnicalSkill("TypeScript"), true);
    assert.equal(isTechnicalSkill("Communication"), false);
  });

  it("extracts skills and classifies domains from job text", () => {
    const skills = extractSkillsFromText("Looking for a Python, FastAPI, Docker, and PostgreSQL backend developer.");
    assert.ok(skills.includes("Python"));
    assert.ok(skills.includes("Docker"));
    assert.ok(skills.includes("PostgreSQL"));
    assert.equal(classifyDomain("Machine Learning Intern", "Build PyTorch and NLP pipelines"), "ai_ml");
  });

  it("avoids substring false positives and handles single-letter skills and long resumes accurately", () => {
    const clean = extractSkillsFromText("Send email with HTML and JavaScript forms. Proficient in Java. C++ and C# backend experience.");
    assert.equal(clean.includes("Machine Learning"), false);
    assert.equal(clean.includes("Java"), true);
    assert.equal(clean.includes("JavaScript"), true);
    assert.equal(clean.includes("HTML"), true);
    assert.equal(clean.includes("C++"), true);
    assert.equal(clean.includes("C#"), true);
    assert.equal(clean.includes("C"), false);

    const initials = extractSkillsFromText("Prepared by John C. Smith and A. R. Patel at R&D Labs.");
    assert.equal(initials.includes("C"), false);
    assert.equal(initials.includes("R"), false);

    const explicitCR = extractSkillsFromText("Core languages: C, R, Python");
    assert.equal(explicitCR.includes("C"), true);
    assert.equal(explicitCR.includes("R"), true);
    assert.equal(explicitCR.includes("Python"), true);

    const longText = `${"Experience bullet line\n".repeat(3200)}\nAdditional stack: Kubernetes`;
    assert.ok(longText.length > 60000);
    assert.equal(extractSkillsFromText(longText).includes("Kubernetes"), true);
  });
});
