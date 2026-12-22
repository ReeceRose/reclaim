"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function SortHeaderCell({
  active,
  arrow,
  onClick,
  className,
  align = "left",
  tooltip,
  children,
}: {
  active: boolean;
  arrow: "↑" | "↓" | null;
  onClick: () => void;
  className?: string;
  align?: "left" | "right";
  tooltip?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="columnheader"
      aria-sort={
        !active
          ? "none"
          : arrow === "↑"
            ? "ascending"
            : arrow === "↓"
              ? "descending"
              : "other"
      }
      className={className}
    >
      <button
        type="button"
        onClick={onClick}
        data-tooltip={tooltip}
        className={cn(
          "inline-flex items-center gap-0 font-bold uppercase tracking-wider transition-colors",
          "cursor-pointer bg-transparent border-0 p-0 m-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-brand",
          align === "right" ? "justify-end" : "justify-start",
          active
            ? "text-brand hover:text-brand"
            : "text-muted-fg hover:text-text",
        )}
      >
        <span>{children}</span>
        <span
          aria-hidden
          className="inline-block w-[0.75em] shrink-0 text-xs leading-none"
        >
          {arrow ?? ""}
        </span>
      </button>
    </div>
  );
}
