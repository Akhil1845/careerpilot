import "server-only";
import nodemailer from "nodemailer";

export type EmailProvider = "smtp" | "resend" | "none";

function smtpConfig() {
  const user = process.env.MAIL_USERNAME?.trim();
  const pass = process.env.MAIL_PASSWORD?.trim();
  if (!user || !pass) return null;
  const host = process.env.MAIL_HOST?.trim() || "smtp.gmail.com";
  const portRaw = Number(process.env.MAIL_PORT ?? "465");
  const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 465;
  const from = process.env.MAIL_FROM?.trim() || user;
  return { host, port, secure: port === 465, user, pass, from };
}

function resendConfig() {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.NOTIFICATION_FROM_EMAIL?.trim();
  if (!key || !from) return null;
  return { key, from };
}

export function activeEmailProvider(): EmailProvider {
  if (smtpConfig()) return "smtp";
  if (resendConfig()) return "resend";
  return "none";
}

export function emailConfigured(): boolean {
  return activeEmailProvider() !== "none";
}

export async function sendEmail(input: {
  to: string;
  subject: string;
  text: string;
  html?: string;
}): Promise<{ ok: boolean; provider: EmailProvider; error?: string }> {
  const smtp = smtpConfig();
  if (smtp) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: { user: smtp.user, pass: smtp.pass },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
      });
      await transporter.sendMail({
        from: smtp.from,
        to: input.to,
        subject: input.subject,
        text: input.text,
        ...(input.html ? { html: input.html } : {}),
      });
      return { ok: true, provider: "smtp" };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "SMTP send failed";
      console.error("[careerpilot:email:smtp]", msg);
      // Fall through to Resend if configured
      const resend = resendConfig();
      if (!resend) return { ok: false, provider: "smtp", error: msg };
    }
  }

  const resend = resendConfig();
  if (resend) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${resend.key}` },
        body: JSON.stringify({
          from: resend.from,
          to: [input.to],
          subject: input.subject,
          text: input.text,
          ...(input.html ? { html: input.html } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return { ok: false, provider: "resend", error: `HTTP ${res.status}` };
      return { ok: true, provider: "resend" };
    } catch (e) {
      return { ok: false, provider: "resend", error: e instanceof Error ? e.message : "Resend failed" };
    }
  }

  return { ok: false, provider: "none", error: "Email delivery is not configured." };
}

export async function sendVerificationEmail(to: string, fullName: string, verifyUrl: string) {
  return sendEmail({
    to,
    subject: "Verify your CareerPilot email address",
    text: `Hi ${fullName},\n\nConfirm your email address for CareerPilot by opening this link (valid for 24 hours):\n\n${verifyUrl}\n\nIf you did not create this account, you can ignore this message.`,
  });
}

export async function sendPasswordResetEmail(to: string, fullName: string, resetUrl: string) {
  return sendEmail({
    to,
    subject: "Reset your CareerPilot password",
    text: `Hi ${fullName},\n\nUse the link below to set a new password for your CareerPilot account (valid for 30 minutes):\n\n${resetUrl}\n\nIf you did not request a password reset, you can safely ignore this email.`,
  });
}
