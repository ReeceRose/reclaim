"use client";

import { useSuspenseQuery } from "@tanstack/react-query";
import { Suspense, useMemo, useState, useTransition } from "react";
import { BucketBars } from "@/components/insights/bucket-bars";
import { CodecChip } from "@/components/insights/codec-chip";
import { EncodesChart } from "@/components/insights/encodes-chart";
import { InsightsEmpty } from "@/components/insights/insights-empty";
import { InsightsSkeleton } from "@/components/insights/insights-skeleton";
import { ReplacementsCard } from "@/components/insights/replacements-card";
import { SavingsChart } from "@/components/insights/savings-chart";
import { StatTile } from "@/components/insights/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { api } from "@/lib/api";
import { codecCSSColor } from "@/lib/codec";
import {
  baseName,
  formatBytes,
  formatDuration,
  formatDurationCompact,
  formatDurationLong,
  formatInt,
  formatPct,
  relativeTime,
  resolutionBucketLabel,
} from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";
import {
  buildSeries,
  DAY_SECONDS,
  encodeWindowSeconds,
  plural,
  signedBytes,
} from "@/lib/savings-series";

const RANGES = [30, 90, 365] as const;

const OUTCOME_ORDER = ["completed", "failed", "skipped", "cancelled"];

const OUTCOME_LABEL: Record<string, string> = { skipped: "no savings" };

const OUTCOME_DOT: Record<string, string> = {
  completed: "bg-green",
  failed: "bg-red",
  skipped: "bg-gold",
  cancelled: "bg-muted-dim",
};

function outcomeRank(k: string): number {
  const i = OUTCOME_ORDER.indexOf(k);
  return i < 0 ? OUTCOME_ORDER.length : i;
}

function formatWindowHours(seconds: number): string {
  return `${Math.round((seconds / 3600) * 10) / 10}h`;
}

function InsightsContent() {
  const [days, setDays] = useState<number>(90);
  const [isPending, startTransition] = useTransition();

  const { data: stats } = useSuspenseQuery({
    queryKey: queryKeys.stats,
    queryFn: api.stats,
    staleTime: 30_000,
  });

  const { data: report } = useSuspenseQuery({
    queryKey: queryKeys.savingsRange(days),
    queryFn: ({ signal }) => api.savings(days, { signal }),
    staleTime: 30_000,
  });

  const { data: settings } = useSuspenseQuery({
    queryKey: queryKeys.settings,
    queryFn: api.settings,
  });

  const summary = report.summary;
  const remainingSeconds = summary.projected_remaining_encode_seconds;
  const windowSeconds = encodeWindowSeconds(
    settings.encode_window_start,
    settings.encode_window_end,
  );
  const windowCalendarSeconds =
    remainingSeconds != null && windowSeconds < DAY_SECONDS
      ? (remainingSeconds / windowSeconds) * DAY_SECONDS
      : null;
  const outcomes = Object.entries(report.job_outcomes)
    .filter(([, v]) => v > 0)
    .sort(([a], [b]) => outcomeRank(a) - outcomeRank(b) || a.localeCompare(b));
  const replacements = report.replacements.summary;

  // The headline is bytes reclaimed by any means. Replacements are netted in
  // signed, so a run of 4K upgrades pulls the number down rather than being
  // quietly dropped.
  const totalReclaimed = summary.bytes_saved + replacements.bytes_delta;

  const series = useMemo(
    () =>
      buildSeries(
        report.daily,
        report.days,
        totalReclaimed,
        new Date(),
        settings.timezone,
      ),
    [report, totalReclaimed, settings.timezone],
  );

  if (summary.files_encoded === 0 && replacements.files_replaced === 0) {
    return <InsightsEmpty />;
  }

  const savingsAccuracy = summary.savings_estimate_ratio;
  const durationAccuracy = summary.duration_estimate_ratio;
  const libraryTotal = stats.total_bytes;
  const originalLibrary = libraryTotal + totalReclaimed;

  return (
    <div
      className="px-4 pt-5 pb-14 w-full sm:px-7 sm:pt-7 transition-opacity"
      style={{ opacity: isPending ? 0.6 : 1 }}
    >
      <div
        className="rounded-2xl border border-line px-5 py-6 mb-6 relative overflow-hidden sm:px-7 sm:py-7"
        style={{
          background:
            "radial-gradient(120% 150% at 100% 0%, var(--brand-soft), transparent 55%), var(--surface)",
        }}
      >
        <div className="flex items-center justify-between mb-5 gap-3 flex-wrap">
          <div className="text-xs text-muted-fg uppercase tracking-widest font-bold">
            Storage reclaimed
          </div>
          <div className="flex gap-1 rounded-xl border border-line p-0.5 bg-surface-2">
            {RANGES.map((r) => (
              <Button
                key={r}
                variant={days === r ? "secondary" : "ghost"}
                size="xs"
                onClick={() => startTransition(() => setDays(r))}
                aria-pressed={days === r}
                className="rounded-lg px-2.5"
              >
                {r === 365 ? "1y" : `${r}d`}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex items-end justify-between gap-6 flex-wrap mb-6">
          <div>
            <div
              className="text-5xl sm:text-hero font-extrabold leading-none tracking-tight text-brand"
              style={{ textShadow: "0 4px 26px var(--brand-soft)" }}
            >
              {formatBytes(totalReclaimed, 1).replace(" ", "")}
            </div>
            <div className="text-sm text-muted-fg mt-2">
              <b className="text-text font-semibold">
                {formatBytes(summary.bytes_saved)}
              </b>{" "}
              across {formatInt(summary.files_encoded)} encodes
              {replacements.files_replaced > 0 && (
                <>
                  {" · "}
                  <b className="text-text font-semibold">
                    {signedBytes(replacements.bytes_delta)}
                  </b>{" "}
                  across{" "}
                  {plural(
                    replacements.files_replaced,
                    "replacement",
                    "replacements",
                  )}
                </>
              )}
              <Badge className="ml-2 text-xs font-bold tracking-widest text-green bg-green-soft border-green-soft rounded-md uppercase">
                measured
              </Badge>
            </div>
          </div>
          <div className="text-right">
            <div className="text-xs text-muted-fg uppercase tracking-wider">
              Library shrunk by
            </div>
            <div className="text-2xl font-bold tracking-tight mt-0.5 tnum">
              {formatPct(Math.max(0, totalReclaimed), originalLibrary)}
            </div>
            <div className="text-xs text-muted-dim mt-0.5 tnum">
              {formatBytes(originalLibrary)} → {formatBytes(libraryTotal)}
            </div>
          </div>
        </div>

        {series.length > 0 && <SavingsChart series={series} />}

        <div className="mt-5 pt-5 border-t border-line-soft grid grid-cols-4 gap-4 max-sm:grid-cols-2">
          <StatTile
            label="Avg reduction"
            value={`${Math.round((1 - summary.compression_ratio) * 100)}%`}
            sub="per encoded file"
            tone="text-brand"
          />
          <StatTile
            label="Encode time"
            value={formatDurationCompact(summary.encode_seconds_total)}
            sub={
              summary.mean_encode_seconds
                ? `${formatDurationCompact(Math.round(summary.mean_encode_seconds))} avg`
                : undefined
            }
          />
          <StatTile
            label="Reclaim rate"
            value={
              summary.bytes_saved_per_encode_hour
                ? `${formatBytes(summary.bytes_saved_per_encode_hour)}/h`
                : "—"
            }
            sub="per hour of encoding"
          />
          <StatTile
            label="Biggest win"
            value={formatBytes(summary.best_saved_bytes)}
            sub={summary.best_path ? baseName(summary.best_path) : undefined}
            tone="text-green"
          />
        </div>
      </div>

      {series.length > 0 && <EncodesChart series={series} />}

      <div className="grid grid-cols-2 gap-5 mb-5 max-sm:grid-cols-1">
        <div
          className="border border-line rounded-lg p-5"
          style={{ background: "var(--surface)" }}
        >
          <div className="text-xs uppercase tracking-widest text-muted-fg font-bold mb-4">
            Estimate accuracy
          </div>
          {savingsAccuracy == null && durationAccuracy == null ? (
            <div className="text-sm text-muted-dim">
              Not enough jobs with recorded predictions yet.
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {savingsAccuracy != null && (
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm text-muted-fg">
                      Predicted savings
                    </span>
                    <span
                      className={`text-sm font-semibold tnum ${savingsAccuracy >= 1 ? "text-green" : "text-gold"}`}
                    >
                      {savingsAccuracy >= 1 ? "beat by " : "short by "}
                      {Math.abs(Math.round((savingsAccuracy - 1) * 100))}%
                    </span>
                  </div>
                  <div className="text-xs text-muted-dim mt-1 tnum">
                    Actual reclaim ran at {Math.round(savingsAccuracy * 100)}%
                    of the estimate across{" "}
                    {formatInt(summary.savings_estimate_samples)} jobs.
                  </div>
                </div>
              )}
              {durationAccuracy != null && (
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm text-muted-fg">
                      Predicted encode time
                    </span>
                    <span
                      className={`text-sm font-semibold tnum ${durationAccuracy <= 1 ? "text-green" : "text-gold"}`}
                    >
                      {durationAccuracy <= 1 ? "faster by " : "slower by "}
                      {Math.abs(Math.round((durationAccuracy - 1) * 100))}%
                    </span>
                  </div>
                  <div className="text-xs text-muted-dim mt-1 tnum">
                    Encodes took {Math.round(durationAccuracy * 100)}% of the
                    estimated time across{" "}
                    {formatInt(summary.duration_estimate_samples)} jobs.
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div
          className="border border-line rounded-lg p-5"
          style={{ background: "var(--surface)" }}
        >
          <div className="text-xs uppercase tracking-widest text-muted-fg font-bold mb-4">
            Still on the table
          </div>
          <div className="grid grid-cols-2 gap-6 max-sm:grid-cols-1">
            <StatTile
              label="Recoverable"
              value={formatBytes(stats.total_recoverable_bytes)}
              sub={`across ${plural(summary.remaining_candidates, "candidate", "candidates")}`}
              tone="text-brand"
            />
            {remainingSeconds != null && (
              <StatTile
                label="Encoding left"
                value={`~${formatDurationLong(remainingSeconds)}`}
                sub={
                  windowCalendarSeconds != null
                    ? `≈ ${formatDurationLong(windowCalendarSeconds)} at ${formatWindowHours(windowSeconds)} a night`
                    : "at your observed pace, running nonstop"
                }
              />
            )}
          </div>
          {outcomes.length > 0 && (
            <div className="flex flex-wrap gap-x-5 gap-y-2 mt-5 pt-4 border-t border-line-soft text-xs text-muted-fg tnum">
              {outcomes.map(([k, v]) => (
                <span key={k} className="inline-flex items-center gap-1.5">
                  <span
                    className={`size-1.5 rounded-full ${OUTCOME_DOT[k] ?? "bg-muted-dim"}`}
                  />
                  <span className="text-text font-semibold">
                    {formatInt(v)}
                  </span>
                  {OUTCOME_LABEL[k] ?? k}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <div
        className={`grid gap-5 mb-5 ${report.by_target_codec.length > 1 ? "grid-cols-3 max-lg:grid-cols-1" : "grid-cols-2 max-sm:grid-cols-1"}`}
      >
        {report.by_target_codec.length > 1 && (
          <BucketBars
            buckets={report.by_target_codec}
            label="Reclaimed by output codec"
            colorFor={codecCSSColor}
          />
        )}
        <BucketBars
          buckets={report.by_codec}
          label="Reclaimed by source codec"
          colorFor={codecCSSColor}
          footnote="“unknown” covers encodes finished before this breakdown existed — the re-encode overwrites the file's codec, so the original can't be recovered after the fact — plus any file whose codec never probed. Their bytes still count toward every total on this page."
        />
        <BucketBars
          buckets={report.by_resolution}
          label="Reclaimed by resolution"
          labelFor={resolutionBucketLabel}
        />
      </div>

      <div
        className="border border-line rounded-lg p-5"
        style={{ background: "var(--surface)" }}
      >
        <div className="text-xs uppercase tracking-widest text-muted-fg font-bold mb-4">
          Biggest wins
        </div>
        {report.top_wins.length === 0 ? (
          <div className="text-sm text-muted-dim">No encodes recorded yet.</div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {report.top_wins.map((w) => (
              <div
                key={w.job_id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 border border-line rounded-xl bg-surface"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium truncate">
                    {baseName(w.path) || "(removed)"}
                  </div>
                  <div className="text-xs text-muted-dim tnum">
                    {formatBytes(w.original_size_bytes)} →{" "}
                    {formatBytes(w.output_size_bytes)} ·{" "}
                    {relativeTime(w.completed_at)}
                    {w.encode_seconds != null &&
                      ` · ${formatDuration(w.encode_seconds)} to encode`}
                  </div>
                </div>
                {w.source_codec && <CodecChip codec={w.source_codec} />}
                {w.result_codec && (
                  <>
                    <span className="text-muted-dim text-xs">→</span>
                    <CodecChip codec={w.result_codec} />
                  </>
                )}
                <div className="text-sm font-semibold text-brand tnum shrink-0">
                  −{formatBytes(w.bytes_saved)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-5">
        <ReplacementsCard report={report.replacements} />
      </div>
    </div>
  );
}

export default function Page() {
  return (
    <div className="flex flex-col min-w-0">
      <PageHeader
        title="Insights"
        subtitle="What your library has actually given back — measured from completed encodes and from files you replaced."
      />
      <Suspense fallback={<InsightsSkeleton />}>
        <InsightsContent />
      </Suspense>
    </div>
  );
}
