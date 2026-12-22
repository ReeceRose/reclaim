"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  BROWSE_ROUTES,
  BROWSE_TAB,
  LIBRARY_TYPE,
  PAGE_SIZE,
  TV_SORT,
  type TVSortValue,
  VIEW_MODE,
} from "@/app/(app)/browse/browse";
import { ShowCard } from "@/components/media/show-card";
import { ShowRow } from "@/components/media/show-row";
import { QueryErrorState } from "@/components/ui/query-error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useLoadMore } from "@/hooks/use-load-more";
import { useIsScanning } from "@/hooks/use-scan-state";
import { api, type SeriesSort, type TVProgress } from "@/lib/api";
import { formatInt } from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";
import {
  BrowseEmpty,
  BrowseLoading,
  CardGridSkeleton,
} from "./browse-skeletons";

const SERIES_SORT: Record<TVSortValue, SeriesSort> = {
  [TV_SORT.ALPHA]: "title_asc",
  [TV_SORT.SAVINGS]: "savings_desc",
  [TV_SORT.SIZE]: "size_desc",
  [TV_SORT.FILES]: "episodes_desc",
};

export function TVContent({
  search,
  sort,
  progress,
  view,
}: {
  search: string;
  sort: TVSortValue;
  progress: TVProgress | "";
  view: string;
}) {
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
    isError,
    error,
    refetch,
  } = useInfiniteQuery({
    queryKey: queryKeys.browseList(BROWSE_TAB.TV, search, sort, progress),
    queryFn: ({
      pageParam,
      signal,
    }: {
      pageParam: number;
      signal: AbortSignal;
    }) =>
      api.groupedFiles(
        {
          sort: SERIES_SORT[sort],
          library_type: LIBRARY_TYPE.TV,
          search: search || undefined,
          progress: progress || undefined,
          limit: PAGE_SIZE,
          offset: pageParam,
        },
        { signal },
      ),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.flatMap((p) => p.series).length;
      if (lastPage.total_count != null)
        return loaded < lastPage.total_count ? loaded : undefined;
      return lastPage.series.length === PAGE_SIZE ? loaded : undefined;
    },
    placeholderData: (prev) => prev,
  });

  const sentinelRef = useLoadMore({
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  });
  const isScanning = useIsScanning();

  const shows = useMemo(
    () => data?.pages.flatMap((p) => p.series) ?? [],
    [data],
  );
  const totalCount = data?.pages[0]?.total_count;

  const isList = view === VIEW_MODE.LIST;

  if (isError && !data) {
    return (
      <QueryErrorState
        error={error}
        onRetry={() => void refetch()}
        title="Failed to load shows"
      />
    );
  }

  return (
    <>
      <div className="text-xs text-muted-dim mb-4">
        {isLoading && shows.length === 0 ? (
          <Skeleton className="h-3 w-20" />
        ) : (
          `${formatInt(totalCount ?? shows.length)} shows`
        )}
      </div>

      {isLoading && shows.length === 0 ? (
        <BrowseLoading list={isList} />
      ) : shows.length === 0 ? (
        <BrowseEmpty
          filtered={Boolean(search || progress)}
          isScanning={isScanning}
          noun="TV shows"
        />
      ) : isList ? (
        <div className="bg-surface border border-line rounded-xl overflow-hidden">
          <div
            className="grid items-center gap-3 px-4 py-2 border-b border-line text-xs uppercase tracking-wider text-muted-dim font-bold"
            style={{ gridTemplateColumns: "1fr auto auto auto auto" }}
          >
            <span>Title</span>
            <span className="hidden sm:inline">Seasons</span>
            <span className="hidden md:inline">Files</span>
            <span>Size</span>
            <span className="w-24 text-right">Savings</span>
          </div>
          {shows.map((s) => (
            <ShowRow
              key={s.title}
              show={s}
              href={BROWSE_ROUTES.TV_SHOW(s.title, view)}
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {shows.map((s) => (
            <ShowCard
              key={s.title}
              show={s}
              href={BROWSE_ROUTES.TV_SHOW(s.title, view)}
            />
          ))}
        </div>
      )}

      <div ref={sentinelRef} className="h-px" />
      {isFetchingNextPage && !isList && (
        <div className="mt-3">
          <CardGridSkeleton count={4} />
        </div>
      )}
    </>
  );
}
