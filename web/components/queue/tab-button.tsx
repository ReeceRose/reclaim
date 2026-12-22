import type { ReactNode } from "react";
import { formatInt } from "@/lib/format";
import { cn } from "@/lib/utils";

export function TabButton({
  active,
  count,
  onClick,
  children,
}: {
  active: boolean;
  count?: number;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded-lg text-xs font-semibold py-2 px-3 transition-colors cursor-pointer inline-flex items-center gap-1.5",
        active ? "bg-brand-soft text-brand" : "text-muted-fg hover:text-text",
      )}
    >
      {children}
      {count != null && count > 0 && (
        <span
          className={cn(
            "tnum text-xs font-bold",
            active ? "text-brand" : "text-muted-dim",
          )}
        >
          {formatInt(count)}
        </span>
      )}
    </button>
  );
}
