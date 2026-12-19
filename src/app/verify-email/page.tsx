"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { api } from "@/lib/client";

function VerifyEmailInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token")?.trim() ?? "";
  const queryStatus = searchParams.get("status");

  const [state, setState] = useState<"loading" | "ok" | "invalid">(
    queryStatus === "ok" ? "ok" : queryStatus === "invalid" || queryStatus === "error" ? "invalid" : token ? "loading" : "invalid",
  );

  useEffect(() => {
    if (!token || queryStatus) return;
    api
      .post("/api/auth/verify-email", { token })
      .then(() => setState("ok"))
      .catch(() => setState("invalid"));
  }, [token, queryStatus]);

  return (
    <div className="w-full max-w-md rounded-2xl border border-line bg-white p-6 text-center shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <Link href="/" className="mb-6 inline-flex items-center gap-2.5">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand text-sm font-bold text-white">CP</span>
        <span className="text-[15px] font-semibold tracking-tight text-ink">CareerPilot</span>
      </Link>

      {state === "loading" ? (
        <div className="flex flex-col items-center gap-3 py-4">
          <Loader2 size={24} className="animate-spin text-brand" />
          <p className="text-sm text-muted">Verifying your email address...</p>
        </div>
      ) : state === "ok" ? (
        <div className="flex flex-col items-center gap-3 py-2">
          <CheckCircle2 size={28} className="text-emerald-600" />
          <h1 className="text-lg font-semibold text-ink">Email verified</h1>
          <p className="text-sm leading-relaxed text-muted">Your email address is now confirmed.</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <Link href="/dashboard" className="rounded-xl bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-dark">
              Open dashboard
            </Link>
            <Link href="/login" className="rounded-xl border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:bg-surface-2">
              Sign in
            </Link>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 py-2">
          <AlertTriangle size={28} className="text-amber-600" />
          <h1 className="text-lg font-semibold text-ink">Invalid or expired link</h1>
          <p className="text-sm leading-relaxed text-muted">This email verification link is invalid or has already expired. You can request a new one from Settings.</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <Link href="/settings" className="rounded-xl bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-dark">
              Go to Settings
            </Link>
            <Link href="/login" className="rounded-xl border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:bg-surface-2">
              Sign in
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="flex min-h-screen items-center justify-center px-5 py-12">
      <Suspense fallback={<div className="text-sm text-muted">Verifying email...</div>}>
        <VerifyEmailInner />
      </Suspense>
    </div>
  );
}
