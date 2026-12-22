import { Skeleton } from "@/components/ui/skeleton";

const CARDS = Array.from({ length: 12 }, (_, i) => `card-${i}`);
const ROWS = Array.from({ length: 8 }, (_, i) => `row-${i}`);

function CardSkeleton() {
  return (
    <div className="bg-surface border border-line rounded-2xl overflow-hidden">
      <Skeleton className="h-48 w-full rounded-none" />
      <div className="px-3 pt-2 pb-3 flex flex-col gap-1">
        <Skeleton className="h-3 w-1/2" />
        <div className="flex items-center justify-between">
          <Skeleton className="h-3 w-1/3" />
          <Skeleton className="h-3 w-1/4" />
        </div>
      </div>
      <div className="h-1" style={{ background: "var(--surface-3)" }} />
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="bg-surface border border-line rounded-xl overflow-hidden">
      <div className="px-4 py-2 border-b border-line bg-surface-2">
        <div className="flex gap-3">
          <Skeleton className="h-3 flex-1" />
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-3 w-14" />
          <Skeleton className="h-3 w-16" />
        </div>
      </div>
      {ROWS.map((id) => (
        <div
          key={id}
          className="flex items-center gap-3 px-4 py-2.5 border-b border-line-soft last:border-b-0"
        >
          <Skeleton className="h-3 flex-1" />
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-3 w-12" />
          <Skeleton className="h-3 w-14" />
          <Skeleton className="h-3 w-16" />
        </div>
      ))}
    </div>
  );
}

export function BrowseLoading({ list }: { list: boolean }) {
  return list ? <ListSkeleton /> : <CardGridSkeleton count={CARDS.length} />;
}

export function CardGridSkeleton({ count }: { count: number }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
      {CARDS.slice(0, count).map((id) => (
        <CardSkeleton key={id} />
      ))}
    </div>
  );
}

export function BrowseEmpty({
  filtered,
  isScanning,
  noun,
}: {
  filtered: boolean;
  isScanning: boolean;
  noun: string;
}) {
  return (
    <div className="text-center py-24 text-muted-dim text-sm">
      {filtered
        ? `No ${noun} match your filters.`
        : isScanning
          ? `Scanning your library… ${noun} appear here as they are indexed.`
          : `No ${noun} found. Run a scan to index your library.`}
    </div>
  );
}
