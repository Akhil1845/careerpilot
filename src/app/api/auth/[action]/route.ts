import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  emailVerificationTokens,
  passwordResetTokens,
  preferences,
  sessions,
  studentProfiles,
  users,
} from "@/db/schema";
import {
  createSession,
  destroySession,
  ensureProfile,
  getSessionUser,
  hashPassword,
  issueEmailVerificationToken,
  issuePasswordResetToken,
  logAudit,
  verifyPassword,
} from "@/lib/auth";
import { emailConfigured, sendPasswordResetEmail, sendVerificationEmail } from "@/lib/email";
import { checkRateLimit, clientIp, fail, ok, parseJson, serverError, tooMany } from "@/lib/http";
import {
  PENDING_GOOGLE_SIGNUP_COOKIE,
  decideGoogleAccountAction,
  googleConfigured,
  resolveAppOrigin,
  verifyPendingGoogleSignupCookie,
} from "@/lib/oauth";
import { sha256 } from "@/lib/password";
import { aiStatus } from "@/lib/ai/provider";
import { unreadCount } from "@/lib/agents/notification";
import { computeCompletion } from "@/lib/profile";

export const dynamic = "force-dynamic";

const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(300),
  password: z.string().min(10, "Password must be at least 10 characters.").max(200),
  adminCode: z.string().trim().max(120).optional(),
  makeFirstAdmin: z.boolean().optional(),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(300),
  password: z.string().min(1).max(200),
  rememberMe: z.boolean().optional(),
});

const forgotSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(300),
});

const resetSchema = z.object({
  token: z.string().trim().min(16).max(200),
  newPassword: z.string().min(10, "New password must be at least 10 characters.").max(200),
});

async function consumeVerificationToken(rawToken: string): Promise<boolean> {
  const tokenHash = sha256(rawToken);
  const now = new Date();
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(emailVerificationTokens)
      .where(and(eq(emailVerificationTokens.tokenHash, tokenHash), isNull(emailVerificationTokens.usedAt), gt(emailVerificationTokens.expiresAt, now)))
      .limit(1);
    const row = rows[0];
    if (!row) return false;
    await tx.update(emailVerificationTokens).set({ usedAt: now }).where(eq(emailVerificationTokens.id, row.id));
    await tx.update(users).set({ emailVerifiedAt: now, updatedAt: now }).where(eq(users.id, row.userId));
    return true;
  });
}

export async function POST(req: Request, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  const ip = clientIp(req);

  if (action === "register") {
    const limited = await checkRateLimit(`register:${ip}`, 6, 10 * 60_000);
    if (!limited.allowed) return tooMany(limited.retryAfter);
    const parsed = await parseJson(req, registerSchema);
    if (parsed.error) return parsed.error;
    const { fullName, email, password, adminCode, makeFirstAdmin } = parsed.data;

    try {
      const bootstrapCode = process.env.ADMIN_SIGNUP_CODE?.trim() || "";
      if (bootstrapCode && adminCode && adminCode !== bootstrapCode) {
        return fail("The administrator code is not valid.", 400);
      }

      const existingRows = await db.select().from(users).where(eq(users.email, email)).limit(1);
      const existingUser = existingRows[0];
      if (existingUser) {
        if (existingUser.isActive && existingUser.hasPassword && (await verifyPassword(password, existingUser.passwordHash))) {
          await createSession(existingUser.id, { userAgent: req.headers.get("user-agent"), ip, rememberMe: false });
          await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, existingUser.id));
          await logAudit({ userId: existingUser.id, action: "auth.register_existing_login", target: email, ip });
          return ok({
            user: {
              id: existingUser.id,
              email: existingUser.email,
              fullName: existingUser.fullName,
              role: existingUser.role,
            },
            existingAccount: true,
            redirectTo: "/dashboard",
          });
        }
        return fail("An account with this email already exists. Please sign in with your password or continue with Google.", 409);
      }

      const passwordHash = await hashPassword(password);
      const result = await db.transaction(async (tx) => {
        const existing = await tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
        if (existing[0]) return { conflict: true as const };

        let role: "student" | "admin" = "student";
        if (bootstrapCode) {
          if (adminCode === bootstrapCode) role = "admin";
        } else if (makeFirstAdmin) {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(91827364)`);
          const admins = await tx
            .select({ c: sql<number>`count(*)::int` })
            .from(users)
            .where(eq(users.role, "admin"));
          if ((admins[0]?.c ?? 0) > 0) return { adminTaken: true as const };
          role = "admin";
        } else if (adminCode) {
          return { invalidCode: true as const };
        }

        const [created] = await tx
          .insert(users)
          .values({ email, fullName, passwordHash, hasPassword: true, role })
          .returning({ id: users.id });
        if (!created) throw new Error("User insert returned no row");

        await tx.insert(studentProfiles).values({ userId: created.id, completion: 0 }).onConflictDoNothing();
        await tx.insert(preferences).values({ userId: created.id }).onConflictDoNothing();
        return { user: { id: created.id, email, fullName, role } };
      });

      if ("conflict" in result) return fail("An account with this email already exists. Please sign in with your password or continue with Google.", 409);
      if ("adminTaken" in result) return fail("An administrator already exists. Please sign up as a student or use ADMIN_SIGNUP_CODE.", 403);
      if ("invalidCode" in result) return fail("Administrator code signup is disabled when ADMIN_SIGNUP_CODE is empty.", 400);

      let verificationEmailSent = false;
      if (emailConfigured()) {
        const rawToken = await issueEmailVerificationToken(result.user.id);
        const verifyUrl = `${resolveAppOrigin(req)}/verify-email?token=${encodeURIComponent(rawToken)}`;
        const mailRes = await sendVerificationEmail(email, fullName, verifyUrl);
        verificationEmailSent = mailRes.ok;
      }

      await createSession(result.user.id, { userAgent: req.headers.get("user-agent"), ip, rememberMe: false });
      await logAudit({ userId: result.user.id, action: "auth.register", target: email, ip, meta: { role: result.user.role, verificationEmailSent } });
      return ok({ user: result.user, verificationEmailSent }, 201);
    } catch (e) {
      return serverError("auth.register", e);
    }
  }

  if (action === "login") {
    const limited = await checkRateLimit(`login:${ip}`, 12, 10 * 60_000);
    if (!limited.allowed) return tooMany(limited.retryAfter);
    const parsed = await parseJson(req, loginSchema);
    if (parsed.error) return parsed.error;
    const { email, password, rememberMe } = parsed.data;
    const emailLimit = await checkRateLimit(`login:email:${sha256(email).slice(0, 24)}`, 10, 15 * 60_000);
    if (!emailLimit.allowed) return tooMany(emailLimit.retryAfter);
    try {
      const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
      const user = rows[0];
      if (user && !user.hasPassword) {
        await logAudit({ userId: user.id, action: "auth.login_google_only", target: email, ip });
        return fail("This account uses Google Sign-In. Click Continue with Google, or use Forgot password to set a password.", 401);
      }
      const valid = user ? await verifyPassword(password, user.passwordHash) : false;
      if (!user || !valid || !user.isActive) {
        await logAudit({ userId: user?.id ?? null, action: "auth.login_failed", target: email, ip });
        return fail("Invalid email or password.", 401);
      }
      await createSession(user.id, { userAgent: req.headers.get("user-agent"), ip, rememberMe: Boolean(rememberMe) });
      await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
      await logAudit({ userId: user.id, action: "auth.login", target: email, ip, meta: { rememberMe: Boolean(rememberMe) } });
      return ok({ user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role } });
    } catch (e) {
      return serverError("auth.login", e);
    }
  }

  if (action === "change-password") {
    const user = await getSessionUser();
    if (!user) return fail("Authentication required.", 401);
    const limited = await checkRateLimit(`pwchange:${user.id}`, 5, 15 * 60_000);
    if (!limited.allowed) return tooMany(limited.retryAfter);
    const parsed = await parseJson(
      req,
      z.object({
        currentPassword: z.string().max(200).optional().default(""),
        newPassword: z.string().min(10, "New password must be at least 10 characters.").max(200),
        signOutEverywhere: z.boolean().optional(),
      }),
    );
    if (parsed.error) return parsed.error;
    try {
      const rows = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
      const row = rows[0];
      if (!row) return fail("Account not found.", 404);
      if (row.hasPassword) {
        const okCurrent = parsed.data.currentPassword ? await verifyPassword(parsed.data.currentPassword, row.passwordHash) : false;
        if (!okCurrent) return fail("Your current password is incorrect.", 400);
      }
      const passwordHash = await hashPassword(parsed.data.newPassword);
      await db.update(users).set({ passwordHash, hasPassword: true, updatedAt: new Date() }).where(eq(users.id, user.id));
      if (parsed.data.signOutEverywhere) {
        await db.delete(sessions).where(eq(sessions.userId, user.id));
        await destroySession();
        await logAudit({ userId: user.id, action: "auth.password_changed_all_sessions", ip });
        return ok({ ok: true, signedOut: true });
      }
      await logAudit({ userId: user.id, action: "auth.password_changed", ip });
      return ok({ ok: true, signedOut: false });
    } catch (e) {
      return serverError("auth.change_password", e);
    }
  }

  if (action === "forgot-password") {
    const limited = await checkRateLimit(`forgot:${ip}`, 6, 15 * 60_000);
    if (!limited.allowed) return tooMany(limited.retryAfter);
    const parsed = await parseJson(req, forgotSchema);
    if (parsed.error) return parsed.error;
    const { email } = parsed.data;
    const emailLimit = await checkRateLimit(`forgot:email:${sha256(email).slice(0, 24)}`, 5, 15 * 60_000);
    if (!emailLimit.allowed) return tooMany(emailLimit.retryAfter);
    try {
      const configured = emailConfigured();
      const rows = await db.select().from(users).where(and(eq(users.email, email), eq(users.isActive, true))).limit(1);
      const row = rows[0];
      if (row && configured) {
        const rawToken = await issuePasswordResetToken(row.id);
        const resetUrl = `${resolveAppOrigin(req)}/reset-password?token=${encodeURIComponent(rawToken)}`;
        await sendPasswordResetEmail(row.email, row.fullName, resetUrl);
        await logAudit({ userId: row.id, action: "auth.password_reset_requested", target: email, ip });
      }
      return ok({
        ok: true,
        emailConfigured: configured,
        message: configured
          ? "If an account exists for that email address, a password reset link has been sent."
          : "Email delivery is not configured on this server yet, so reset emails cannot be sent.",
      });
    } catch (e) {
      return serverError("auth.forgot_password", e);
    }
  }

  if (action === "reset-password") {
    const limited = await checkRateLimit(`reset:${ip}`, 8, 15 * 60_000);
    if (!limited.allowed) return tooMany(limited.retryAfter);
    const parsed = await parseJson(req, resetSchema);
    if (parsed.error) return parsed.error;
    try {
      const tokenHash = sha256(parsed.data.token);
      const newHash = await hashPassword(parsed.data.newPassword);
      const now = new Date();
      const updatedUserId = await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(passwordResetTokens)
          .where(and(eq(passwordResetTokens.tokenHash, tokenHash), isNull(passwordResetTokens.usedAt), gt(passwordResetTokens.expiresAt, now)))
          .limit(1);
        const row = rows[0];
        if (!row) return null;
        await tx.update(passwordResetTokens).set({ usedAt: now }).where(eq(passwordResetTokens.id, row.id));
        await tx.update(users).set({ passwordHash: newHash, hasPassword: true, updatedAt: now }).where(eq(users.id, row.userId));
        await tx.delete(sessions).where(eq(sessions.userId, row.userId));
        return row.userId;
      });
      if (!updatedUserId) return fail("This password reset link is invalid or has expired.", 400);
      await logAudit({ userId: updatedUserId, action: "auth.password_reset_completed", ip });
      return ok({ ok: true });
    } catch (e) {
      return serverError("auth.reset_password", e);
    }
  }

  if (action === "send-verification") {
    const user = await getSessionUser();
    if (!user) return fail("Authentication required.", 401);
    const limited = await checkRateLimit(`verify_send:${user.id}`, 5, 15 * 60_000);
    if (!limited.allowed) return tooMany(limited.retryAfter);
    try {
      if (user.emailVerified) return ok({ ok: true, alreadyVerified: true });
      if (!emailConfigured()) return fail("Email delivery is not configured on this server.", 400);
      const rawToken = await issueEmailVerificationToken(user.id);
      const verifyUrl = `${resolveAppOrigin(req)}/verify-email?token=${encodeURIComponent(rawToken)}`;
      const res = await sendVerificationEmail(user.email, user.fullName, verifyUrl);
      if (!res.ok) return fail("Could not send the verification email. Check your mail configuration.", 502);
      await logAudit({ userId: user.id, action: "auth.verification_sent", target: user.email, ip });
      return ok({ ok: true, sent: true });
    } catch (e) {
      return serverError("auth.send_verification", e);
    }
  }

  if (action === "verify-email") {
    const parsed = await parseJson(req, z.object({ token: z.string().trim().min(16).max(200) }));
    if (parsed.error) return parsed.error;
    try {
      const okVerified = await consumeVerificationToken(parsed.data.token);
      if (!okVerified) return fail("This verification link is invalid or has expired.", 400);
      return ok({ ok: true });
    } catch (e) {
      return serverError("auth.verify_email", e);
    }
  }

  if (action === "revoke-session") {
    const user = await getSessionUser();
    if (!user) return fail("Authentication required.", 401);
    const parsed = await parseJson(req, z.object({ sessionId: z.number().int().positive() }));
    if (parsed.error) return parsed.error;
    try {
      const deleted = await db
        .delete(sessions)
        .where(and(eq(sessions.id, parsed.data.sessionId), eq(sessions.userId, user.id)))
        .returning({ id: sessions.id });
      if (deleted.length === 0) return fail("Session not found.", 404);
      const signedOut = parsed.data.sessionId === user.sessionId;
      if (signedOut) await destroySession();
      await logAudit({ userId: user.id, action: "auth.session_revoked", target: `session:${parsed.data.sessionId}`, ip });
      return ok({ ok: true, signedOut });
    } catch (e) {
      return serverError("auth.revoke_session", e);
    }
  }

  if (action === "logout") {
    try {
      await destroySession();
      return ok({ ok: true });
    } catch (e) {
      return serverError("auth.logout", e);
    }
  }

  if (action === "delete-account") {
    const user = await getSessionUser();
    if (!user) return fail("Authentication required.", 401);
    const limited = await checkRateLimit(`delete:${user.id}`, 5, 15 * 60_000);
    if (!limited.allowed) return tooMany(limited.retryAfter);
    const parsed = await parseJson(
      req,
      z.object({
        confirmEmail: z.string().trim().toLowerCase().email().max(300),
        password: z.string().max(200).optional(),
      }),
    );
    if (parsed.error) return parsed.error;
    if (parsed.data.confirmEmail !== user.email.toLowerCase()) {
      return fail("Confirmation email does not match your account email.", 400);
    }
    try {
      const row = (await db.select().from(users).where(eq(users.id, user.id)).limit(1))[0];
      if (!row) return fail("Account not found.", 404);
      if (row.hasPassword) {
        const okPw = parsed.data.password ? await verifyPassword(parsed.data.password, row.passwordHash) : false;
        if (!okPw) return fail("Your password is incorrect.", 400);
      }
      await db.delete(users).where(eq(users.id, user.id));
      await destroySession();
      await logAudit({ userId: null, action: "auth.account_deleted", target: user.email, ip });
      return ok({ ok: true, deleted: true });
    } catch (e) {
      return serverError("auth.delete_account", e);
    }
  }

  if (action === "complete-signup") {
    const limited = await checkRateLimit(`complete_signup:${ip}`, 10, 10 * 60_000);
    if (!limited.allowed) return tooMany(limited.retryAfter);

    const jar = await cookies();
    const pending = verifyPendingGoogleSignupCookie(jar.get(PENDING_GOOGLE_SIGNUP_COOKIE)?.value);
    if (!pending) {
      return fail("Your Google sign-up session has expired. Please continue with Google again.", 401);
    }

    const parsed = await parseJson(
      req,
      z.object({
        password: z.string().min(10, "Password must be at least 10 characters.").max(200),
        confirmPassword: z.string().min(1, "Please confirm your password.").max(200),
      }),
    );
    if (parsed.error) return parsed.error;
    if (parsed.data.password !== parsed.data.confirmPassword) {
      return fail("Passwords do not match.", 400);
    }

    try {
      const passwordHash = await hashPassword(parsed.data.password);
      const now = new Date();
      const result = await db.transaction(async (tx) => {
        const existingRows = await tx
          .select()
          .from(users)
          .where(or(eq(users.googleSub, pending.sub), eq(users.email, pending.email)))
          .limit(1);

        const existing = existingRows[0];
        if (existing) {
          const accountAction = decideGoogleAccountAction(existing, pending.sub);
          if (accountAction === "disabled") return { error: "This account has been deactivated." as const, status: 403 as const };
          if (accountAction === "mismatch") return { error: "This email is linked to a different Google account." as const, status: 409 as const };

          await tx
            .update(users)
            .set({
              googleSub: existing.googleSub ?? pending.sub,
              passwordHash,
              hasPassword: true,
              emailVerifiedAt: existing.emailVerifiedAt ?? now,
              lastLoginAt: now,
              updatedAt: now,
            })
            .where(eq(users.id, existing.id));

          return {
            user: {
              id: existing.id,
              email: existing.email,
              fullName: existing.fullName,
              role: existing.role,
            },
            isNew: false,
          };
        }

        const [created] = await tx
          .insert(users)
          .values({
            email: pending.email,
            fullName: pending.fullName,
            passwordHash,
            hasPassword: true,
            googleSub: pending.sub,
            emailVerifiedAt: now,
            role: "student",
            lastLoginAt: now,
          })
          .returning({ id: users.id });
        if (!created) throw new Error("Failed to create Google user");

        await tx.insert(studentProfiles).values({ userId: created.id, completion: 0 }).onConflictDoNothing();
        await tx.insert(preferences).values({ userId: created.id }).onConflictDoNothing();

        return {
          user: {
            id: created.id,
            email: pending.email,
            fullName: pending.fullName,
            role: "student" as const,
          },
          isNew: true,
        };
      });

      if ("error" in result && result.error) return fail(result.error, result.status);

      await createSession(result.user.id, {
        userAgent: req.headers.get("user-agent"),
        ip,
        rememberMe: true,
      });
      await logAudit({
        userId: result.user.id,
        action: result.isNew ? "auth.google_register" : "auth.google_complete_signup",
        target: result.user.email,
        ip,
      });

      const redirectTo = result.isNew ? "/profile" : pending.next;
      const res = ok({ user: result.user, redirectTo }, result.isNew ? 201 : 200);
      res.cookies.delete(PENDING_GOOGLE_SIGNUP_COOKIE);
      return res;
    } catch (e) {
      return serverError("auth.complete_signup", e);
    }
  }

  return fail("Unknown auth action.", 404);
}

export async function GET(req: Request, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;

  if (action === "pending-signup") {
    const jar = await cookies();
    const pending = verifyPendingGoogleSignupCookie(jar.get(PENDING_GOOGLE_SIGNUP_COOKIE)?.value);
    if (!pending) return ok({ pending: null });
    return ok({ pending: { email: pending.email, fullName: pending.fullName } });
  }

  if (action === "bootstrap") {
    try {
      const bootstrapCode = process.env.ADMIN_SIGNUP_CODE?.trim() || "";
      const admins = await db
        .select({ c: sql<number>`count(*)::int` })
        .from(users)
        .where(eq(users.role, "admin"));
      return ok({
        googleEnabled: googleConfigured(),
        emailConfigured: emailConfigured(),
        adminCodeRequired: Boolean(bootstrapCode),
        needsFirstAdmin: (admins[0]?.c ?? 0) === 0 && !bootstrapCode,
      });
    } catch (e) {
      return serverError("auth.bootstrap", e);
    }
  }

  if (action === "verify-email") {
    const token = new URL(req.url).searchParams.get("token")?.trim() ?? "";
    const origin = resolveAppOrigin(req);
    if (!token) return NextResponse.redirect(`${origin}/verify-email?status=invalid`);
    try {
      const verified = await consumeVerificationToken(token);
      return NextResponse.redirect(`${origin}/verify-email?status=${verified ? "ok" : "invalid"}`);
    } catch {
      return NextResponse.redirect(`${origin}/verify-email?status=error`);
    }
  }

  if (action === "sessions") {
    const user = await getSessionUser();
    if (!user) return fail("Authentication required.", 401);
    try {
      const rows = await db
        .select({
          id: sessions.id,
          userAgent: sessions.userAgent,
          ip: sessions.ip,
          rememberMe: sessions.rememberMe,
          lastUsedAt: sessions.lastUsedAt,
          expiresAt: sessions.expiresAt,
          createdAt: sessions.createdAt,
        })
        .from(sessions)
        .where(and(eq(sessions.userId, user.id), gt(sessions.expiresAt, new Date())))
        .orderBy(desc(sessions.lastUsedAt));
      return ok({
        sessions: rows.map((s) => ({ ...s, current: s.id === user.sessionId })),
      });
    } catch (e) {
      return serverError("auth.sessions", e);
    }
  }

  if (action === "me") {
    const user = await getSessionUser();
    if (!user) return ok({ user: null });
    try {
      await ensureProfile(user.id);
      const profileRows = await db.select().from(studentProfiles).where(eq(studentProfiles.userId, user.id)).limit(1);
      const profile = profileRows[0];
      return ok({
        user,
        profileCompletion: profile ? computeCompletion(profile) : 0,
        unreadNotifications: await unreadCount(user.id),
        ai: await aiStatus(),
      });
    } catch (e) {
      return serverError("auth.me", e);
    }
  }

  return fail("Unknown auth action.", 404);
}
