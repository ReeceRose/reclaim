"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { formatBytes, formatInt } from "@/lib/format";

/**
 * QueueSelectionBar is the sticky action bar shown while files are selected for
 * queuing on the candidate browser and library screens.
 */
export function QueueSelectionBar({
  count,
  totalSavings,
  onClear,
  onQueue,
  children,
}: {
  count: number;
  totalSavings?: number;
  onClear: () => void;
  onQueue: () => void;
  children?: ReactNode;
}) {
  return (
    <div
      className="mx-3 mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl px-4 py-3.5 border border-brand-line sticky bottom-3 max-sm:bottom-20 z-20 sm:mx-7 sm:px-5"
      style={{
        background: "var(--surface-2)",
        boxShadow: "0 10px 30px rgba(0,0,0,.35)",
      }}
    >
      <div className="font-bold" role="status">
        <b className="text-brand">{formatInt(count)}</b> selected
      </div>
      {totalSavings != null && (
        <div className="text-muted-fg text-sm hidden sm:block">
          ≈{" "}
          <span className="text-brand font-semibold">
            {formatBytes(totalSavings)}
          </span>{" "}
          estimated recoverable
        </div>
      )}
      {children}
      <div className="ml-auto flex gap-2.5 items-center">
        <Button
          variant="ghost"
          onClick={onClear}
          className="rounded-xl text-sm"
        >
          Clear
        </Button>
        <Button
          onClick={onQueue}
          className="rounded-xl text-sm"
          style={{
            background: "var(--brand-gradient)",
            boxShadow: "0 4px 14px var(--brand-soft)",
          }}
        >
          Queue selected →
        </Button>
      </div>
    </div>
  );
}
