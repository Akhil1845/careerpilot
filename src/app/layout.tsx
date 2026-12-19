import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { ToastProvider } from "@/components/ui";

export const metadata: Metadata = {
  title: "CareerPilot — Autonomous AI Career & Internship Intelligence",
  description:
    "CareerPilot discovers real internships and jobs from public sources, verifies listings, matches them to your profile and prepares your applications.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-surface-2 text-body antialiased">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
