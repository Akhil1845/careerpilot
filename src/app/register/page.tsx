"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ArrowRight, ChevronDown, Shield } from "lucide-react";
import { Button, Field, GoogleAuthButton, Input, PasswordInput, useToast } from "@/components/ui";
import { api } from "@/lib/client";

type BootstrapInfo = {
  googleEnabled: boolean;
  emailConfigured: boolean;
  adminCodeRequired: boolean;
  needsFirstAdmin: boolean;
};

function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { push } = useToast();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [adminCode, setAdminCode] = useState("");
  const [makeFirstAdmin, setMakeFirstAdmin] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const [bootstrap, setBootstrap] = useState<BootstrapInfo>({
    googleEnabled: true,
    emailConfigured: false,
    adminCodeRequired: false,
    needsFirstAdmin: false,
  });
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  const oauthError = searchParams.get("oauth_error");
  const oauthMessage = oauthError ? `Google sign-up failed (${oauthError.replace(/_/g, " ")}).` : null;
  const displayedErrors = errors.length > 0 ? errors : oauthMessage ? [oauthMessage] : [];

  useEffect(() => {
    api
      .get<BootstrapInfo>("/api/auth/bootstrap")
      .then((res) => setBootstrap(res))
      .catch(() => undefined);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setErrors([]);
    try {
      const res = await api.post<{ verificationEmailSent?: boolean; existingAccount?: boolean; redirectTo?: string }>("/api/auth/register", {
        fullName,
        email,
        password,
        ...(adminCode ? { adminCode } : {}),
        ...(makeFirstAdmin ? { makeFirstAdmin: true } : {}),
      });
      if (res.existingAccount) {
        push("Welcome back! Signed in to your existing account.", "success");
        router.push(res.redirectTo || "/dashboard");
        router.refresh();
        return;
      }
      push(
        res.verificationEmailSent
          ? "Account created! Check your email for a verification link."
          : "Account created. Let's build your profile.",
        "success",
      );
      router.push("/profile");
      router.refresh();
    } catch (err) {
      const e2 = err as Error & { details?: string[] };
      setErrors(e2.details?.length ? e2.details : [e2.message || "Registration failed."]);
      push(e2.message || "Registration failed.", "error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="w-full max-w-md">
      <Link href="/" className="mb-8 flex items-center gap-2.5">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand text-sm font-bold text-white">CP</span>
        <span className="text-[15px] font-semibold tracking-tight text-ink">CareerPilot</span>
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Create your CareerPilot account</h1>
      <p className="mt-1.5 text-sm leading-relaxed text-muted">Then upload a resume — the analysis agent will take it from there.</p>

      <div className="mt-7 space-y-4 rounded-2xl border border-line bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <GoogleAuthButton href="/api/auth/google?mode=register" label="Sign up with Google" disabled={!bootstrap.googleEnabled} />

        <div className="flex items-center gap-3 text-[12px] text-muted">
          <span className="h-px flex-1 bg-line" />
          <span>or create with email</span>
          <span className="h-px flex-1 bg-line" />
        </div>

        <form onSubmit={submit} className="space-y-4">
          <Field label="Full name" required>
            <Input value={fullName} onChange={(e) => setFullName(e.target.value)} required minLength={2} maxLength={120} autoComplete="name" placeholder="Enter your full name" />
          </Field>
          <Field label="Email address" required>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="Enter your email" />
          </Field>
          <Field label="Password" required hint="At least 10 characters. Stored as a scrypt hash, never in plain text.">
            <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} required minLength={10} maxLength={200} autoComplete="new-password" placeholder="Create a strong password" />
          </Field>

          {bootstrap.needsFirstAdmin ? (
            <label className="flex items-start gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-[12.5px] text-ink">
              <input type="checkbox" checked={makeFirstAdmin} onChange={(e) => setMakeFirstAdmin(e.target.checked)} className="mt-0.5 h-4 w-4 accent-indigo-600" />
              <span>
                <span className="flex items-center gap-1.5 font-medium">
                  <Shield size={14} className="text-brand" />
                  Set up as first platform administrator
                </span>
                <span className="mt-0.5 block text-[11.5px] text-muted">No administrator account exists yet. Check this to access the Admin &amp; Agent dashboard.</span>
              </span>
            </label>
          ) : (
            <>
              <button type="button" onClick={() => setShowAdmin((v) => !v)} className="flex w-full items-center justify-between rounded-xl border border-dashed border-line px-3 py-2.5 text-[12.5px] font-medium text-muted hover:bg-surface-2">
                Administrator bootstrap code (optional)
                <ChevronDown size={15} className={showAdmin ? "rotate-180 transition-transform" : "transition-transform"} />
              </button>
              {showAdmin ? (
                <Field label="Administrator code" hint="Only works when ADMIN_SIGNUP_CODE is set on the server. Leave empty for a student account.">
                  <Input value={adminCode} onChange={(e) => setAdminCode(e.target.value)} autoComplete="off" placeholder="Code from server configuration" />
                </Field>
              ) : null}
            </>
          )}

          {displayedErrors.length > 0 ? (
            <ul role="alert" className="space-y-1 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-800">
              {displayedErrors.map((e2) => (
                <li key={e2}>{e2}</li>
              ))}
            </ul>
          ) : null}

          <Button type="submit" loading={loading} className="w-full" icon={<ArrowRight size={16} />}>
            Create account
          </Button>
        </form>
      </div>

      <p className="mt-6 text-[13px] text-muted">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-brand hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <div className="flex min-h-screen items-center justify-center px-5 py-12">
      <Suspense fallback={<div className="w-full max-w-md text-sm text-muted">Loading registration form...</div>}>
        <RegisterForm />
      </Suspense>
    </div>
  );
}
