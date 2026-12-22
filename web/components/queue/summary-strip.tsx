import { InfoIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function SummaryStrip({
  items,
}: {
  items: {
    label: string;
    value: ReactNode;
    sub?: ReactNode;
    tone?: string;
    info?: string;
  }[];
}) {
  return (
    <div
      className="grid grid-cols-2 gap-x-6 gap-y-4 border border-line rounded-(--radius) px-5 py-4 mb-5 sm:grid-cols-3 lg:grid-cols-6"
      style={{ background: "var(--surface)" }}
    >
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs uppercase tracking-wider font-bold text-muted-fg">
            {item.label}
            {item.info && (
              <button
                type="button"
                aria-label={item.info}
                data-tooltip={item.info}
                className="inline-flex text-muted-dim hover:text-muted-fg focus-visible:text-muted-fg outline-none cursor-help"
              >
                <InfoIcon className="size-3.5" />
              </button>
            )}
          </div>
          <div
            className={cn(
              "text-lg font-bold tracking-tight tnum mt-1 truncate",
              item.tone,
            )}
          >
            {item.value}
          </div>
          {item.sub && (
            <div className="text-xs text-muted-dim mt-0.5 truncate">
              {item.sub}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
