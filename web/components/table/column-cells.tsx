"use client";

import Link from "next/link";
import { SortHeaderCell } from "@/components/media/sort-header-cell";
import {
  type ColumnDef,
  columnBoxClass,
  columnHeaderClass,
} from "@/lib/table-columns";
import { cn } from "@/lib/utils";

export function ColumnHeaders<T, S extends string>({
  columns,
  sortColumn,
  sortArrow,
  onSort,
}: {
  columns: readonly ColumnDef<T, S>[];
  sortColumn?: S | null;
  sortArrow?: "↑" | "↓" | null;
  onSort?: (column: S) => void;
}) {
  return columns.map((col) => {
    const sort = col.sort;
    if (!sort || !onSort) {
      return (
        <div
          key={col.id}
          role="columnheader"
          className={columnHeaderClass(col)}
          data-tooltip={col.description}
        >
          {col.label}
        </div>
      );
    }
    const active = sortColumn === sort;
    return (
      <SortHeaderCell
        key={col.id}
        active={active}
        arrow={active ? (sortArrow ?? null) : null}
        onClick={() => onSort(sort)}
        className={columnHeaderClass(col)}
        align={col.align === "right" ? "right" : "left"}
        tooltip={col.description}
      >
        {col.label}
      </SortHeaderCell>
    );
  });
}

/**
 * ColumnCells renders one cell per visible column. Rows navigate from an
 * absolutely positioned overlay link: a positioned sibling paints above static
 * cells and swallows their hover, so each cell holds its own link stacked above
 * the overlay. Only the locked title column's link takes keyboard focus.
 */
export function ColumnCells<T, S extends string>({
  columns,
  item,
  href,
}: {
  columns: readonly ColumnDef<T, S>[];
  item: T;
  href: string;
}) {
  return columns.map((col) => (
    <div
      key={col.id}
      role="cell"
      className={cn(columnBoxClass(col), "relative z-10")}
    >
      <Link
        href={href}
        tabIndex={col.locked ? undefined : -1}
        className={cn(
          "block cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-brand",
          col.cellClassName,
        )}
        data-tooltip={col.title?.(item)}
      >
        {col.cell(item)}
      </Link>
    </div>
  ));
}
