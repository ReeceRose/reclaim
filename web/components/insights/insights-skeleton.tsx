import { Skeleton } from "@/components/ui/skeleton";

export function InsightsSkeleton() {
  return (
    <div className="px-4 pt-5 pb-14 w-full sm:px-7 sm:pt-7">
      <div
        className="rounded-2xl border border-line px-5 py-6 mb-6 sm:px-7 sm:py-7"
        style={{ background: "var(--surface)" }}
      >
        <Skeleton className="h-3 w-40 mb-6" />
        <Skeleton className="h-16 w-52 mb-3" />
        <Skeleton className="h-4 w-80 mb-7" />
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
      <div className="grid grid-cols-2 gap-5 max-sm:grid-cols-1">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="border border-line rounded-lg p-5"
            style={{ background: "var(--surface)" }}
          >
            <Skeleton className="h-3 w-32 mb-5" />
            {[0, 1, 2].map((j) => (
              <div key={j} className="flex items-center gap-3 mb-4">
                <Skeleton className="h-5 w-14 rounded-lg" />
                <Skeleton className="flex-1 h-2.5 rounded-md" />
                <Skeleton className="h-4 w-24" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
