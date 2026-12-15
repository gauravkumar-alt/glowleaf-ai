import type { Metadata } from "next";
import { after } from "next/server";
import { Fraunces, Geist_Mono, Inter } from "next/font/google";
import "./globals.css";
import { AppShell } from "@/components/AppShell";
import { loadConfig } from "@/lib/config";
import { kickDueWork } from "@/lib/server/container";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin"], axes: ["opsz", "SOFT"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Glowleaf AI — Creator Negotiation",
  description: "Automated creator outreach, negotiation, tracking and reporting for Glowleaf.",
};

export const dynamic = "force-dynamic";

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const config = loadConfig();
  // Opening any page also runs due reminders and delivers waiting emails (after the page is sent).
  after(kickDueWork);
  return (
    <html lang="en" className="reveal-pending">
      <body className={`${inter.variable} ${fraunces.variable} ${geistMono.variable} font-sans antialiased`}>
        <AppShell config={config}>{children}</AppShell>
      </body>
    </html>
  );
}
