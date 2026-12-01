/** Shown while a page's data loads. */
export default function Loading() {
  return (
    <div className="flex items-center gap-3 py-16 text-sm text-stone-500" role="status" aria-live="polite">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-leaf-200 border-t-leaf-600" />
      Loading…
    </div>
  );
}
