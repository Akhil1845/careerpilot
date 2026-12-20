/**
 * Live HTTP + PostgreSQL end-to-end integration test against a running server.
 * Creates an isolated synthetic test student, exercises auth, URL safety,
 * profile auto-matching, filtered recommendations, resume versioning, bookmarks,
 * tracker, data export, and deletes the synthetic account so no test data remains.
 *
 * Usage: node tests/e2e-smoke.mjs [baseUrl]
 */
import assert from "node:assert/strict";

const BASE = (process.argv[2] || "http://127.0.0.1:3000").replace(/\/+$/, "");

class CookieJar {
  #cookies = new Map();

  update(headers) {
    const setCookies = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const [pair] = raw.split(";");
      if (!pair) continue;
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1).trim();
      if (!val || raw.toLowerCase().includes("max-age=0")) this.#cookies.delete(name);
      else this.#cookies.set(name, val);
    }
  }

  header() {
    return [...this.#cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

async function req(jar, path, opts = {}) {
  const headers = {
    ...(opts.body ? { "content-type": "application/json" } : {}),
    ...(jar.header() ? { cookie: jar.header() } : {}),
    ...(opts.headers ?? {}),
  };
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  jar.update(res.headers);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, text, json };
}

async function main() {
  const jar = new CookieJar();
  const ts = Date.now();
  const email = `e2e.smoke.${ts}@example.com`;
  const password = "SmokeTest!Password2026";

  // 1. Health check
  const health = await req(jar, "/api/health");
  assert.equal(health.status, 200, `Expected /api/health 200, got ${health.status}: ${health.text}`);
  assert.equal(health.json?.status, "ok");

  // 2. Register + auto-session
  const reg = await req(jar, "/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ fullName: "E2E Smoke Student", email, password }),
  });
  assert.equal(reg.status, 201, `Register failed: ${reg.status} ${reg.text}`);
  assert.equal(reg.json?.user?.email, email);
  assert.equal(reg.json?.user?.passwordHash, undefined);

  // 2b. Profiles below 50% completion are blocked from discovering, fetching, or matching jobs
  const blockedDiscover = await req(jar, "/api/opportunities/discover", { method: "POST", body: "{}" });
  assert.equal(blockedDiscover.status, 403, `Expected 403 for <50% discover, got ${blockedDiscover.status}: ${blockedDiscover.text}`);
  assert.equal(blockedDiscover.json?.code, "profile_incomplete");
  assert.equal(blockedDiscover.json?.requiredCompletion, 50);

  const lockedOpps = await req(jar, "/api/opportunities");
  assert.equal(lockedOpps.status, 200);
  assert.equal(lockedOpps.json?.profileLocked, true);
  assert.equal(lockedOpps.json?.items?.length, 0);

  const lockedRecs = await req(jar, "/api/opportunities/recommendations");
  assert.equal(lockedRecs.status, 200);
  assert.equal(lockedRecs.json?.profileLocked, true);
  assert.equal(lockedRecs.json?.items?.length, 0);

  const lockedDash = await req(jar, "/api/dashboard");
  assert.equal(lockedDash.status, 200);
  assert.equal(lockedDash.json?.profile?.profileLocked, true);
  assert.equal(lockedDash.json?.bestMatches?.length, 0);

  // 3. Reject unsafe javascript: URL in certification/project links
  const badUrl = await req(jar, "/api/students/profile", {
    method: "PUT",
    body: JSON.stringify({
      certifications: [{ name: "Bad Cert", issuer: "Test", url: "javascript:alert(1)" }],
    }),
  });
  assert.equal(badUrl.status, 422, `Expected 422 on javascript: cert URL, got ${badUrl.status}`);

  const badProjUrl = await req(jar, "/api/students/profile", {
    method: "PUT",
    body: JSON.stringify({
      projects: [{ title: "XSS Proj", description: "desc", technologies: ["Java"], link: "javascript:alert(2)" }],
    }),
  });
  assert.equal(badProjUrl.status, 422, `Expected 422 on javascript: project URL, got ${badProjUrl.status}`);

  const badDeployUrl = await req(jar, "/api/students/profile", {
    method: "PUT",
    body: JSON.stringify({
      projects: [{ title: "XSS Deploy", description: "desc", technologies: ["Java"], deploymentUrl: "javascript:alert(3)" }],
    }),
  });
  assert.equal(badDeployUrl.status, 422, `Expected 422 on javascript: project deploymentUrl, got ${badDeployUrl.status}`);

  // 4. Valid profile save triggers auto-matching, persists extended project limits + deploymentUrl
  const longDesc = "Built an end-to-end career intelligence platform using TypeScript, Next.js 16, Drizzle ORM, PostgreSQL, and deterministic agents. ".repeat(8).trim();
  assert.ok(longDesc.length > 800 && longDesc.length <= 1500);
  const stack22 = [
    "Next.js", "React", "TypeScript", "Tailwind CSS", "Node.js", "PostgreSQL", "Drizzle ORM", "Zod",
    "Docker", "Git", "REST API", "GraphQL", "Redis", "Prisma", "Vitest", "Playwright",
    "Linux", "Vercel", "Java", "Spring Boot", "Python", "FastAPI",
  ];
  const goodProfile = await req(jar, "/api/students/profile", {
    method: "PUT",
    body: JSON.stringify({
      college: "Test Engineering College",
      degree: "B.Tech",
      branch: "AI & DS",
      graduationYear: 2026,
      cgpa: 8.8,
      technicalSkills: ["Java", "Python", "MySQL", "TypeScript", "React", "Docker"],
      projects: [
        {
          title: "CareerPilot",
          description: longDesc,
          technologies: stack22,
          link: "https://github.com/Akhil1845/careerpilot",
          deploymentUrl: "https://careerpilot-rho-ten.vercel.app",
        },
      ],
      certifications: [{ name: "AWS CCP", issuer: "AWS", url: "https://aws.amazon.com/certification/" }],
    }),
  });
  assert.equal(goodProfile.status, 200, `Profile save failed: ${goodProfile.status} ${goodProfile.text}`);
  assert.equal(typeof goodProfile.json?.matchesUpdated, "number");
  assert.equal(goodProfile.json?.profile?.projects?.[0]?.link, "https://github.com/Akhil1845/careerpilot");
  assert.equal(goodProfile.json?.profile?.projects?.[0]?.deploymentUrl, "https://careerpilot-rho-ten.vercel.app");
  assert.ok(goodProfile.json?.profile?.projects?.[0]?.description.length > 800);
  assert.ok((goodProfile.json?.profile?.projects?.[0]?.technologies?.length ?? 0) >= 21);

  // 4b. Partial project-only update (Edit -> Save project) keeps other profile fields intact
  const editProj = await req(jar, "/api/students/profile", {
    method: "PUT",
    body: JSON.stringify({
      projects: [
        {
          title: "CareerPilot Updated",
          description: longDesc,
          technologies: stack22,
          link: "https://github.com/Akhil1845/careerpilot",
          deploymentUrl: "https://careerpilot-rho-ten.vercel.app",
        },
      ],
    }),
  });
  assert.equal(editProj.status, 200, `Project edit failed: ${editProj.status} ${editProj.text}`);
  assert.equal(editProj.json?.profile?.projects?.[0]?.title, "CareerPilot Updated");
  assert.equal(editProj.json?.profile?.college, "Test Engineering College");
  assert.ok((editProj.json?.profile?.technicalSkills?.length ?? 0) >= 6);

  // 5. Opportunities & Recommendations tolerate NaN query bounds and return valid items
  const opps = await req(jar, "/api/opportunities?limit=abc&page=xyz");
  assert.equal(opps.status, 200, `Expected 200 on NaN pagination params, got ${opps.status}: ${opps.text}`);
  assert.equal(opps.json?.profileLocked, false);
  assert.equal(opps.json?.page, 1);
  assert.equal(opps.json?.limit, 24);

  const recs = await req(jar, "/api/opportunities/recommendations?eligible=1&minScore=abc&limit=999");
  assert.equal(recs.status, 200, `Expected 200 on recommendations filters, got ${recs.status}: ${recs.text}`);
  assert.equal(recs.json?.profileLocked, false);
  assert.equal(recs.json?.limit, 60);

  // 6. Resume upload (text), switch active, delete
  const sampleResume = [
    "E2E Smoke Student",
    `${email} | github.com/e2esmoke`,
    "Education",
    "B.Tech in Artificial Intelligence and Data Science, Test University (2026) CGPA 8.8",
    "Skills",
    "Java, Python, MySQL, React, TypeScript, Docker, Git",
    "Projects",
    "- Autonomous Job Tracker: Built REST API with Next.js, TypeScript and PostgreSQL achieving 40% latency reduction.",
  ].join("\n");

  const r1 = await req(jar, "/api/students/resume", {
    method: "POST",
    body: JSON.stringify({ text: sampleResume, filename: "resume-v1.txt" }),
  });
  assert.equal(r1.status, 201, `Resume 1 upload failed: ${r1.status} ${r1.text}`);
  const id1 = r1.json?.resume?.id;
  assert.ok(Number.isInteger(id1));

  const r2 = await req(jar, "/api/students/resume", {
    method: "POST",
    body: JSON.stringify({ text: `${sampleResume}\n- Second Project: Docker Kubernetes CLI tool`, filename: "resume-v2.txt" }),
  });
  assert.equal(r2.status, 201);
  const id2 = r2.json?.resume?.id;
  assert.ok(Number.isInteger(id2) && id2 !== id1);

  const act = await req(jar, `/api/students/resume/${id1}/activate`, { method: "POST", body: "{}" });
  assert.equal(act.status, 200, `Activate resume failed: ${act.status} ${act.text}`);
  assert.equal(act.json?.active?.id, id1);

  const delRes = await req(jar, `/api/students/resume/${id1}`, { method: "DELETE" });
  assert.equal(delRes.status, 200, `Delete resume failed: ${delRes.status} ${delRes.text}`);

  const listAfterDel = await req(jar, "/api/students/resume");
  assert.equal(listAfterDel.status, 200);
  assert.equal(listAfterDel.json?.active?.id, id2);

  // 6b. Dashboard + saved opportunities succeed concurrently without pool exhaustion
  const [dash, savedList] = await Promise.all([req(jar, "/api/dashboard"), req(jar, "/api/opportunities/saved")]);
  assert.equal(dash.status, 200, `Dashboard failed: ${dash.status} ${dash.text}`);
  assert.equal(dash.json?.profile?.resumeUploaded, true);
  assert.equal(typeof dash.json?.applications?.total, "number");
  assert.equal(savedList.status, 200, `Saved list failed: ${savedList.status} ${savedList.text}`);

  // 6c. Notification removal & Aptitude/Mock Test generate/submit/delete
  const clearReadNotifs = await req(jar, "/api/notifications?scope=read", { method: "DELETE" });
  assert.equal(clearReadNotifs.status, 200, `Clear read notifications failed: ${clearReadNotifs.status} ${clearReadNotifs.text}`);
  const badNotifDel = await req(jar, "/api/notifications/9999999", { method: "DELETE" });
  assert.equal(badNotifDel.status, 404);

  const genTest = await req(jar, "/api/assessments/generate", {
    method: "POST",
    body: JSON.stringify({ category: "mixed", difficulty: "mixed", count: 5, durationMinutes: 10 }),
  });
  assert.equal(genTest.status, 201, `Assessment generate failed: ${genTest.status} ${genTest.text}`);
  assert.equal(genTest.json?.questions?.length, 5);
  assert.equal(genTest.json?.questions?.[0]?.correctIndex, undefined);
  const attemptId = genTest.json?.attempt?.id;
  assert.ok(Number.isInteger(attemptId));

  const submitAnswers = {};
  const firstQ = genTest.json.questions[0];
  const draftPatch = await req(jar, `/api/assessments/${attemptId}`, {
    method: "PATCH",
    body: JSON.stringify({ answers: { [firstQ.id]: 1 } }),
  });
  assert.equal(draftPatch.status, 200, `Assessment draft save failed: ${draftPatch.status} ${draftPatch.text}`);
  const resumedAttempt = await req(jar, `/api/assessments/${attemptId}`);
  assert.equal(resumedAttempt.status, 200);
  assert.equal(resumedAttempt.json?.savedAnswers?.[firstQ.id], 1);
  assert.equal(typeof resumedAttempt.json?.attempt?.remainingSeconds, "number");

  for (const q of genTest.json.questions) submitAnswers[q.id] = 0;
  const subTest = await req(jar, `/api/assessments/${attemptId}/submit`, {
    method: "POST",
    body: JSON.stringify({ answers: submitAnswers }),
  });
  assert.equal(subTest.status, 200, `Assessment submit failed: ${subTest.status} ${subTest.text}`);
  assert.equal(subTest.json?.graded?.totalQuestions, 5);

  const expWithAssess = await req(jar, "/api/students/export");
  assert.equal(expWithAssess.status, 200);
  assert.equal(expWithAssess.json?.assessments?.length, 1);

  const delTest = await req(jar, `/api/assessments/${attemptId}`, { method: "DELETE" });
  assert.equal(delTest.status, 200);

  // 7. Data export excludes passwordHash and includes profile/resumes
  const exp = await req(jar, "/api/students/export");
  assert.equal(exp.status, 200, `Export failed: ${exp.status} ${exp.text}`);
  assert.equal(exp.json?.account?.email, email);
  assert.equal(exp.json?.account?.passwordHash, undefined);
  assert.equal(exp.json?.profile?.degree, "B.Tech");
  assert.equal(exp.json?.resumes?.length, 1);

  // 8. Delete synthetic test account cleanly
  const delAcc = await req(jar, "/api/auth/delete-account", {
    method: "POST",
    body: JSON.stringify({ confirmEmail: email, password }),
  });
  assert.equal(delAcc.status, 200, `Delete account failed: ${delAcc.status} ${delAcc.text}`);
  assert.equal(delAcc.json?.deleted, true);

  const afterDelMe = await req(jar, "/api/auth/me");
  assert.equal(afterDelMe.status, 200);
  assert.equal(afterDelMe.json?.user, null);

  console.log("E2E_SMOKE_OK: all 8 integration workflows passed and test account cleaned up.");
}

main().catch((err) => {
  console.error("E2E_SMOKE_FAILED:", err);
  process.exit(1);
});
