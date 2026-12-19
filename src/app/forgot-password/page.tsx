"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, Mail } from "lucide-react";
import { Button, Field, Input, useToast } from "@/components/ui";
import { api } from "@/lib/client";

export default function ForgotPasswordPage() {
  const { push } = useToast();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setSentMessage(null);
    try {
      const res = await api.post<{ ok: boolean; emailConfigured: boolean; message: string }>("/api/auth/forgot-password", { email });
      setSentMessage(res.message);
      push(res.emailConfigured ? "Reset instructions sent if the account exists." : "Email delivery is not configured on the server.", res.emailConfigured ? "success" : "info");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not request password reset.";
      setError(msg);
      push(msg, "error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-5 py-12">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-8 flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand text-sm font-bold text-white">CP</span>
          <span className="text-[15px] font-semibold tracking-tight text-ink">CareerPilot</span>
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Forgot your password?</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">Enter your account email address and we will send you a time-limited link to reset your password.</p>

        <form onSubmit={submit} className="mt-7 space-y-4 rounded-2xl border border-line bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <Field label="Email address" required>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="Enter your email" />
          </Field>

          {sentMessage ? (
            <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[13px] text-emerald-900">
              {sentMessage}
            </p>
          ) : null}

          {error ? (
            <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-800">
              {error}
            </p>
          ) : null}

          <Button type="submit" loading={loading} className="w-full" icon={<Mail size={16} />}>
            Send reset link
          </Button>
        </form>

        <p className="mt-6 text-[13px] text-muted">
          <Link href="/login" className="inline-flex items-center gap-1.5 font-medium text-brand hover:underline">
            <ArrowLeft size={14} /> Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
