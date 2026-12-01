import Link from "next/link";

export default function InvitationNotFound() {
  return (
    <div className="glass rounded-2xl px-6 py-12 text-center">
      <p className="text-base font-medium text-stone-900">Invitation not found</p>
      <p className="mt-1 text-sm text-stone-500">It may belong to an older campaign, or the ID is mistyped.</p>
      <Link href="/tracker" className="mt-5 inline-flex btn-primary rounded-full px-4 py-2 text-sm font-medium text-white">
        Back to tracker
      </Link>
    </div>
  );
}
