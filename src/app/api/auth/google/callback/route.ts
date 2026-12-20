import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { eq, or } from "drizzle-orm";
import { db } from "@/db";
import { preferences, sessions, studentProfiles, users, passwordResetTokens, emailVerificationTokens } from "@/db/schema";
import { createSession, hashPassword, logAudit, sessionCookieOptions } from "@/lib/auth";
import { clientIp } from "@/lib/http";
import {
  OAUTH_COOKIE,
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

    const existingRows = await db
      .select()
      .from(users)
      .where(or(eq(users.googleSub, sub), eq(users.email, email)))
      .limit(1);

    let userId: number;
    let isNew = false;

    if (existingRows[0]) {
      const existing = existingRows[0];
      const accountAction = decideGoogleAccountAction(existing, sub);
      if (accountAction === "disabled") return failRedirect("account_disabled");
      if (accountAction === "mismatch") return failRedirect("account_mismatch");
      userId = existing.id;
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
      } else {
        await db
          .update(users)
          .set({
            googleSub: existing.googleSub ?? sub,
            emailVerifiedAt: existing.emailVerifiedAt ?? now,
            lastLoginAt: now,
            updatedAt: now,
          })
          .where(eq(users.id, existing.id));
      }
    } else {
      isNew = true;
      const randomPasswordHash = await hashPassword(randomBytes(32).toString("hex"));
      userId = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(users)
          .values({
            email,
            fullName,
            passwordHash: randomPasswordHash,
            hasPassword: false,
            googleSub: sub,
            emailVerifiedAt: now,
            role: "student",
            lastLoginAt: now,
          })
          .returning({ id: users.id });
        if (!created) throw new Error("Failed to create Google user");
        await tx.insert(studentProfiles).values({ userId: created.id, completion: 0 }).onConflictDoNothing();
        await tx.insert(preferences).values({ userId: created.id }).onConflictDoNothing();
        return created.id;
      });
    }

    const ip = clientIp(req);
    const { token, expiresAt } = await createSession(userId, {
      userAgent: req.headers.get("user-agent"),
      ip,
      rememberMe: true,
    });
    await logAudit({ userId, action: isNew ? "auth.google_register" : "auth.google_login", target: email, ip });

    const destination = isNew ? "/profile" : verified.next;
    const res = NextResponse.redirect(`${origin}${destination}`, {
      headers: { "Cache-Control": "no-store, private" },
    });
    res.cookies.delete(OAUTH_COOKIE);
    res.cookies.set("cp_session", token, sessionCookieOptions(expiresAt));
    return res;
  } catch (e) {
    console.error("[careerpilot:google_oauth]", e instanceof Error ? e.message : e);
    return failRedirect("oauth_failed");
  }
}
