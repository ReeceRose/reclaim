import type { SavingsBucket } from "@/lib/api";
import { formatBytes, formatInt } from "@/lib/format";
import { CodecChip } from "./codec-chip";

export function BucketBars({
  buckets,
  label,
  colorFor,
  labelFor,
  footnote,
}: {
  buckets: SavingsBucket[];
  label: string;
  colorFor?: (key: string) => string;
  labelFor?: (key: string) => string;
  footnote?: string;
}) {
  const max = Math.max(...buckets.map((b) => b.bytes_saved), 1);
  return (
    <div
      className="border border-line rounded-lg p-5"
      style={{ background: "var(--surface)" }}
    >
      <div className="text-xs uppercase tracking-widest text-muted-fg font-bold mb-4">
        {label}
      </div>
      {buckets.length === 0 ? (
        <div className="text-sm text-muted-dim">No encodes recorded yet.</div>
      ) : (
        buckets.map((b) => (
          <div
            key={b.key}
            className="flex items-center gap-3 mb-3.5 last:mb-0 text-sm"
          >
            <div className="w-20 shrink-0 font-semibold truncate">
              {colorFor ? (
                <CodecChip codec={b.key} />
              ) : (
                (labelFor?.(b.key) ?? b.key)
              )}
            </div>
            <div className="flex-1 h-2.5 bg-surface-2 rounded-md overflow-hidden">
              <div
                className="h-full rounded-md"
                style={{
                  width: `${Math.round((b.bytes_saved / max) * 100)}%`,
                  background: colorFor
                    ? colorFor(b.key)
                    : "linear-gradient(90deg, var(--brand), var(--brand-2))",
                }}
              />
            </div>
            <div className="w-32 sm:w-44 shrink-0 text-right text-muted-fg text-xs tnum">
              {formatBytes(b.bytes_saved)}
              <span className="hidden sm:inline">
                {" "}
                · {formatInt(b.files_encoded)} files ·{" "}
                {Math.round((1 - b.compression_ratio) * 100)}% smaller
              </span>
            </div>
          </div>
        ))
      )}
      {footnote && buckets.some((b) => b.key === "unknown") && (
        <div className="text-2xs text-muted-dim mt-4 pt-3 border-t border-line-soft">
          {footnote}
        </div>
      )}
    </div>
  );
}
