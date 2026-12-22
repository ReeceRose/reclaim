import Link from "next/link";

export function InsightsEmpty() {
  return (
    <div className="px-4 pt-5 pb-14 w-full flex flex-col items-center justify-center min-h-[50vh] gap-4 text-center sm:px-7 sm:pt-7">
      <div
        className="w-14 h-14 rounded-2xl border border-line grid place-items-center text-muted-dim"
        style={{ background: "var(--surface-2)" }}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          className="w-6 h-6"
        >
          <path d="M3 3v18h18" />
          <path d="M7 15l4-4 3 3 5-6" />
        </svg>
      </div>
      <div>
        <div className="text-base font-semibold text-text">
          Nothing reclaimed yet
        </div>
        <div className="text-sm text-muted-dim mt-1 max-w-sm">
          Reclaim measures two things here: bytes freed by a completed
          re-encode, and bytes freed by deleting a file and re-acquiring a
          leaner copy of it. As soon as either happens, this page fills in with
          real numbers instead of estimates.
        </div>
      </div>
      <Link
        href="/candidates"
        className="text-sm text-brand hover:underline mt-1"
      >
        Review candidates →
      </Link>
    </div>
  );
}
