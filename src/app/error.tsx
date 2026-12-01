"use client";

/** Friendly fallback if a page fails to load (e.g. the database is briefly unreachable). */
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-lg glass rounded-2xl !border-rose-200 px-6 py-10 text-center">
      <p className="text-base font-medium text-stone-900">Something went wrong loading this page</p>
      <p className="mt-1 text-sm text-stone-500">
        Your campaign data is safe and no emails were sent twice. This is usually temporary (for example the database was briefly unreachable).
      </p>
      <button onClick={reset} className="mt-5 btn-primary rounded-full px-4 py-2 text-sm font-medium text-white">
        Try again
      </button>
    </div>
  );
}
