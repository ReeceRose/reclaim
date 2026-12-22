import type { ReplacementEntry, ReplacementReport } from "@/lib/api";
import { baseName, formatBytes, formatInt, relativeTime } from "@/lib/format";
import { plural, signedBytes } from "@/lib/savings-series";
import { CodecChip } from "./codec-chip";
import { StatTile } from "./stat-tile";

function libraryLabel(key: string): string {
  if (key === "tv") return "TV";
  if (key === "movies") return "Movies";
  return key;
}

function ReplacementRow({ r }: { r: ReplacementEntry }) {
  const gained = r.bytes_saved > 0;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 border border-line rounded-xl bg-surface">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium truncate">
          {baseName(r.path) || "(removed)"}
        </div>
        <div className="text-xs text-muted-dim truncate">
          replaced {baseName(r.previous_path) || "(unknown)"}
        </div>
        <div className="text-xs text-muted-dim tnum">
          {formatBytes(r.original_size_bytes)} →{" "}
          {formatBytes(r.output_size_bytes)} · {relativeTime(r.completed_at)}
        </div>
      </div>
      {r.source_codec && (
        <div className="flex items-center gap-1.5 shrink-0">
          <CodecChip codec={r.source_codec} />
          <span className="text-muted-dim text-xs">→</span>
          <CodecChip codec={r.result_codec} />
        </div>
      )}
      <div
        className={`text-sm font-semibold tnum shrink-0 ${gained ? "text-brand" : "text-gold"}`}
      >
        {signedBytes(r.bytes_saved)}
      </div>
    </div>
  );
}

export function ReplacementsCard({ report }: { report: ReplacementReport }) {
  const s = report.summary;
  return (
    <div
      className="border border-line rounded-lg p-5"
      style={{ background: "var(--surface)" }}
    >
      <div className="flex items-baseline justify-between gap-3 flex-wrap mb-4">
        <div className="text-xs uppercase tracking-widest text-muted-fg font-bold">
          Replaced, not encoded
        </div>
        <div className="text-2xs text-muted-dim">
          files deleted and re-acquired elsewhere
        </div>
      </div>

      {s.files_replaced === 0 ? (
        <div className="text-sm text-muted-dim">
          Nothing recorded yet. When a file disappears and another copy of the
          same episode or movie is indexed later, Reclaim pairs the two and
          books the size difference here — so deleting a bloated release and
          grabbing a leaner one counts toward the same total as a re-encode.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-4 gap-4 max-sm:grid-cols-2">
            <StatTile
              label="Net reclaimed"
              value={signedBytes(s.bytes_delta)}
              sub={`across ${plural(s.files_replaced, "replacement", "replacements")}`}
              tone={s.bytes_delta >= 0 ? "text-brand" : "text-gold"}
            />
            <StatTile
              label="Freed"
              value={formatBytes(s.bytes_reclaimed)}
              sub={plural(
                s.replacements_smaller,
                "leaner release",
                "leaner releases",
              )}
              tone="text-green"
            />
            <StatTile
              label="Given back"
              value={formatBytes(s.bytes_added)}
              sub={plural(s.replacements_larger, "upgrade", "upgrades")}
              tone={s.bytes_added > 0 ? "text-gold" : undefined}
            />
            <StatTile
              label="Biggest win"
              value={formatBytes(s.best_saved_bytes)}
              sub={s.best_path ? baseName(s.best_path) : undefined}
            />
          </div>

          {report.by_library.length > 0 && (
            <div className="flex flex-wrap gap-x-6 gap-y-1 mt-4 pt-4 border-t border-line-soft text-xs text-muted-fg tnum">
              {report.by_library.map((b) => (
                <span key={b.key}>
                  {libraryLabel(b.key)}: {signedBytes(b.bytes_saved)} over{" "}
                  {formatInt(b.files_encoded)}
                </span>
              ))}
            </div>
          )}

          {report.recent.length > 0 && (
            <div className="mt-5 pt-5 border-t border-line-soft">
              <div className="text-xs uppercase tracking-widest text-muted-fg font-bold mb-3">
                Recent replacements
              </div>
              <div className="flex flex-col gap-2.5">
                {report.recent.slice(0, 6).map((r) => (
                  <ReplacementRow
                    key={`${r.media_file_id}-${r.completed_at}`}
                    r={r}
                  />
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
