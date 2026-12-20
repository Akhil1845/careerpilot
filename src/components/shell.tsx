"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  Award,
  BarChart3,
  Bell,
  Bot,
  Briefcase,
  Building2,
  ClipboardCheck,
  ClipboardList,
  FileText,
  GraduationCap,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Route,
  Search,
  Settings,
  Shield,
  Sparkles,
  Target,
  Trophy,
  UserRound,
  X,
} from "lucide-react";
import { api, cx } from "@/lib/client";

type NavItem = { href: string; label: string; icon: ReactNode; badge?: number };

const SECTIONS: { title: string; items: (unread: number, isAdmin: boolean) => NavItem[] }[] = [
  {
    title: "Overview",
    items: () => [
      { href: "/dashboard", label: "Dashboard", icon: <LayoutDashboard size={17} /> },
      { href: "/assistant", label: "AI Career Assistant", icon: <Bot size={17} /> },
    ],
  },
  {
    title: "Opportunities",
    items: () => [
      { href: "/internships", label: "Internship Discovery", icon: <Search size={17} /> },
      { href: "/jobs", label: "Job Discovery", icon: <Briefcase size={17} /> },
      { href: "/recommended", label: "Recommended", icon: <Sparkles size={17} /> },
      { href: "/applications", label: "Application Tracker", icon: <ClipboardList size={17} /> },
    ],
  },
  {
    title: "Career intelligence",
    items: () => [
      { href: "/skills", label: "Skill Gap Analyzer", icon: <Target size={17} /> },
      { href: "/roadmap", label: "Learning Roadmap", icon: <Route size={17} /> },
      { href: "/assessments", label: "Aptitude & Tests", icon: <ClipboardCheck size={17} /> },
      { href: "/interview", label: "Interview Preparation", icon: <GraduationCap size={17} /> },
      { href: "/resume", label: "Resume Manager", icon: <FileText size={17} /> },
    ],
  },
  {
    title: "Profiles & analytics",
    items: () => [
      { href: "/analytics/github", label: "GitHub Analytics", icon: <BarChart3 size={17} /> },
      { href: "/analytics/leetcode", label: "LeetCode Analytics", icon: <Award size={17} /> },
      { href: "/contests", label: "Coding Contests", icon: <Trophy size={17} /> },
      { href: "/profile", label: "My Profile", icon: <UserRound size={17} /> },
    ],
  },
  {
    title: "Account",
    items: (unread, isAdmin) => [
      { href: "/notifications", label: "Notifications", icon: <Bell size={17} />, badge: unread },
      { href: "/settings", label: "Security & Settings", icon: <Settings size={17} /> },
      ...(isAdmin ? [{ href: "/admin", label: "Admin Dashboard", icon: <Shield size={17} /> }] : []),
    ],
  },
];

function SidebarLink({
  item,
  active,
  pending,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  pending: boolean;
  onNavigate: (href: string) => void;
}) {
  const [prefetch, setPrefetch] = useState(false);
  return (
    <Link
      href={item.href}
      prefetch={prefetch ? undefined : false}
      onMouseEnter={() => setPrefetch(true)}
      onFocus={() => setPrefetch(true)}
      onClick={() => onNavigate(item.href)}
      className={cx(
        "flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] transition-colors",
        active || pending ? "bg-indigo-50 font-medium text-brand" : "text-slate-600 hover:bg-surface-2 hover:text-ink",
      )}
    >
      <span className={active || pending ? "text-brand" : "text-slate-400"}>{item.icon}</span>
      <span className="flex-1 truncate">{item.label}</span>
      {pending ? <Loader2 size={14} className="shrink-0 animate-spin text-brand" aria-label="Loading page" /> : null}
      {!pending && item.badge ? <span className="rounded-full bg-brand px-1.5 py-0.5 text-[10px] font-semibold text-white">{item.badge}</span> : null}
    </Link>
  );
}

export function Shell({ user, unread, children }: { user: { id: number; fullName: string; email: string; role: string }; unread: number; children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const activePending = pendingHref && pendingHref !== pathname ? pendingHref : null;
  const isAdmin = user.role === "admin";
  const initials = user.fullName
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  async function logout() {
    setLoggingOut(true);
    try {
      await api.post("/api/auth/logout");
      router.replace("/login");
      router.refresh();
    } catch {
      setLoggingOut(false);
    }
  }

  return (
    <div className="min-h-screen bg-surface-2">
      <div className="mx-auto flex w-full max-w-[1500px]">
        {/* sidebar */}
        <aside
          className={cx(
            "fixed inset-y-0 left-0 z-50 w-[268px] shrink-0 overflow-y-auto border-r border-line bg-white px-4 py-5 transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen cp-scroll",
            open ? "translate-x-0 pointer-events-auto" : "max-lg:-translate-x-full max-lg:pointer-events-none",
          )}
        >
          <div className="mb-6 flex items-center justify-between px-1">
            <Link href="/dashboard" className="flex items-center gap-2.5" onClick={() => setOpen(false)}>
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand text-sm font-bold text-white">CP</span>
              <span>
                <span className="block text-[15px] font-semibold leading-tight tracking-tight text-ink">CareerPilot</span>
                <span className="block text-[11px] uppercase tracking-[0.14em] text-muted">Career intelligence</span>
              </span>
            </Link>
            <button className="rounded-lg p-1.5 text-muted hover:bg-surface-2 lg:hidden" onClick={() => setOpen(false)} aria-label="Close navigation">
              <X size={18} />
            </button>
          </div>

          <nav className="space-y-5 pb-6">
            {SECTIONS.map((section) => (
              <div key={section.title}>
                <p className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">{section.title}</p>
                <ul className="space-y-0.5">
                  {section.items(unread, isAdmin).map((item) => {
                    const active = pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`));
                    return (
                      <li key={item.href}>
                        <SidebarLink
                          item={item}
                          active={active}
                          pending={activePending === item.href}
                          onNavigate={(href) => {
                            if (href !== pathname) setPendingHref(href);
                            setOpen(false);
                          }}
                        />
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
        </aside>

        {open ? <div className="fixed inset-0 z-40 bg-slate-900/30 lg:hidden" onClick={() => setOpen(false)} aria-hidden /> : null}

        {/* main */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-white/90 px-4 py-3 backdrop-blur lg:px-8">
            <button className="rounded-lg p-2 text-muted hover:bg-surface-2 lg:hidden" onClick={() => setOpen(true)} aria-label="Open navigation">
              <Menu size={18} />
            </button>
            <div className="hidden items-center gap-2 rounded-xl border border-line bg-surface-2 px-3 py-1.5 text-[12px] text-muted sm:flex">
              <Building2 size={14} />
              Live listings from Arbeitnow, Remotive, RemoteOK and configured boards
            </div>
            <div className="ml-auto flex items-center gap-2">
              <Link href="/notifications" className="relative rounded-xl p-2 text-slate-500 transition-colors hover:bg-surface-2 hover:text-ink" aria-label="Notifications">
                <Bell size={18} />
                {unread > 0 ? <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-brand px-1 text-[10px] font-semibold text-white">{unread > 9 ? "9+" : unread}</span> : null}
              </Link>
              <div className="flex items-center gap-2 rounded-xl border border-line bg-white py-1 pl-1 pr-2">
                <span className="grid h-7 w-7 place-items-center rounded-lg bg-indigo-50 text-[11px] font-semibold text-brand">{initials || "CP"}</span>
                <span className="hidden text-[12.5px] leading-tight sm:block">
                  <span className="block max-w-[140px] truncate font-medium text-ink">{user.fullName}</span>
                  <span className="block text-[11px] text-muted">{user.role === "admin" ? "Administrator" : "Student"}</span>
                </span>
                <button onClick={logout} disabled={loggingOut} className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-surface-2 hover:text-red-600" title="Sign out" aria-label="Sign out">
                  <LogOut size={16} />
                </button>
              </div>
            </div>
          </header>
          <main className="min-w-0 flex-1 overflow-x-hidden px-4 py-6 lg:px-8 lg:py-8">{children}</main>
        </div>
      </div>
    </div>
  );
}
