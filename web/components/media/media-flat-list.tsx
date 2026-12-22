"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { SearchIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { BROWSE_ROUTES } from "@/app/(app)/browse/browse";
import {
  FLAT_ROW_CLASS,
  MediaFlatRow,
} from "@/components/media/media-flat-row";
import { ColumnHeaders } from "@/components/table/column-cells";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
import { QueryErrorState } from "@/components/ui/query-error-state";
import { Skeleton } from "@/components/ui/skeleton";
import type { IdToggleHandler } from "@/hooks/use-id-selection";
import { useIsScanning } from "@/hooks/use-scan-state";
import type { TableColumns } from "@/hooks/use-table-columns";
import type { MediaFile } from "@/lib/api";
import { columnCellClass } from "@/lib/table-columns";
import { cn } from "@/lib/utils";

const ROW_HEIGHT = 52;
const SKELETON_ROWS = Array.from({ length: 10 }, (_, i) => `row-${i}`);

export function MediaFlatList<S extends string>({
  label,
  table,
  sortColumn,
  sortArrow,
  onSort,
  items,
  orderedIds,
  totalCount,
  selectedIds,
  onToggle,
  selectAll,
  onToggleAll,
  gateSelection = false,
  error,
  errorTitle,
  onRetry,
  isInitialLoading,
  emptyTitle,
  emptyDescription,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
}: {
  label: string;
  table: TableColumns<MediaFile, S>;
  sortColumn: S;
  sortArrow: "↑" | "↓" | null;
  onSort: (column: S) => void;
  items: MediaFile[];
  orderedIds: number[];
  totalCount?: number;
  selectedIds: ReadonlySet<number>;
  onToggle: IdToggleHandler;
  selectAll: boolean | "indeterminate";
  onToggleAll: () => void;
  gateSelection?: boolean;
  error: unknown;
  errorTitle: string;
  onRetry: () => void;
  isInitialLoading: boolean;
  emptyTitle: string;
  emptyDescription: string;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onLoadMore: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const isScanning = useIsScanning();
  const virtualizer = useVirtualizer({
    count: hasNextPage ? items.length + 1 : items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 15,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const lastIndex = virtualItems[virtualItems.length - 1]?.index;
  useEffect(() => {
    if (
      lastIndex != null &&
      lastIndex >= items.length - 1 &&
      hasNextPage &&
      !isFetchingNextPage
    ) {
      onLoadMore();
    }
  }, [lastIndex, items.length, hasNextPage, isFetchingNextPage, onLoadMore]);

  const columns = table.columns;

  return (
    <div
      role="table"
      aria-label={label}
      aria-rowcount={(totalCount ?? items.length) + 1}
      className="bg-surface border border-line rounded-(--radius) overflow-hidden flex flex-col h-full"
    >
      <div
        role="row"
        className={cn(
          FLAT_ROW_CLASS,
          "py-3 text-xs uppercase tracking-wider text-muted-fg font-bold bg-surface-2 border-b border-line shrink-0",
        )}
      >
        <div role="columnheader" className="w-11 flex justify-center shrink-0">
          <Checkbox
            checked={selectAll}
            onCheckedChange={onToggleAll}
            aria-label="Select every loaded file"
            className="size-4 rounded-md cursor-pointer"
          />
        </div>
        <ColumnHeaders
          columns={columns}
          sortColumn={sortColumn}
          sortArrow={sortArrow}
          onSort={onSort}
        />
      </div>

      {error ? (
        <QueryErrorState error={error} onRetry={onRetry} title={errorTitle} />
      ) : isInitialLoading ? (
        <div className="flex-1 overflow-auto">
          {SKELETON_ROWS.map((id) => (
            <div
              key={id}
              className={cn(FLAT_ROW_CLASS, "border-b border-line-soft")}
              style={{ height: ROW_HEIGHT }}
            >
              <div className="w-11 flex justify-center shrink-0">
                <Skeleton className="w-4 h-4 rounded-md" />
              </div>
              {columns.map((col) => (
                <div key={col.id} className={columnCellClass(col)}>
                  {col.locked ? (
                    <>
                      <Skeleton className="h-4 w-48 mb-1.5" />
                      <Skeleton className="h-3 w-64" />
                    </>
                  ) : (
                    <Skeleton
                      className={cn(
                        "h-3 w-full",
                        col.align === "right" && "ml-auto",
                      )}
                    />
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          className="flex-1"
          icon={<SearchIcon className="w-5 h-5" />}
          title={isScanning ? "Scanning your library…" : emptyTitle}
          description={
            isScanning
              ? "Files appear here as they are indexed."
              : emptyDescription
          }
        />
      ) : (
        <div ref={scrollRef} className="flex-1 overflow-auto">
          <div
            style={{ height: virtualizer.getTotalSize(), position: "relative" }}
          >
            {virtualItems.map((row) => (
              <div
                key={row.key}
                style={{
                  position: "absolute",
                  top: row.start,
                  height: row.size,
                  width: "100%",
                }}
              >
                {row.index < items.length ? (
                  <MediaFlatRow
                    item={items[row.index]}
                    index={row.index}
                    orderedIds={orderedIds}
                    columns={columns}
                    selected={selectedIds.has(items[row.index].id)}
                    onToggle={onToggle}
                    href={BROWSE_ROUTES.FILE(items[row.index].id)}
                    gateSelection={gateSelection}
                  />
                ) : (
                  <div className="flex items-center justify-center h-full text-muted-dim text-sm">
                    {isFetchingNextPage
                      ? "Loading more…"
                      : "Scroll to load more"}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
