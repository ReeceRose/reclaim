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
import { FilterSelect } from "@/components/filter-select";
import {
  LIBRARY_COLUMNS,
  LIBRARY_TABLE_ID,
} from "@/components/library/columns";
import {
  LIBRARY_SORT_OPTIONS,
  librarySortArrow,
  librarySortColumn,
  toggleLibrarySort,
} from "@/components/library/constants";
import { isQueueable, STATE_OPTIONS } from "@/components/media/candidate-state";
import { MediaFlatList } from "@/components/media/media-flat-list";
import { QueueConfirmDialog } from "@/components/media/queue-confirm-dialog";
import { QueueSelectionBar } from "@/components/media/selection-bar";
import { ColumnOptions } from "@/components/table/column-options";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useIdSelection } from "@/hooks/use-id-selection";
import { parseQueryEnum, useQueryParam } from "@/hooks/use-query-params";
import { useQueueFiles } from "@/hooks/use-queue-files";
import { useSearchQuery } from "@/hooks/use-search-query";
import { useTableColumns } from "@/hooks/use-table-columns";
import {
  api,
  type CandidateState,
  type FileFilters,
  type MediaFile,
} from "@/lib/api";
import {
  codecFilterOptions,
  libraryFilterOptions,
  resolutionFilterOptions,
} from "@/lib/filter-options";
import { formatInt } from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 100;

const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "missing", label: "Missing" },
];

const OVERSIZED_OPTIONS = [{ value: "true", label: "Oversized only" }];

function LibraryPage() {
  const [isPending, startTransition] = useTransition();
  const {
    input: search,
    setInput: setSearch,
    committed: committedSearch,
  } = useSearchQuery();
  const [sortRaw, setSortRaw] = useQueryParam("sort", "mtime_desc");
  const sort = parseQueryEnum(
    sortRaw,
    LIBRARY_SORT_OPTIONS.map((o) => o.value),
    "mtime_desc",
  );
  const [codec, setCodec] = useQueryParam("codec");
  const [resolution, setResolution] = useQueryParam("res");
  const [library, setLibrary] = useQueryParam("library");
  const [status, setStatus] = useQueryParam("status");
  const [candidateState, setCandidateState] = useQueryParam("state");
  const [oversized, setOversized] = useQueryParam("oversized");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const fileMapRef = useRef<Map<number, MediaFile>>(new Map());
  const isSelectable = useCallback((id: number) => {
    const file = fileMapRef.current.get(id);
    return file ? isQueueable(file) : false;
  }, []);
  const {
    selectedIds,
    toggle: toggleId,
    clear: clearSel,
    toggleAll: selectAllToggle,
  } = useIdSelection({ isSelectable });
  const table = useTableColumns(LIBRARY_TABLE_ID, LIBRARY_COLUMNS);

  const { data: stats } = useQuery({
    queryKey: queryKeys.stats,
    queryFn: api.stats,
    staleTime: 30_000,
  });
  const codecOptions = useMemo(() => codecFilterOptions(stats), [stats]);
  const resolutionOptions = useMemo(
    () => resolutionFilterOptions(stats),
    [stats],
  );
  const libraryOptions = useMemo(() => libraryFilterOptions(stats), [stats]);

  const effectiveCodec =
    codec && codecOptions.some((o) => o.value === codec) ? codec : "";
  const effectiveResolution =
    resolution && resolutionOptions.some((o) => o.value === resolution)
      ? resolution
      : "";
  const effectiveLibrary =
    library && libraryOptions.some((o) => o.value === library) ? library : "";

  const filters: FileFilters = {
    sort,
    video_codec: effectiveCodec || undefined,
    height: effectiveResolution || undefined,
    library_type: effectiveLibrary || undefined,
    status: status || undefined,
    candidate_state: (candidateState as CandidateState) || undefined,
    oversized: oversized === "true" ? "true" : undefined,
    search: committedSearch || undefined,
  };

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
    queryKey: queryKeys.libraryList(filters),
    queryFn: ({
      pageParam,
      signal,
    }: {
      pageParam: Record<string, number | undefined>;
      signal: AbortSignal;
    }) => api.files({ ...filters, limit: PAGE_SIZE, ...pageParam }, { signal }),
    initialPageParam: {} as Record<string, number | undefined>,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.items.length === PAGE_SIZE
        ? { offset: allPages.flatMap((p) => p.items).length }
        : undefined,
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

  const handleLoadMore = useCallback(() => {
    void fetchNextPage();
  }, [fetchNextPage]);

  const { data: profilesData } = useQuery({
    queryKey: queryKeys.profiles,
    queryFn: api.profiles,
    staleTime: 60_000,
  });
  const profiles = profilesData?.items ?? [];

  function toggleAll() {
    selectAllToggle(allItems.filter(isQueueable).map((i) => i.id));
  }

  const selectedFiles = useMemo(
    () =>
      [...selectedIds]
        .map((id) => fileMapRef.current.get(id))
        .filter((f): f is MediaFile => Boolean(f && isQueueable(f))),
    [selectedIds],
  );
  const totalSavings = selectedFiles.reduce(
    (s, f) => s + f.predicted_savings_bytes,
    0,
  );

  const queueMutation = useQueueFiles(clearSel);

  const eligibleLoaded = allItems.filter(isQueueable);
  const allSelected =
    eligibleLoaded.length > 0 &&
    eligibleLoaded.every((i) => selectedIds.has(i.id));
  const totalCount = data?.pages[0]?.total_count;

  return (
    <div className="flex flex-col min-w-0 h-screen overflow-hidden max-sm:h-full">
      <PageHeader
        title="Library"
        subtitle={
          data === undefined ? (
            <Skeleton className="h-3 w-52 mt-1" />
          ) : totalCount != null ? (
            `${formatInt(totalCount)} scanned files`
          ) : hasNextPage ? (
            `${formatInt(allItems.length)}+ scanned files`
          ) : (
            `${formatInt(allItems.length)} scanned files`
          )
        }
      />

      <div
        className="border-b border-line-soft shrink-0"
        style={{ background: "var(--bg)" }}
      >
        <div className="flex items-center gap-2 px-4 py-3 sm:px-7">
          <div className="flex-1 relative">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-dim pointer-events-none"
            >
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by title or path…"
              aria-label="Search the library"
              className="rounded-xl pl-9 text-sm"
            />
          </div>
        </div>
        <div className="flex items-center gap-2 px-4 pb-3 flex-wrap sm:px-7">
          <Select
            value={sort}
            onValueChange={(v) => startTransition(() => setSortRaw(v))}
          >
            <SelectTrigger className="rounded-xl bg-surface text-sm h-auto py-2 gap-1 min-w-40">
              <span className="text-xs text-muted-dim shrink-0">Sort</span>
              <span className="text-muted-dim mx-px">·</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LIBRARY_SORT_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FilterSelect
            label="Codec"
            value={effectiveCodec}
            options={codecOptions}
            onChange={(v) => startTransition(() => setCodec(v))}
            className="min-w-32"
          />
          <FilterSelect
            label="Res"
            value={effectiveResolution}
            options={resolutionOptions}
            onChange={(v) => startTransition(() => setResolution(v))}
            className="min-w-24"
          />
          <FilterSelect
            label="Library"
            value={effectiveLibrary}
            options={libraryOptions}
            onChange={(v) => startTransition(() => setLibrary(v))}
            className="min-w-32"
          />
          <FilterSelect
            label="Status"
            value={status}
            options={STATUS_OPTIONS}
            onChange={(v) => startTransition(() => setStatus(v))}
            className="min-w-32"
          />
          <FilterSelect
            label="State"
            value={candidateState}
            options={STATE_OPTIONS}
            onChange={(v) => startTransition(() => setCandidateState(v))}
            className="min-w-36"
          />
          <FilterSelect
            label="Bitrate"
            value={oversized}
            options={OVERSIZED_OPTIONS}
            onChange={(v) => startTransition(() => setOversized(v))}
            className="min-w-36"
          />
          <div className="ml-auto">
            <ColumnOptions table={table} />
          </div>
        </div>
      </div>

      <div
        className={cn(
          "flex-1 overflow-hidden relative px-3 pt-3 pb-3 transition-opacity duration-150 sm:px-7",
          (isPending || isPlaceholderData) && "opacity-50",
        )}
      >
        <MediaFlatList
          label="Library files"
          table={table}
          sortColumn={librarySortColumn(sort)}
          sortArrow={librarySortArrow(sort)}
          onSort={(column) =>
            startTransition(() => setSortRaw(toggleLibrarySort(sort, column)))
          }
          items={allItems}
          orderedIds={orderedIds}
          totalCount={totalCount}
          selectedIds={selectedIds}
          onToggle={toggleId}
          selectAll={
            allSelected
              ? true
              : selectedFiles.length > 0
                ? "indeterminate"
                : false
          }
          onToggleAll={toggleAll}
          gateSelection
          error={isError && !data ? error : null}
          errorTitle="Failed to load library"
          onRetry={() => void refetch()}
          isInitialLoading={data === undefined}
          emptyTitle="No files match"
          emptyDescription="Try adjusting your filters or trigger a scan to index new files."
          hasNextPage={hasNextPage}
          isFetchingNextPage={isFetchingNextPage}
          onLoadMore={handleLoadMore}
        />
      </div>

      {selectedFiles.length > 0 && (
        <QueueSelectionBar
          count={selectedFiles.length}
          totalSavings={totalSavings}
          onClear={clearSel}
          onQueue={() => setConfirmOpen(true)}
        />
      )}

      <QueueConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        selectedFiles={selectedFiles}
        profiles={profiles}
        subtitle="Only candidate-eligible files will be queued."
        onConfirm={(profileId) =>
          queueMutation.mutateAsync({
            selection: { file_ids: selectedFiles.map((f) => f.id) },
            profileId,
          })
        }
      />
    </div>
  );
}

function LibrarySkeleton() {
  return (
    <div className="flex flex-col min-w-0 h-screen overflow-hidden max-sm:h-full">
      <div className="px-4 py-3.5 border-b border-line sm:px-7 sm:py-5">
        <Skeleton className="h-7 w-32 mb-2" />
        <Skeleton className="h-3 w-44" />
      </div>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<LibrarySkeleton />}>
      <LibraryPage />
    </Suspense>
  );
}
