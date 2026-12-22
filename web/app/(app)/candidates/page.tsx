"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { CandidatesFilterBar } from "@/components/candidates/candidates-filter-bar";
import { CandidatesPageSkeleton } from "@/components/candidates/candidates-page-skeleton";
import {
  CANDIDATE_COLUMNS,
  CANDIDATES_TABLE_ID,
} from "@/components/candidates/columns";
import {
  CANDIDATE_SORT_OPTIONS,
  CANDIDATES_PAGE_SIZE,
  candidateSortArrow,
  candidateSortColumn,
  toggleCandidateSort,
} from "@/components/candidates/constants";
import { MediaFlatList } from "@/components/media/media-flat-list";
import { QueueConfirmDialog } from "@/components/media/queue-confirm-dialog";
import { QueueSelectionBar } from "@/components/media/selection-bar";
import { ColumnOptions } from "@/components/table/column-options";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useIdSelection } from "@/hooks/use-id-selection";
import { parseQueryEnum, useQueryParam } from "@/hooks/use-query-params";
import { useQueueFiles } from "@/hooks/use-queue-files";
import { useSearchQuery } from "@/hooks/use-search-query";
import { useTableColumns } from "@/hooks/use-table-columns";
import {
  api,
  type CandidateFilters,
  type CandidateSelectionFilter,
  type MediaFile,
} from "@/lib/api";
import { targetCodecLabel } from "@/lib/codec";
import {
  codecFilterOptions,
  libraryFilterOptions,
  resolutionFilterOptions,
} from "@/lib/filter-options";
import { formatInt } from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";

function CandidatesPage() {
  const [isPending, startTransition] = useTransition();
  const {
    input: search,
    setInput: setSearch,
    committed: committedSearch,
  } = useSearchQuery();
  const [sortRaw, setSortRaw] = useQueryParam("sort", "savings_desc");
  const sort = parseQueryEnum(
    sortRaw,
    CANDIDATE_SORT_OPTIONS.map((o) => o.value),
    "savings_desc",
  );
  const [codec, setCodec] = useQueryParam("codec");
  const [resolution, setResolution] = useQueryParam("res");
  const [library, setLibrary] = useQueryParam("library");
  const {
    selectedIds,
    toggle: toggleId,
    clear: clearSel,
    toggleAll: selectAllToggle,
  } = useIdSelection();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const fileMapRef = useRef<Map<number, MediaFile>>(new Map());
  const table = useTableColumns(CANDIDATES_TABLE_ID, CANDIDATE_COLUMNS);

  const { data: stats } = useQuery({
    queryKey: queryKeys.stats,
    queryFn: api.stats,
    staleTime: 30_000,
  });
  const codecOptions = useMemo(
    () =>
      codecFilterOptions(stats, {
        excludeEfficient: true,
        excludeUnknown: true,
      }),
    [stats],
  );
  const resolutionOptions = useMemo(
    () => resolutionFilterOptions(stats, { excludeUnknown: true }),
    [stats],
  );
  const libraryOptions = useMemo(
    () => libraryFilterOptions(stats, { excludeUnknown: true }),
    [stats],
  );

  const effectiveCodec =
    codec && codecOptions.some((o) => o.value === codec) ? codec : "";
  const effectiveResolution =
    resolution && resolutionOptions.some((o) => o.value === resolution)
      ? resolution
      : "";
  const effectiveLibrary =
    library && libraryOptions.some((o) => o.value === library) ? library : "";

  const matchFilter: CandidateSelectionFilter = {
    video_codec: effectiveCodec || undefined,
    height: effectiveResolution || undefined,
    library_type: effectiveLibrary || undefined,
    search: committedSearch || undefined,
  };
  const filters: CandidateFilters = { ...matchFilter, sort };
  const matchKey = JSON.stringify(matchFilter);
  const [selectedMatch, setSelectedMatch] = useState<string | null>(null);
  const allMatching = selectedMatch === matchKey;

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isPlaceholderData,
    isError,
    error,
    refetch,
  } = useInfiniteQuery({
    queryKey: queryKeys.candidateList(filters),
    queryFn: ({
      pageParam,
      signal,
    }: {
      pageParam: Record<string, number | undefined>;
      signal: AbortSignal;
    }) =>
      api.candidates(
        { ...filters, limit: CANDIDATES_PAGE_SIZE, ...pageParam },
        { signal },
      ),
    initialPageParam: {} as Record<string, number | undefined>,
    getNextPageParam: (lastPage, allPages) => {
      if (lastPage.next_cursor) {
        return {
          after_savings: lastPage.next_cursor.after_savings,
          after_id: lastPage.next_cursor.after_id,
        };
      }
      if (lastPage.items.length === CANDIDATES_PAGE_SIZE) {
        return { offset: allPages.flatMap((p) => p.items).length };
      }
      return undefined;
    },
    placeholderData: (prev) => prev,
  });

  const allItems = useMemo(
    () => data?.pages.flatMap((p) => p.items) ?? [],
    [data],
  );
  const orderedIds = useMemo(() => allItems.map((i) => i.id), [allItems]);

  useEffect(() => {
    allItems.forEach((item) => {
      fileMapRef.current.set(item.id, item);
    });
  }, [allItems]);

  const { data: profilesData } = useQuery({
    queryKey: queryKeys.profiles,
    queryFn: api.profiles,
    staleTime: 60_000,
  });
  const profiles = profilesData?.items ?? [];

  function toggleAll() {
    if (allMatching) {
      clearSelection();
      return;
    }
    selectAllToggle(allItems.map((i) => i.id));
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: allItems must stay listed so this recomputes once fileMapRef is repopulated after new pages load
  const selectedFiles = useMemo(
    () =>
      [...selectedIds]
        .map((id) => fileMapRef.current.get(id))
        .filter(Boolean) as MediaFile[],
    [selectedIds, allItems],
  );

  const totalSavings = selectedFiles.reduce(
    (s, f) => s + f.predicted_savings_bytes,
    0,
  );

  const clearSelection = useCallback(() => {
    clearSel();
    setSelectedMatch(null);
  }, [clearSel]);
  const queueMutation = useQueueFiles(clearSelection);

  const allLoadedSelected =
    allItems.length > 0 && allItems.every((i) => selectedIds.has(i.id));
  const totalCount = data?.pages[0]?.total_count;
  const selectionCount = allMatching
    ? (totalCount ?? selectedIds.size)
    : selectedIds.size;

  const handleLoadMore = useCallback(() => {
    void fetchNextPage();
  }, [fetchNextPage]);

  return (
    <div className="flex flex-col min-w-0 h-screen overflow-hidden max-sm:h-full">
      <PageHeader
        title="Candidate browser"
        subtitle={
          data === undefined ? (
            <Skeleton className="h-3 w-52 mt-1" />
          ) : totalCount != null ? (
            `${formatInt(totalCount)} files · ranked by predicted savings`
          ) : hasNextPage ? (
            `${formatInt(allItems.length)}+ files · ranked by predicted savings`
          ) : (
            `${formatInt(allItems.length)} files · ranked by predicted savings`
          )
        }
      >
        {profiles[0] && (
          <Badge
            variant="outline"
            className="sm:ml-auto self-start text-sm font-semibold px-3.5 py-2 rounded-xl border-line bg-surface gap-1.5"
          >
            <span className="font-mono text-xs">Profile</span>
            {(profiles.find((p) => p.is_default) ?? profiles[0]).name}
            <span className="font-mono text-xs text-muted-fg">
              {targetCodecLabel(
                (profiles.find((p) => p.is_default) ?? profiles[0]).codec,
              )}
            </span>
          </Badge>
        )}
      </PageHeader>

      <CandidatesFilterBar
        search={search}
        onSearchChange={setSearch}
        sort={sort}
        onSortChange={(v) => startTransition(() => setSortRaw(v))}
        codec={effectiveCodec}
        codecOptions={codecOptions}
        onCodecChange={(v) => startTransition(() => setCodec(v))}
        resolution={effectiveResolution}
        resolutionOptions={resolutionOptions}
        onResolutionChange={(v) => startTransition(() => setResolution(v))}
        library={effectiveLibrary}
        libraryOptions={libraryOptions}
        onLibraryChange={(v) => startTransition(() => setLibrary(v))}
        columnOptions={<ColumnOptions table={table} />}
        isPending={isPending || isPlaceholderData}
      />

      <div
        className={cn(
          "flex-1 overflow-hidden relative px-3 pt-3 pb-3 transition-opacity duration-150 sm:px-7",
          (isPending || isPlaceholderData) && "opacity-50",
        )}
      >
        <MediaFlatList
          label="Re-encode candidates"
          table={table}
          sortColumn={candidateSortColumn(sort)}
          sortArrow={candidateSortArrow(sort)}
          onSort={(column) =>
            startTransition(() => setSortRaw(toggleCandidateSort(sort, column)))
          }
          items={allItems}
          orderedIds={orderedIds}
          totalCount={totalCount}
          selectedIds={allMatching ? new Set(orderedIds) : selectedIds}
          onToggle={(...args) => {
            setSelectedMatch(null);
            toggleId(...args);
          }}
          selectAll={
            allMatching || allLoadedSelected
              ? true
              : selectedIds.size > 0
                ? "indeterminate"
                : false
          }
          onToggleAll={toggleAll}
          error={isError && !data ? error : null}
          errorTitle="Failed to load candidates"
          onRetry={() => void refetch()}
          isInitialLoading={data === undefined}
          emptyTitle="No candidates match"
          emptyDescription="Try adjusting your filters or trigger a scan to index new files."
          hasNextPage={hasNextPage}
          isFetchingNextPage={isFetchingNextPage}
          onLoadMore={handleLoadMore}
        />
      </div>

      {selectionCount > 0 && (
        <QueueSelectionBar
          count={selectionCount}
          totalSavings={allMatching ? undefined : totalSavings}
          onClear={clearSelection}
          onQueue={() => setConfirmOpen(true)}
        >
          {allLoadedSelected &&
            !allMatching &&
            totalCount != null &&
            totalCount > allItems.length && (
              <Button
                variant="link"
                size="sm"
                onClick={() => setSelectedMatch(matchKey)}
                className="px-0 text-brand"
              >
                Select all {formatInt(totalCount)} matching
              </Button>
            )}
        </QueueSelectionBar>
      )}

      <QueueConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        selectedFiles={allMatching ? [] : selectedFiles}
        count={selectionCount}
        profiles={profiles}
        subtitle={
          allMatching
            ? "Every candidate matching the current filters is queued."
            : "Review the selection. Nothing runs until you confirm."
        }
        onConfirm={(profileId) =>
          queueMutation.mutateAsync({
            selection: allMatching
              ? { filter: matchFilter }
              : { file_ids: [...selectedIds] },
            profileId,
          })
        }
      />
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<CandidatesPageSkeleton />}>
      <CandidatesPage />
    </Suspense>
  );
}
