"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ArrowRight, LockKeyhole, Radar, ShieldCheck, Sparkles } from "lucide-react";
import { Button, Field, GoogleAuthButton, Input, PasswordInput, useToast } from "@/components/ui";
import { api } from "@/lib/client";

const OAUTH_ERROR_TEXT: Record<string, string> = {
  google_not_configured: "Google Sign-In is not configured on the server yet.",
  access_denied: "Google sign-in was cancelled.",
  invalid_state: "Your Google sign-in session expired. Please try again.",
  token_exchange_failed: "Google sign-in could not exchange the authorization code. Verify GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and the authorized redirect URI in Google Cloud Console.",
  unverified_google_email: "Your Google account does not have a verified email address.",
  account_disabled: "This account has been deactivated.",
  oauth_failed: "Google sign-in failed. Please try again.",
};

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { push } = useToast();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const oauthError = searchParams.get("oauth_error");
  const verified = searchParams.get("verified");
  const resetDone = searchParams.get("reset");
  const oauthMessage = oauthError ? (OAUTH_ERROR_TEXT[oauthError] ?? `Google sign-in error: ${oauthError}`) : null;
  const displayedError = error ?? oauthMessage;

  useEffect(() => {
    api
      .get<{ googleEnabled: boolean }>("/api/auth/bootstrap")
      .then((res) => setGoogleEnabled(res.googleEnabled))
      .catch(() => undefined);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await api.post("/api/auth/login", { email, password, rememberMe });
      push("Signed in successfully.", "success");
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Sign-in failed.";
      setError(message);
      push(message, "error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="w-full max-w-sm">
      <Link href="/" className="mb-8 flex items-center gap-2.5">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand text-sm font-bold text-white">CP</span>
        <span className="text-[15px] font-semibold tracking-tight text-ink">CareerPilot</span>
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Welcome back</h1>
      <p className="mt-1.5 text-sm leading-relaxed text-muted">Sign in to see the opportunities your agents discovered while you were away.</p>

      {verified === "1" ? (
        <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[13px] text-emerald-800">
          Your email has been verified. Sign in to continue.
        </p>
      ) : null}
      {resetDone === "1" ? (
        <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[13px] text-emerald-800">
          Your password was updated. Sign in with your new password.
        </p>
      ) : null}

      <div className="mt-6">
        <GoogleAuthButton href="/api/auth/google?mode=login" label="Continue with Google" disabled={!googleEnabled} />
      </div>

      <div className="my-5 flex items-center gap-3 text-[12px] text-muted">
        <span className="h-px flex-1 bg-line" />
        <span>or sign in with email</span>
        <span className="h-px flex-1 bg-line" />
      </div>

      <form onSubmit={submit} className="space-y-4">
        <Field label="Email address" required>
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required placeholder="Enter your email" />
        </Field>
        <Field label="Password" required>
          <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required placeholder="Enter your password" />
        </Field>

        <div className="flex items-center justify-between gap-2 text-[13px]">
          <label className="flex items-center gap-2 text-slate-600">
            <input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} className="h-4 w-4 accent-indigo-600" />
            Keep me signed in (30d)
          </label>
          <Link href="/forgot-password" className="font-medium text-brand hover:underline">
            Forgot password?
          </Link>
        </div>

        {displayedError ? (
          <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-800">
            {displayedError}
          </p>
        ) : null}

        <Button type="submit" loading={loading} className="w-full" icon={<ArrowRight size={16} />}>
          Sign in
        </Button>
      </form>
      <p className="mt-6 text-[13px] text-muted">
        New to CareerPilot?{" "}
        <Link href="/register" className="font-medium text-brand hover:underline">
          Create an account
        </Link>
      </p>
    </div>
  );
}

export default function LoginPage() {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex items-center justify-center px-5 py-12">
        <Suspense fallback={<div className="w-full max-w-sm text-sm text-muted">Loading sign-in form...</div>}>
          <LoginForm />
        </Suspense>
      </div>

      <aside className="hidden flex-col justify-center gap-6 bg-gradient-to-br from-indigo-600 to-indigo-800 px-12 py-16 text-white lg:flex">
        <h2 className="max-w-md text-[28px] font-semibold leading-tight tracking-tight">Real listings. Transparent scoring. Honest automation.</h2>
        <ul className="max-w-md space-y-5 text-[14px] leading-relaxed text-indigo-100">
          <li className="flex gap-3">
            <Radar size={18} className="mt-0.5 shrink-0 text-indigo-200" />
            Listings are fetched from documented public APIs on a schedule — nothing is hardcoded or invented.
          </li>
          <li className="flex gap-3">
            <Sparkles size={18} className="mt-0.5 shrink-0 text-indigo-200" />
            Match scores are deterministic: you can see the weights, the component contributions and the missing skills.
          </li>
          <li className="flex gap-3">
            <ShieldCheck size={18} className="mt-0.5 shrink-0 text-indigo-200" />
            Applications open on the employer&apos;s site. There is no button that pretends to submit an application.
          </li>
          <li className="flex gap-3">
            <LockKeyhole size={18} className="mt-0.5 shrink-0 text-indigo-200" />
            Passwords are hashed with scrypt; sessions use HttpOnly cookies with server-side ownership checks on every record.
          </li>
        </ul>
      </aside>
    </div>
  );
}
