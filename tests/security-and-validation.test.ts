import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isPrivateIpAddress,
  isSafeHttpUrl,
  parseBoundedInt,
  safeHttpUrl,
  safeInternalPath,
  safePublicHttpUrl,
} from "../src/lib/url.ts";
import { resolveAndAssertPublicUrl } from "../src/lib/ssrf.ts";
import { probeLink } from "../src/lib/agents/verification.ts";
import { MAX_RESUME_BYTES, ResumeParseError, parseResume } from "../src/lib/resume-parser.ts";

describe("URL and internal-path sanitization", () => {
  it("accepts http(s) URLs and rejects unsafe schemes or malformed links", () => {
    assert.equal(safeHttpUrl("https://github.com/Akhil1845/careerpilot"), "https://github.com/Akhil1845/careerpilot");
    assert.equal(isSafeHttpUrl("http://localhost:3000/opportunities/1"), true);

    for (const bad of ["", "   ", "javascript:alert(1)", "JAVASCRIPT:void(0)", "data:text/html,<script>", "vbscript:msgbox(1)", "/relative/path", "https://bad url.com", null, undefined]) {
      assert.equal(safeHttpUrl(bad), null);
      assert.equal(isSafeHttpUrl(bad), false);
    }
  });

  it("blocks private, loopback, metadata, and internal hosts against SSRF", async () => {
    assert.equal(isPrivateIpAddress("127.0.0.1"), true);
    assert.equal(isPrivateIpAddress("169.254.169.254"), true);
    assert.equal(isPrivateIpAddress("10.0.0.5"), true);
    assert.equal(isPrivateIpAddress("192.168.1.1"), true);
    assert.equal(isPrivateIpAddress("172.16.0.1"), true);
    assert.equal(isPrivateIpAddress("::1"), true);
    assert.equal(isPrivateIpAddress("::ffff:127.0.0.1"), true);
    assert.equal(isPrivateIpAddress("8.8.8.8"), false);

    assert.equal(safePublicHttpUrl("https://careers.google.com/jobs"), "https://careers.google.com/jobs");
    for (const unsafe of [
      "http://localhost:3000/api/health",
      "http://127.0.0.1:5432/",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]:3000/",
      "http://[::ffff:127.0.0.1]/",
      "http://metadata.google.internal/",
      "http://postgres:5432/",
    ]) {
      assert.equal(safePublicHttpUrl(unsafe), null);
      const checked = await resolveAndAssertPublicUrl(unsafe);
      assert.equal(checked.ok, false);
      const probed = await probeLink(unsafe);
      assert.equal(probed.status, "invalid");
    }
  });

  it("restricts internal paths to safe same-origin routes", () => {
    assert.equal(safeInternalPath("/opportunities/42?tab=details"), "/opportunities/42?tab=details");
    assert.equal(safeInternalPath("//attacker.example"), "/dashboard");
    assert.equal(safeInternalPath("/\\attacker.example"), "/dashboard");
    assert.equal(safeInternalPath("https://attacker.example"), "/dashboard");
    assert.equal(safeInternalPath(null, "/login"), "/login");
  });
});

describe("query parameter bounds", () => {
  it("clamps integers and recovers safely from NaN or invalid strings", () => {
    assert.equal(parseBoundedInt(null, 24, 1, 60), 24);
    assert.equal(parseBoundedInt("", 24, 1, 60), 24);
    assert.equal(parseBoundedInt("abc", 24, 1, 60), 24);
    assert.equal(parseBoundedInt("NaN", 1, 1, 500), 1);
    assert.equal(parseBoundedInt("Infinity", 24, 1, 60), 24);
    assert.equal(parseBoundedInt("-5", 24, 1, 60), 1);
    assert.equal(parseBoundedInt("0", 24, 1, 60), 1);
    assert.equal(parseBoundedInt("120", 24, 1, 60), 60);
    assert.equal(parseBoundedInt("12.9", 24, 1, 60), 12);
  });
});

describe("resume file validation", () => {
  it("rejects empty files, oversized files, legacy .doc, and spoofed binaries", async () => {
    await assert.rejects(() => parseResume(Buffer.alloc(0), "application/pdf", "empty.pdf"), ResumeParseError);
    await assert.rejects(() => parseResume(Buffer.alloc(MAX_RESUME_BYTES + 1), "application/pdf", "huge.pdf"), ResumeParseError);
    await assert.rejects(() => parseResume(Buffer.from("hello"), "application/msword", "resume.doc"), ResumeParseError);
    await assert.rejects(() => parseResume(Buffer.from("MZ-fake-exe"), "application/octet-stream", "resume.pdf"), ResumeParseError);
    await assert.rejects(() => parseResume(Buffer.from("not-a-docx"), "application/octet-stream", "resume.docx"), ResumeParseError);
  });
});
