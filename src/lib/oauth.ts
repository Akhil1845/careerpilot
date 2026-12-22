import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { safeInternalPath } from "@/lib/url";

export type OAuthMode = "login" | "register";

export type OAuthStatePayload = {
  state: string;
  codeVerifier: string;
  next: string;
  mode: OAuthMode;
  exp: number;
};

export const OAUTH_COOKIE = "cp_oauth_state";
export const PENDING_GOOGLE_SIGNUP_COOKIE = "cp_google_pending";

export type PendingGoogleSignupPayload = {
  email: string;
  fullName: string;
  sub: string;
  next: string;
  mode: OAuthMode;
  userId?: number;
  exp: number;
};

function oauthSigningKey(): Buffer {
  const material = process.env.GOOGLE_CLIENT_SECRET || process.env.DATABASE_URL || process.cwd();
  return createHash("sha256").update(`careerpilot-oauth:${material}`).digest();
}

export function googleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

/** Allow only same-origin relative paths for post-login redirects. */
export function sanitizeNextPath(next: string | null | undefined, fallback = "/dashboard"): string {
  return safeInternalPath(next, fallback);
}

export function resolveAppOrigin(req: Request): string {
  const configured = process.env.APP_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  try {
    return new URL(req.url).origin;
  } catch {
    return "http://localhost:3000";
  }
}

export function googleRedirectUri(req: Request): string {
  const explicit = process.env.GOOGLE_REDIRECT_URI?.trim();
  if (explicit) return explicit;
  return `${resolveAppOrigin(req)}/api/auth/google/callback`;
}

/**
 * When OAuth begins from a non-primary host (such as a branch preview alias
 * or 127.0.0.1) whose host differs from the configured Google callback host,
 * bounce to the callback host first so the OAuth state cookie is issued on the
 * exact host that receives the callback.
 */
export function canonicalOAuthStartUrl(req: Request): string | null {
  const url = new URL(req.url);
  let callbackUrl: URL;
  try {
    callbackUrl = new URL(googleRedirectUri(req));
  } catch {
    return null;
  }
  const rawHost = req.headers.get("x-forwarded-host") || req.headers.get("host") || url.host;
  const requestHost = rawHost.split(",")[0]!.trim().toLowerCase().replace(/:(80|443)$/, "");
  const targetHost = callbackUrl.host.toLowerCase();
  if (!requestHost || requestHost === targetHost) {
    return null;
  }
  const dest = new URL("/api/auth/google", callbackUrl.origin);
  const mode = url.searchParams.get("mode");
  if (mode === "register" || mode === "login") dest.searchParams.set("mode", mode);
  const next = url.searchParams.get("next");
  if (next) dest.searchParams.set("next", sanitizeNextPath(next, "/dashboard"));
  return dest.toString();
}

function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function sign(data: string): string {
  return base64Url(createHmac("sha256", oauthSigningKey()).update(data).digest());
}

/** Create PKCE + CSRF state and return a tamper-evident sealed cookie value. */
export function createOAuthState(opts: { next?: string | null; mode?: OAuthMode } = {}) {
  const state = randomBytes(24).toString("hex");
  const codeVerifier = base64Url(randomBytes(32));
  const codeChallenge = base64Url(createHash("sha256").update(codeVerifier).digest());
  const payload: OAuthStatePayload = {
    state,
    codeVerifier,
    next: sanitizeNextPath(opts.next, "/dashboard"),
    mode: opts.mode === "register" ? "register" : "login",
    exp: Date.now() + 10 * 60_000,
  };
  const encoded = base64Url(Buffer.from(JSON.stringify(payload), "utf8"));
  const sealedCookie = `${encoded}.${sign(encoded)}`;
  return { state, codeVerifier, codeChallenge, sealedCookie };
}

/** Verify the sealed OAuth state cookie and constant-time match the returned state parameter. */
export function verifyOAuthState(cookieValue: string | undefined, returnedState: string | null): OAuthStatePayload | null {
  if (!cookieValue || !returnedState) return null;
  const dot = cookieValue.indexOf(".");
  if (dot <= 0) return null;
  const encoded = cookieValue.slice(0, dot);
  const sig = cookieValue.slice(dot + 1);
  const expectedSig = sign(encoded);
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  let payload: OAuthStatePayload;
  try {
    const raw = Buffer.from(encoded.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    payload = JSON.parse(raw) as OAuthStatePayload;
  } catch {
    return null;
  }
  if (!payload || typeof payload.state !== "string" || typeof payload.codeVerifier !== "string") return null;
  if (typeof payload.exp !== "number" || payload.exp < Date.now()) return null;

  const s1 = Buffer.from(payload.state, "utf8");
  const s2 = Buffer.from(returnedState, "utf8");
  if (s1.length !== s2.length || !timingSafeEqual(s1, s2)) return null;

  return {
    ...payload,
    next: sanitizeNextPath(payload.next, "/dashboard"),
    mode: payload.mode === "register" ? "register" : "login",
  };
}

export type GoogleAccountAction = "disabled" | "mismatch" | "claim_and_reset_password" | "link_existing";

/**
 * Determines how to reconcile a verified Google sign-in against an existing user row.
 * Prevents pre-account takeover when someone registered an unverified password before the mailbox owner signed in via Google.
 */
export function decideGoogleAccountAction(
  existing: { isActive: boolean; googleSub: string | null; emailVerifiedAt: Date | null },
  incomingSub: string,
): GoogleAccountAction {
  if (!existing.isActive) return "disabled";
  if (existing.googleSub && existing.googleSub !== incomingSub) return "mismatch";
  if (!existing.emailVerifiedAt && !existing.googleSub) return "claim_and_reset_password";
  return "link_existing";
}

export function buildGoogleAuthUrl(params: { clientId: string; redirectUri: string; state: string; codeChallenge: string }): string {
  const qs = new URLSearchParams({
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state: params.state,
    code_challenge: params.codeChallenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${qs.toString()}`;
}

/** Seal a Google-verified identity in an HMAC-signed cookie value for /complete-signup. */
export function createPendingGoogleSignupCookie(payload: Omit<PendingGoogleSignupPayload, "exp">): string {
  const full: PendingGoogleSignupPayload = {
    email: payload.email.trim().toLowerCase(),
    fullName: payload.fullName.trim().slice(0, 120) || "Student",
    sub: payload.sub.trim(),
    next: sanitizeNextPath(payload.next, "/dashboard"),
    mode: payload.mode === "register" ? "register" : "login",
    ...(typeof payload.userId === "number" ? { userId: payload.userId } : {}),
    exp: Date.now() + 15 * 60_000,
  };
  const encoded = base64Url(Buffer.from(JSON.stringify(full), "utf8"));
  return `${encoded}.${sign(encoded)}`;
}

/** Verify and decode the sealed pending Google signup cookie. */
export function verifyPendingGoogleSignupCookie(cookieValue: string | undefined): PendingGoogleSignupPayload | null {
  if (!cookieValue) return null;
  const dot = cookieValue.indexOf(".");
  if (dot <= 0) return null;
  const encoded = cookieValue.slice(0, dot);
  const sig = cookieValue.slice(dot + 1);
  const expectedSig = sign(encoded);
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  let payload: PendingGoogleSignupPayload;
  try {
    const raw = Buffer.from(encoded.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    payload = JSON.parse(raw) as PendingGoogleSignupPayload;
  } catch {
    return null;
  }
  if (!payload || typeof payload.email !== "string" || typeof payload.sub !== "string" || typeof payload.fullName !== "string") {
    return null;
  }
  if (!payload.email.trim() || !payload.sub.trim()) return null;
  if (typeof payload.exp !== "number" || payload.exp < Date.now()) return null;

  return {
    ...payload,
    email: payload.email.trim().toLowerCase(),
    fullName: payload.fullName.trim().slice(0, 120) || "Student",
    sub: payload.sub.trim(),
    next: sanitizeNextPath(payload.next, "/dashboard"),
    mode: payload.mode === "register" ? "register" : "login",
  };
}
