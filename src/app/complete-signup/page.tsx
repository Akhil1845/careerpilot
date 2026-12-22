"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, LockKeyhole } from "lucide-react";
import { Button, Field, PasswordInput, useToast } from "@/components/ui";
import { api } from "@/lib/client";

type PendingSignup = {
  email: string;
  fullName: string;
};

export default function CompleteSignupPage() {
  const router = useRouter();
  const { push } = useToast();
  const [pending, setPending] = useState<PendingSignup | null>(null);
  const [loadingPending, setLoadingPending] = useState(true);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ pending: PendingSignup | null }>("/api/auth/pending-signup")
      .then((res) => setPending(res.pending))
      .catch(() => setPending(null))
      .finally(() => setLoadingPending(false));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 10) {
      setError("Password must be at least 10 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.post<{ redirectTo?: string }>("/api/auth/complete-signup", {
        password,
        confirmPassword,
      });
      push("Password set! Your account is ready.", "success");
      router.push(res.redirectTo || "/profile");
      router.refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not complete sign-up.";
      setError(message);
      push(message, "error");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-5 py-12">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-8 flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand text-sm font-bold text-white">CP</span>
          <span className="text-[15px] font-semibold tracking-tight text-ink">CareerPilot</span>
        </Link>

        <h1 className="text-2xl font-semibold tracking-tight text-ink">Set your password</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">
          Create a password for your Google-verified account before accessing your dashboard.
        </p>

        <div className="mt-7 rounded-2xl border border-line bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          {loadingPending ? (
            <p className="text-sm text-muted">Checking your Google verification...</p>
          ) : !pending ? (
            <div className="space-y-4">
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[13px] text-amber-900">
                Your Google sign-up session has expired or was not found. Please continue with Google again.
              </p>
              <div className="flex gap-3">
                <Link
                  href="/register"
                  className="inline-flex flex-1 items-center justify-center rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white hover:bg-brand/90"
                >
                  Back to sign up
                </Link>
                <Link
                  href="/login"
                  className="inline-flex flex-1 items-center justify-center rounded-xl border border-line px-4 py-2.5 text-sm font-medium text-ink hover:bg-surface-2"
                >
                  Sign in
                </Link>
              </div>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-3 text-[13px] text-emerald-900">
                <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-600" />
                <div className="min-w-0">
                  <p className="font-medium">Verified with Google</p>
                  <p className="truncate text-[12.5px] text-emerald-800">
                    {pending.fullName} ({pending.email})
                  </p>
                </div>
              </div>

              <Field label="Password" required hint="At least 10 characters. Stored as a scrypt hash, never in plain text.">
                <PasswordInput
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={10}
                  maxLength={200}
                  autoComplete="new-password"
                  placeholder="Create a strong password"
                />
              </Field>

              <Field label="Confirm password" required>
                <PasswordInput
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={10}
                  maxLength={200}
                  autoComplete="new-password"
                  placeholder="Re-enter your password"
                />
              </Field>

              {error ? (
                <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-800">
                  {error}
                </p>
              ) : null}

              <Button type="submit" loading={submitting} className="w-full" icon={<ArrowRight size={16} />}>
                Save password &amp; continue
              </Button>

              <p className="flex items-center gap-1.5 text-[12px] text-muted">
                <LockKeyhole size={13} className="shrink-0" />
                You can sign in later with either Google or this email and password.
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
