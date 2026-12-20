import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { notifications } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { fail, ok, serverError } from "@/lib/http";
import { emailConfigured, unreadCount } from "@/lib/agents/notification";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const path = (await ctx.params).path ?? [];
  try {
    if (path.length === 0) {
      const rows = await db.select().from(notifications).where(eq(notifications.userId, user.id)).orderBy(desc(notifications.createdAt)).limit(60);
      return ok({ notifications: rows, unread: await unreadCount(user.id), emailDelivery: emailConfigured() ? "configured" : "not_configured" });
    }
    return fail("Unknown notification endpoint.", 404);
  } catch (e) {
    return serverError("notifications.GET", e);
  }
}

export async function POST(_req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const path = (await ctx.params).path ?? [];
  try {
    if (path[0] === "read-all") {
      await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, user.id), sql`${notifications.readAt} is null`));
      return ok({ ok: true, unread: 0 });
    }
    if (path.length === 2 && path[1] === "read") {
      const id = Number(path[0]);
      if (!Number.isInteger(id) || id <= 0) return fail("Invalid notification id.", 400);
      const updated = await db
        .update(notifications)
        .set({ readAt: new Date() })
        .where(and(eq(notifications.id, id), eq(notifications.userId, user.id)))
        .returning({ id: notifications.id });
      if (updated.length === 0) return fail("Notification not found.", 404);
      return ok({ ok: true, unread: await unreadCount(user.id) });
    }
    return fail("Unknown notification endpoint.", 404);
  } catch (e) {
    return serverError("notifications.POST", e);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return fail("Authentication required.", 401);
  const path = (await ctx.params).path ?? [];
  try {
    if (path.length === 0) {
      const scope = new URL(req.url).searchParams.get("scope");
      const condition =
        scope === "read"
          ? and(eq(notifications.userId, user.id), sql`${notifications.readAt} is not null`)
          : eq(notifications.userId, user.id);
      const deleted = await db.delete(notifications).where(condition).returning({ id: notifications.id });
      return ok({ ok: true, deletedCount: deleted.length, unread: await unreadCount(user.id) });
    }
    if (path.length === 1) {
      const id = Number(path[0]);
      if (!Number.isInteger(id) || id <= 0) return fail("Invalid notification id.", 400);
      const deleted = await db
        .delete(notifications)
        .where(and(eq(notifications.id, id), eq(notifications.userId, user.id)))
        .returning({ id: notifications.id });
      if (deleted.length === 0) return fail("Notification not found.", 404);
      return ok({ ok: true, deletedId: id, unread: await unreadCount(user.id) });
    }
    return fail("Unknown notification endpoint.", 404);
  } catch (e) {
    return serverError("notifications.DELETE", e);
  }
}
