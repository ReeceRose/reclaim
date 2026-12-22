import { Skeleton } from "@/components/ui/skeleton";

export function QueueSkeleton() {
  return (
    <div className="px-4 py-6 w-full pb-14 sm:px-7 sm:py-7">
      <div
        className="border border-line rounded-(--radius) p-5 mb-5"
        style={{ background: "var(--surface)" }}
      >
        <Skeleton className="h-4 w-24 mb-3" />
        <Skeleton className="h-5 w-64 mb-1" />
        <Skeleton className="h-3 w-40 mb-3" />
        <Skeleton className="h-3 w-full rounded-lg mb-3" />
        <div className="flex justify-between">
          <Skeleton className="h-3 w-8" />
          <Skeleton className="h-3 w-32" />
        </div>
      </div>
      <Skeleton className="h-3 w-20 mb-3" />
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="flex items-center gap-3.5 px-4 py-3.5 border border-line rounded-xl bg-surface mb-2.5"
        >
          <Skeleton className="w-7 h-7 rounded-lg shrink-0" />
          <div className="flex-1 min-w-0">
            <Skeleton className="h-4 w-48 mb-1.5" />
            <Skeleton className="h-3 w-24" />
          </div>
          <Skeleton className="h-5 w-14 rounded-3xl" />
          <Skeleton className="h-7 w-16 rounded-xl" />
        </div>
      ))}
    </div>
  );
}

export function JobRowSkeleton() {
  return (
    <div className="flex items-center gap-3.5 px-4 py-3.5 border border-line rounded-xl bg-surface mb-2.5">
      <Skeleton className="w-7 h-7 rounded-lg shrink-0" />
      <div className="flex-1 min-w-0">
        <Skeleton className="h-4 w-48 mb-1.5" />
        <Skeleton className="h-3 w-24" />
      </div>
      <Skeleton className="h-5 w-14 rounded-3xl" />
    </div>
  );
}
