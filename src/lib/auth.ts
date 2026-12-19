import "server-only";
import { cookies } from "next/headers";
import { randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, emailVerificationTokens, passwordResetTokens, sessions, studentProfiles, users } from "@/db/schema";
import { hashPassword, sha256, verifyPassword } from "@/lib/password";

export { hashPassword, verifyPassword };

const COOKIE = "cp_session";
const SESSION_DAYS = 7;
const SESSION_REMEMBER_DAYS = 30;

export type SessionUser = {
  id: number;
  email: string;
  fullName: string;
  role: "student" | "admin";
  emailVerified: boolean;
  hasPassword: boolean;
  sessionId: number;
};

type CreateSessionOpts = {
  userAgent?: string | null;
  ip?: string | null;
  rememberMe?: boolean;
};

export function sessionCookieOptions(expires: Date) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires,
  };
}

export async function createSession(userId: number, optsOrAgent?: string | null | CreateSessionOpts) {
  const opts: CreateSessionOpts = typeof optsOrAgent === "string" || optsOrAgent == null ? { userAgent: optsOrAgent } : optsOrAgent;
  const rememberMe = Boolean(opts.rememberMe);
  const days = rememberMe ? SESSION_REMEMBER_DAYS : SESSION_DAYS;
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  await db.insert(sessions).values({
    userId,
    tokenHash: sha256(token),
    userAgent: opts.userAgent?.slice(0, 280) ?? null,
    ip: opts.ip?.slice(0, 60) ?? null,
    rememberMe,
    expiresAt,
  });
  const jar = await cookies();
  jar.set(COOKIE, token, sessionCookieOptions(expiresAt));
  return { token, expiresAt };
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) {
    await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
  }
  jar.set(COOKIE, "", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 0 });
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (!token) return null;
  const rows = await db
    .select({
      sessionId: sessions.id,
      lastUsedAt: sessions.lastUsedAt,
      id: users.id,
      email: users.email,
      fullName: users.fullName,
      role: users.role,
      isActive: users.isActive,
      emailVerifiedAt: users.emailVerifiedAt,
      hasPassword: users.hasPassword,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  const row = rows[0];
  if (!row || !row.isActive) return null;
  if (Date.now() - row.lastUsedAt.getTime() > 5 * 60_000) {
    void db.update(sessions).set({ lastUsedAt: new Date() }).where(eq(sessions.id, row.sessionId)).catch(() => undefined);
  }
  return {
    id: row.id,
    email: row.email,
    fullName: row.fullName,
    role: row.role === "admin" ? "admin" : "student",
    emailVerified: Boolean(row.emailVerifiedAt),
    hasPassword: row.hasPassword,
    sessionId: row.sessionId,
  };
}

export async function issueEmailVerificationToken(userId: number): Promise<string> {
  const raw = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 24 * 60 * 60_000);
  await db.insert(emailVerificationTokens).values({ userId, tokenHash: sha256(raw), expiresAt });
  return raw;
}

export async function issuePasswordResetToken(userId: number): Promise<string> {
  const raw = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  await db.insert(passwordResetTokens).values({ userId, tokenHash: sha256(raw), expiresAt });
  return raw;
}

export async function ensureProfile(userId: number, fullName?: string | null) {
  const existing = await db.select().from(studentProfiles).where(eq(studentProfiles.userId, userId)).limit(1);
  if (existing[0]) return existing[0];
  const inserted = await db
    .insert(studentProfiles)
    .values({ userId, completion: 0, headline: fullName ? null : null })
    .onConflictDoNothing()
    .returning();
  if (inserted[0]) return inserted[0];
  const again = await db.select().from(studentProfiles).where(eq(studentProfiles.userId, userId)).limit(1);
  return again[0]!;
}

export async function logAudit(input: {
  userId?: number | null;
  action: string;
  target?: string;
  meta?: Record<string, unknown>;
  ip?: string;
}) {
  try {
    await db.insert(auditLogs).values({
      userId: input.userId ?? null,
      action: input.action.slice(0, 80),
      target: input.target?.slice(0, 160) ?? null,
      meta: input.meta ?? {},
      ip: input.ip?.slice(0, 60) ?? null,
    });
  } catch (e) {
    console.error("[careerpilot:audit] failed to write audit log", e instanceof Error ? e.message : e);
  }
}
