"use client";

/** Friendly fallback if a page fails to load (e.g. the database is briefly unreachable). */
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-lg rounded-xl border border-rose-200 bg-white px-6 py-10 text-center">
      <p className="text-base font-medium text-stone-900">Something went wrong loading this page</p>
      <p className="mt-1 text-sm text-stone-500">
        Your campaign data is safe and no emails were sent twice. This is usually temporary (for example the database was briefly unreachable).
      </p>
      <button onClick={reset} className="mt-5 rounded-lg bg-leaf-600 px-4 py-2 text-sm font-medium text-white hover:bg-leaf-700">
        Try again
      </button>
    </div>
  );
}
