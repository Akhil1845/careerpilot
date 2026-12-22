import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeDatabaseUrl } from "../src/lib/db-url.ts";
import { hashPassword, sha256, verifyPassword } from "../src/lib/password.ts";
import {
  buildGoogleAuthUrl,
  canonicalOAuthStartUrl,
  createOAuthState,
  createPendingGoogleSignupCookie,
  decideGoogleAccountAction,
  sanitizeNextPath,
  verifyOAuthState,
  verifyPendingGoogleSignupCookie,
} from "../src/lib/oauth.ts";

describe("normalizeDatabaseUrl", () => {
  it("adds sslmode=require and uselibpqcompat=true for Supabase pooler URLs", () => {
    const raw = "postgresql://user:pass@aws-1-eu-west-2.pooler.supabase.com:5432/postgres";
    const normalized = normalizeDatabaseUrl(raw);
    const parsed = new URL(normalized);
    assert.equal(parsed.searchParams.get("sslmode"), "require");
    assert.equal(parsed.searchParams.get("uselibpqcompat"), "true");
    assert.equal(parsed.port, "5432");

    const pooled = new URL(normalizeDatabaseUrl(raw, { preferTransactionPooler: true }));
    assert.equal(pooled.port, "6543");
  });

  it("preserves local postgresql URLs unchanged", () => {
    const raw = "postgresql://postgres:postgres@127.0.0.1:5432/app_db";
    assert.equal(normalizeDatabaseUrl(raw), raw);
  });
});

describe("password hashing", () => {
  it("hashes and verifies matching passwords with scrypt", async () => {
    const hash = await hashPassword("CareerPilot!2026");
    assert.ok(hash.startsWith("scrypt:"));
    assert.equal(await verifyPassword("CareerPilot!2026", hash), true);
    assert.equal(await verifyPassword("wrong-password", hash), false);
    assert.equal(await verifyPassword("CareerPilot!2026", "invalid-format"), false);
  });

  it("produces deterministic sha256 digests", () => {
    assert.equal(sha256("token").length, 64);
    assert.equal(sha256("token"), sha256("token"));
    assert.notEqual(sha256("token"), sha256("other"));
  });
});

describe("Google OAuth state and PKCE", () => {
  it("signs and verifies state cookies and rejects tampering", () => {
    const created = createOAuthState({ mode: "login", next: "/recommended" });
    const verified = verifyOAuthState(created.sealedCookie, created.state);
    assert.ok(verified);
    assert.equal(verified.mode, "login");
    assert.equal(verified.next, "/recommended");
    assert.equal(verified.codeVerifier, created.codeVerifier);

    assert.equal(verifyOAuthState(created.sealedCookie, "wrong-state"), null);
    assert.equal(verifyOAuthState(`${created.sealedCookie}tamper`, created.state), null);
  });

  it("sanitizes unsafe open redirects", () => {
    assert.equal(sanitizeNextPath("/applications"), "/applications");
    assert.equal(sanitizeNextPath("https://evil.example"), "/dashboard");
    assert.equal(sanitizeNextPath("//evil.example"), "/dashboard");
    assert.equal(sanitizeNextPath("/\\evil"), "/dashboard");
  });

  it("builds valid Google authorization URLs", () => {
    const url = new URL(
      buildGoogleAuthUrl({
        clientId: "cid-123",
        redirectUri: "http://localhost:3000/api/auth/google/callback",
        state: "st-456",
        codeChallenge: "cc-789",
      }),
    );
    assert.equal(url.origin, "https://accounts.google.com");
    assert.equal(url.searchParams.get("client_id"), "cid-123");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  });

  it("prevents OAuth pre-account takeover and rejects mismatched googleSub links", () => {
    assert.equal(decideGoogleAccountAction({ isActive: false, googleSub: null, emailVerifiedAt: null }, "sub-1"), "disabled");
    assert.equal(decideGoogleAccountAction({ isActive: true, googleSub: "sub-other", emailVerifiedAt: new Date() }, "sub-1"), "mismatch");
    assert.equal(
      decideGoogleAccountAction({ isActive: true, googleSub: null, emailVerifiedAt: null }, "sub-1"),
      "claim_and_reset_password",
    );
    assert.equal(
      decideGoogleAccountAction({ isActive: true, googleSub: null, emailVerifiedAt: new Date() }, "sub-1"),
      "link_existing",
    );
    assert.equal(
      decideGoogleAccountAction({ isActive: true, googleSub: "sub-1", emailVerifiedAt: new Date() }, "sub-1"),
      "link_existing",
    );
  });

  it("canonicalizes secondary alias hosts onto the configured Google callback host", () => {
    const prevRedirect = process.env.GOOGLE_REDIRECT_URI;
    try {
      process.env.GOOGLE_REDIRECT_URI = "https://careerpilot-rho-ten.vercel.app/api/auth/google/callback";
      const aliasReq = new Request("https://careerpilot-git-main-akhil1845s-projects.vercel.app/api/auth/google?mode=login&next=https://evil.example", {
        headers: { "x-forwarded-host": "careerpilot-git-main-akhil1845s-projects.vercel.app" },
      });
      assert.equal(
        canonicalOAuthStartUrl(aliasReq),
        "https://careerpilot-rho-ten.vercel.app/api/auth/google?mode=login&next=%2Fdashboard",
      );

      const primaryReq = new Request("https://careerpilot-rho-ten.vercel.app/api/auth/google?mode=login", {
        headers: { "x-forwarded-host": "careerpilot-rho-ten.vercel.app" },
      });
      assert.equal(canonicalOAuthStartUrl(primaryReq), null);
    } finally {
      if (prevRedirect === undefined) delete process.env.GOOGLE_REDIRECT_URI;
      else process.env.GOOGLE_REDIRECT_URI = prevRedirect;
    }
  });

  it("seals and verifies pending Google signup cookies and rejects tampering", () => {
    const sealed = createPendingGoogleSignupCookie({
      email: "New.User@Example.COM ",
      fullName: "New User",
      sub: "google-sub-123",
      mode: "register",
      next: "https://evil.example/phish",
    });
    const verified = verifyPendingGoogleSignupCookie(sealed);
    assert.ok(verified);
    assert.equal(verified.email, "new.user@example.com");
    assert.equal(verified.fullName, "New User");
    assert.equal(verified.sub, "google-sub-123");
    assert.equal(verified.mode, "register");
    assert.equal(verified.next, "/dashboard");

    assert.equal(verifyPendingGoogleSignupCookie(undefined), null);
    assert.equal(verifyPendingGoogleSignupCookie(`${sealed}x`), null);
    assert.equal(verifyPendingGoogleSignupCookie("not-a-valid-cookie"), null);
  });
});
