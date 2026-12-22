import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { eq, or } from "drizzle-orm";
import { db } from "@/db";
import { emailVerificationTokens, passwordResetTokens, sessions, users } from "@/db/schema";
import { createSession, hashPassword, logAudit, sessionCookieOptions } from "@/lib/auth";
import { clientIp } from "@/lib/http";
import {
  OAUTH_COOKIE,
  PENDING_GOOGLE_SIGNUP_COOKIE,
  createPendingGoogleSignupCookie,
  decideGoogleAccountAction,
  googleConfigured,
  googleRedirectUri,
  resolveAppOrigin,
  verifyOAuthState,
} from "@/lib/oauth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const origin = resolveAppOrigin(req);
  const url = new URL(req.url);
  const errParam = url.searchParams.get("error");
  const code = url.searchParams.get("code");
  const stateParam = url.searchParams.get("state");

  const jar = await cookies();
  const stateCookie = jar.get(OAUTH_COOKIE)?.value;
  const verified = verifyOAuthState(stateCookie, stateParam);

  const failRedirect = (reason: string) => {
    const dest = verified?.mode === "register" ? "register" : "login";
    const res = NextResponse.redirect(`${origin}/${dest}?oauth_error=${encodeURIComponent(reason)}`, {
      headers: { "Cache-Control": "no-store, private" },
    });
    res.cookies.delete(OAUTH_COOKIE);
    return res;
  };

  if (!googleConfigured()) return failRedirect("google_not_configured");
  if (errParam) return failRedirect(errParam);
  if (!code || !verified) return failRedirect("invalid_state");

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID!.trim(),
        client_secret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
        redirect_uri: googleRedirectUri(req),
        grant_type: "authorization_code",
        code_verifier: verified.codeVerifier,
      }).toString(),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });

    if (!tokenRes.ok) {
      return failRedirect("token_exchange_failed");
    }
    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) return failRedirect("token_exchange_failed");

    const userRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${tokenJson.access_token}` },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!userRes.ok) return failRedirect("userinfo_failed");

    const profile = (await userRes.json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
    };
    const email = profile.email?.trim().toLowerCase();
    const sub = profile.sub?.trim();
    if (!email || !sub || profile.email_verified !== true) {
      return failRedirect("unverified_google_email");
    }

    const fullName = (profile.name?.trim() || email.split("@")[0] || "Student").slice(0, 120);
    const now = new Date();

    const redirectPendingSignup = (pendingPayload: {
      email: string;
      fullName: string;
      sub: string;
      userId?: number;
    }) => {
      const callbackUrl = new URL(googleRedirectUri(req));
      const sealed = createPendingGoogleSignupCookie({
        ...pendingPayload,
        next: verified.next,
        mode: verified.mode,
      });
      const res = NextResponse.redirect(`${origin}/complete-signup`, {
        headers: { "Cache-Control": "no-store, private" },
      });
      res.cookies.delete(OAUTH_COOKIE);
      res.cookies.set(PENDING_GOOGLE_SIGNUP_COOKIE, sealed, {
        httpOnly: true,
        sameSite: "lax",
        secure: callbackUrl.protocol === "https:",
        path: "/",
        maxAge: 900,
      });
      return res;
    };

    const ip = clientIp(req);
    const existingRows = await db
      .select()
      .from(users)
      .where(or(eq(users.googleSub, sub), eq(users.email, email)))
      .limit(1);

    if (existingRows[0]) {
      const existing = existingRows[0];
      const accountAction = decideGoogleAccountAction(existing, sub);
      if (accountAction === "disabled") return failRedirect("account_disabled");
      if (accountAction === "mismatch") return failRedirect("account_mismatch");

      if (accountAction === "claim_and_reset_password") {
        const replacementHash = await hashPassword(randomBytes(32).toString("hex"));
        await db.transaction(async (tx) => {
          await tx
            .update(users)
            .set({
              googleSub: sub,
              passwordHash: replacementHash,
              hasPassword: false,
              emailVerifiedAt: now,
              lastLoginAt: now,
              updatedAt: now,
            })
            .where(eq(users.id, existing.id));
          await tx.delete(sessions).where(eq(sessions.userId, existing.id));
          await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, existing.id));
          await tx.delete(emailVerificationTokens).where(eq(emailVerificationTokens.userId, existing.id));
        });
        await logAudit({ userId: existing.id, action: "auth.google_password_required", target: email, ip });
        return redirectPendingSignup({
          email: existing.email,
          fullName: existing.fullName || fullName,
          sub,
          userId: existing.id,
        });
      }

      await db
        .update(users)
        .set({
          googleSub: existing.googleSub ?? sub,
          emailVerifiedAt: existing.emailVerifiedAt ?? now,
          lastLoginAt: now,
          updatedAt: now,
        })
        .where(eq(users.id, existing.id));

      if (!existing.hasPassword) {
        await logAudit({ userId: existing.id, action: "auth.google_password_required", target: existing.email, ip });
        return redirectPendingSignup({
          email: existing.email,
          fullName: existing.fullName || fullName,
          sub,
          userId: existing.id,
        });
      }

      const { token, expiresAt } = await createSession(existing.id, {
        userAgent: req.headers.get("user-agent"),
        ip,
        rememberMe: true,
      });
      await logAudit({ userId: existing.id, action: "auth.google_login", target: existing.email, ip });

      const destination = verified.mode === "register" ? "/dashboard" : verified.next;
      const res = NextResponse.redirect(`${origin}${destination}`, {
        headers: { "Cache-Control": "no-store, private" },
      });
      res.cookies.delete(OAUTH_COOKIE);
      res.cookies.delete(PENDING_GOOGLE_SIGNUP_COOKIE);
      res.cookies.set("cp_session", token, sessionCookieOptions(expiresAt));
      return res;
    }

    await logAudit({ action: "auth.google_pending_signup", target: email, ip });
    return redirectPendingSignup({ email, fullName, sub });
  } catch (e) {
    console.error("[careerpilot:google_oauth]", e instanceof Error ? e.message : e);
    return failRedirect("oauth_failed");
  }
}
