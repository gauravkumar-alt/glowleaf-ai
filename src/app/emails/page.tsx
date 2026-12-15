import { getService } from "@/lib/server/container";
import { EmailFeed } from "./EmailFeed";

export const dynamic = "force-dynamic";
export const metadata = { title: "Email activity — Glowleaf AI" };

export default async function EmailActivityPage() {
  const { emails, totals } = await getService().emailActivity();
  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium uppercase tracking-wider text-leaf-700">Email activity</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-stone-900">Every email, as it happens</h1>
      </header>
      <EmailFeed initial={emails} initialTotals={totals} />
    </div>
  );
}
