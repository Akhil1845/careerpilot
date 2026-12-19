"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ArrowLeft, KeyRound } from "lucide-react";
import { Button, Field, PasswordInput, useToast } from "@/components/ui";
import { api } from "@/lib/client";

function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { push } = useToast();
  const token = searchParams.get("token")?.trim() ?? "";

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!token) {
      setError("Missing password reset token. Please open the link from your email.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await api.post("/api/auth/reset-password", { token, newPassword });
      push("Password reset successfully. Sign in with your new password.", "success");
      router.push("/login?reset=1");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not reset password.";
      setError(msg);
      push(msg, "error");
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
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Set a new password</h1>
      <p className="mt-1.5 text-sm leading-relaxed text-muted">Choose a strong password of at least 10 characters. All existing sessions will be signed out.</p>

      <form onSubmit={submit} className="mt-7 space-y-4 rounded-2xl border border-line bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <Field label="New password" required hint="At least 10 characters.">
          <PasswordInput value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required minLength={10} maxLength={200} autoComplete="new-password" placeholder="Enter new password" />
        </Field>
        <Field label="Confirm new password" required>
          <PasswordInput value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required minLength={10} maxLength={200} autoComplete="new-password" placeholder="Re-enter new password" />
        </Field>

        {!token ? (
          <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[13px] text-amber-900">
            No reset token was found in the URL. Request a fresh link on the Forgot Password page.
          </p>
        ) : null}

        {error ? (
          <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-800">
            {error}
          </p>
        ) : null}

        <Button type="submit" loading={loading} disabled={!token || newPassword.length < 10} className="w-full" icon={<KeyRound size={16} />}>
          Reset password
        </Button>
      </form>

      <p className="mt-6 text-[13px] text-muted">
        <Link href="/login" className="inline-flex items-center gap-1.5 font-medium text-brand hover:underline">
          <ArrowLeft size={14} /> Back to sign in
        </Link>
      </p>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="flex min-h-screen items-center justify-center px-5 py-12">
      <Suspense fallback={<div className="w-full max-w-md text-sm text-muted">Loading reset form...</div>}>
        <ResetPasswordForm />
      </Suspense>
    </div>
  );
}
