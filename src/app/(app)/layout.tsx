import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { ensureProfile, getSessionUser } from "@/lib/auth";
import { unreadCount } from "@/lib/agents/notification";
import { Shell } from "@/components/shell";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const [, unread] = await Promise.all([ensureProfile(user.id), unreadCount(user.id)]);
  return (
    <Shell user={user} unread={unread}>
      {children}
    </Shell>
  );
}
