"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  BROWSE_ROUTES,
  BROWSE_TAB,
  PAGE_SIZE,
  type SeasonSortValue,
  VIEW_MODE,
} from "@/app/(app)/browse/browse";
import { SeasonRankCard } from "@/components/media/season-rank-card";
import { SeasonRankRow } from "@/components/media/season-rank-row";
import { QueryErrorState } from "@/components/ui/query-error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useLoadMore } from "@/hooks/use-load-more";
import { useIsScanning } from "@/hooks/use-scan-state";
import { api, type TVProgress } from "@/lib/api";
import { formatInt } from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";
import {
  BrowseEmpty,
  BrowseLoading,
  CardGridSkeleton,
} from "./browse-skeletons";

export function SeasonsContent({
  search,
  sort,
  progress,
  view,
}: {
  search: string;
  sort: SeasonSortValue;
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
    queryKey: queryKeys.browseList(BROWSE_TAB.SEASONS, search, sort, progress),
    queryFn: ({
      pageParam,
      signal,
    }: {
      pageParam: number;
      signal: AbortSignal;
    }) =>
      api.seasonsRanked(
        {
          sort,
          search: search || undefined,
          progress: progress || undefined,
          limit: PAGE_SIZE,
          offset: pageParam,
        },
        { signal },
      ),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.flatMap((p) => p.seasons).length;
      return loaded < lastPage.total_count ? loaded : undefined;
    },
    placeholderData: (prev) => prev,
  });

  const sentinelRef = useLoadMore({
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  });
  const isScanning = useIsScanning();

  const seasons = useMemo(
    () => data?.pages.flatMap((p) => p.seasons) ?? [],
    [data],
  );
  const totalCount = data?.pages[0]?.total_count;
  const isList = view === VIEW_MODE.LIST;

  if (isError && !data) {
    return (
      <QueryErrorState
        error={error}
        onRetry={() => void refetch()}
        title="Failed to load seasons"
      />
    );
  }

  return (
    <>
      <div className="text-xs text-muted-dim mb-4">
        {isLoading && seasons.length === 0 ? (
          <Skeleton className="h-3 w-20" />
        ) : (
          `${formatInt(totalCount ?? seasons.length)} seasons`
        )}
      </div>

      {isLoading && seasons.length === 0 ? (
        <BrowseLoading list={isList} />
      ) : seasons.length === 0 ? (
        <BrowseEmpty
          filtered={Boolean(search || progress)}
          isScanning={isScanning}
          noun="TV seasons"
        />
      ) : isList ? (
        <div className="bg-surface border border-line rounded-xl overflow-hidden">
          <div
            className="grid items-center gap-3 px-4 py-2 border-b border-line text-xs uppercase tracking-wider text-muted-dim font-bold"
            style={{ gridTemplateColumns: "auto auto 1fr auto auto auto" }}
          >
            <span className="w-6 text-center">#</span>
            <span className="w-8" />
            <span>Season</span>
            <span className="hidden md:inline">Files</span>
            <span>Size</span>
            <span className="w-24 text-right">Savings</span>
          </div>
          {seasons.map((s, i) => (
            <SeasonRankRow
              key={`${s.series_title}::${s.season}`}
              season={s}
              rank={i + 1}
              href={BROWSE_ROUTES.TV_SHOW(s.series_title)}
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {seasons.map((s, i) => (
            <SeasonRankCard
              key={`${s.series_title}::${s.season}`}
              season={s}
              rank={i + 1}
              href={BROWSE_ROUTES.TV_SHOW(s.series_title)}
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
