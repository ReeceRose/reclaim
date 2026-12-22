"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  BROWSE_ROUTES,
  BROWSE_TAB,
  LIBRARY_TYPE,
  type MovieSortValue,
  PAGE_SIZE,
  VIEW_MODE,
} from "@/app/(app)/browse/browse";
import { MovieCard } from "@/components/media/movie-card";
import { MOVIE_ROW_CLASS, MovieRow } from "@/components/media/movie-row";
import { ColumnHeaders } from "@/components/table/column-cells";
import { ColumnOptions } from "@/components/table/column-options";
import { QueryErrorState } from "@/components/ui/query-error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useLoadMore } from "@/hooks/use-load-more";
import { useIsScanning } from "@/hooks/use-scan-state";
import { useTableColumns } from "@/hooks/use-table-columns";
import { api, type CandidateState, type MediaFile } from "@/lib/api";
import { formatInt } from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import {
  BrowseEmpty,
  BrowseLoading,
  CardGridSkeleton,
} from "./browse-skeletons";
import { MOVIE_COLUMNS, MOVIES_TABLE_ID } from "./movie-columns";

export function MoviesContent({
  search,
  sort,
  state,
  view,
}: {
  search: string;
  sort: MovieSortValue;
  state: CandidateState | "";
  view: string;
}) {
  const table = useTableColumns(MOVIES_TABLE_ID, MOVIE_COLUMNS);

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
    queryKey: queryKeys.browseList(BROWSE_TAB.MOVIES, search, sort, state),
    queryFn: ({
      pageParam,
      signal,
    }: {
      pageParam: Record<string, number | undefined>;
      signal: AbortSignal;
    }) =>
      api.files(
        {
          library_type: LIBRARY_TYPE.MOVIES,
          sort,
          search: search || undefined,
          candidate_state: state || undefined,
          limit: PAGE_SIZE,
          ...pageParam,
        },
        { signal },
      ),
    initialPageParam: {} as Record<string, number | undefined>,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.items.length === PAGE_SIZE
        ? { offset: allPages.flatMap((p) => p.items).length }
        : undefined,
    placeholderData: (prev) => prev,
  });

  const sentinelRef = useLoadMore({
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  });
  const isScanning = useIsScanning();

  const movies = useMemo(
    () => data?.pages.flatMap((p) => p.items) ?? [],
    [data],
  );
  const totalCount = data?.pages[0]?.total_count;
  const isList = view === VIEW_MODE.LIST;

  if (isError && !data) {
    return (
      <QueryErrorState
        error={error}
        onRetry={() => void refetch()}
        title="Failed to load movies"
      />
    );
  }

  return (
    <>
      <div className="flex items-center justify-between gap-3 mb-4 min-h-8">
        <div className="text-xs text-muted-dim">
          {isLoading && movies.length === 0 ? (
            <Skeleton className="h-3 w-20" />
          ) : (
            `${formatInt(totalCount ?? movies.length)} movies`
          )}
        </div>
        {isList && (
          <ColumnOptions table={table} variant="ghost" className="h-7" />
        )}
      </div>

      {isLoading && movies.length === 0 ? (
        <BrowseLoading list={isList} />
      ) : movies.length === 0 ? (
        <BrowseEmpty
          filtered={Boolean(search || state)}
          isScanning={isScanning}
          noun="movies"
        />
      ) : isList ? (
        <div
          role="table"
          aria-label="Movies"
          className="bg-surface border border-line rounded-xl overflow-hidden"
        >
          <div
            role="row"
            className={cn(
              MOVIE_ROW_CLASS,
              "py-2 border-b border-line text-xs uppercase tracking-wider text-muted-dim font-bold",
            )}
          >
            <ColumnHeaders columns={table.columns} />
          </div>
          {movies.map((f: MediaFile) => (
            <MovieRow
              key={f.id}
              file={f}
              columns={table.columns}
              href={BROWSE_ROUTES.MOVIE(f.id)}
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {movies.map((f: MediaFile) => (
            <MovieCard key={f.id} file={f} href={BROWSE_ROUTES.MOVIE(f.id)} />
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
