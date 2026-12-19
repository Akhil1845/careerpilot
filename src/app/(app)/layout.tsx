import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { ensureProfile, getSessionUser } from "@/lib/auth";
import { unreadCount } from "@/lib/agents/notification";
import { aiStatus } from "@/lib/ai/provider";
import { Shell } from "@/components/shell";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  await ensureProfile(user.id);
  const [unread, ai] = await Promise.all([unreadCount(user.id), aiStatus()]);
  return (
    <Shell user={user} unread={unread} aiMode={ai.mode}>
      {children}
    </Shell>
  );
}
