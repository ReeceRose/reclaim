"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { RotateCcwIcon } from "lucide-react";
import Link from "next/link";
import { BROWSE_ROUTES } from "@/app/(app)/browse/browse";
import { ALL_HISTORY, QUEUE_PAGE_SIZE } from "@/app/(app)/queue/queue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination } from "@/components/ui/pagination";
import { useClampPage } from "@/hooks/use-clamp-page";
import type { IdToggleHandler } from "@/hooks/use-id-selection";
import { api, type JobFilter, type JobsListResult } from "@/lib/api";
import {
  formatBytes,
  formatDurationCompact,
  formatInt,
  relativeTime,
} from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";
import { lastPage } from "@/lib/queue";
import { cn } from "@/lib/utils";
import {
  formatSignedBytes,
  formatSignedDuration,
  jobName,
  sharePct,
} from "./job-format";
import { NoMatches } from "./no-matches";
import { JobRowSkeleton } from "./queue-skeletons";
import { SummaryStrip } from "./summary-strip";
import { VerifyChecks } from "./verify-checks";

export function HistoryList({
  page,
  setPage,
  filter,
  status,
  filtered,
  selectedIds,
  onToggle,
  onTogglePage,
  onDelete,
  onRetry,
  onRetryMatches,
  onDismissMatches,
  deletePending,
  retryPending,
}: {
  page: number;
  setPage: (page: number) => void;
  filter: JobFilter;
  status: string;
  filtered: boolean;
  selectedIds: ReadonlySet<number>;
  onToggle: IdToggleHandler;
  onTogglePage: (ids: number[]) => void;
  onDelete: (id: number) => void;
  onRetry: (id: number) => void;
  onRetryMatches: (count: number) => void;
  onDismissMatches: (count: number) => void;
  deletePending: boolean;
  retryPending: boolean;
}) {
  const { data, isPlaceholderData } = useQuery<JobsListResult>({
    queryKey: queryKeys.jobsHistory(filter, status, page),
    queryFn: ({ signal }) =>
      api.jobs(
        {
          ...filter,
          status: status || ALL_HISTORY,
          order: "recent",
          limit: QUEUE_PAGE_SIZE,
          offset: (page - 1) * QUEUE_PAGE_SIZE,
        },
        { signal },
      ),
    placeholderData: keepPreviousData,
  });

  useClampPage(
    page,
    isPlaceholderData ? undefined : data?.total_count,
    setPage,
  );

  if (!data) {
    return (
      <>
        <JobRowSkeleton />
        <JobRowSkeleton />
        <JobRowSkeleton />
      </>
    );
  }

  const jobs = data.items ?? [];
  const total = data.total_count ?? jobs.length;
  const summary = data.history;
  const failedCount = summary?.failed_count ?? 0;

  const pageIds = jobs.map((j) => j.id);
  const pageSelected = pageIds.filter((id) => selectedIds.has(id)).length;

  if (jobs.length === 0) {
    if (filtered)
      return (
        <NoMatches description="Nothing in history matches these filters." />
      );
    return (
      <EmptyState
        icon={
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className="w-5 h-5"
          >
            <circle cx="12" cy="12" r="9" />
            <polyline points="12 7 12 12 15 14" />
          </svg>
        }
        title="No history yet"
        description="Completed and failed encodes land here once the first job finishes."
      />
    );
  }

  return (
    <>
      {summary && (
        <SummaryStrip
          items={[
            {
              label: "Completed",
              value: formatInt(summary.completed_count),
            },
            {
              label: "Failed",
              value: formatInt(summary.failed_count),
              tone: summary.failed_count > 0 ? "text-red" : undefined,
            },
            {
              label: "No savings",
              value: formatInt(summary.skipped_count),
              info: "Encodes that came out no smaller than the original. The original was kept.",
            },
            {
              label: "Encoded",
              value: formatBytes(summary.original_size_bytes),
              sub: `now ${formatBytes(summary.output_size_bytes)} on disk`,
            },
            {
              label: "Reclaimed",
              value: formatSignedBytes(-summary.bytes_saved),
              tone: summary.bytes_saved > 0 ? "text-green" : undefined,
              sub:
                sharePct(summary.bytes_saved, summary.original_size_bytes) &&
                `${sharePct(summary.bytes_saved, summary.original_size_bytes)} of source`,
            },
            {
              label: "Encode time",
              value: formatDurationCompact(summary.encode_seconds),
            },
          ]}
        />
      )}
      <div className={cn(isPlaceholderData && "opacity-60 transition-opacity")}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-3 min-h-8 text-xs text-muted-fg">
          <label
            htmlFor="history-select-page"
            className="flex items-center gap-2.5 pl-4 cursor-pointer select-none"
          >
            <Checkbox
              id="history-select-page"
              checked={
                pageSelected === 0
                  ? false
                  : pageSelected === pageIds.length
                    ? true
                    : "indeterminate"
              }
              onCheckedChange={() => onTogglePage(pageIds)}
              aria-label="Select every job on this page"
              className="size-4 rounded-md"
            />
            {filtered ? (
              <span className="font-semibold text-text">
                {formatInt(total)} matching {total === 1 ? "job" : "jobs"}
              </span>
            ) : (
              "Select page"
            )}
          </label>
          <div className="flex flex-wrap gap-2 ml-auto">
            {failedCount > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onRetryMatches(failedCount)}
                disabled={retryPending}
                className="rounded-xl text-xs"
              >
                <RotateCcwIcon />
                Retry {formatInt(failedCount)} failed
              </Button>
            )}
            {filtered && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onDismissMatches(total)}
                disabled={deletePending}
                className="rounded-xl text-xs text-red border-red/30 hover:bg-red-soft hover:text-red"
              >
                Remove all from history
              </Button>
            )}
          </div>
        </div>
        {jobs.map((job, index) => {
          const saved =
            job.original_size_bytes -
            (job.output_size_bytes ?? job.original_size_bytes);
          const failed = job.status === "failed";
          const skipped = job.status === "skipped";
          const completed = !failed && !skipped;
          const predictedSavings = job.predicted_savings_bytes;
          const savingsDiff =
            completed && predictedSavings != null
              ? saved - predictedSavings
              : null;
          const durationDiff =
            completed &&
            job.encode_duration_seconds != null &&
            job.estimated_duration_seconds != null
              ? job.encode_duration_seconds - job.estimated_duration_seconds
              : null;
          return (
            <div
              key={job.id}
              className="group flex flex-wrap items-start gap-3.5 px-4 py-3.5 border rounded-xl bg-surface mb-2.5"
              style={{
                borderColor: selectedIds.has(job.id)
                  ? "var(--brand-line)"
                  : failed
                    ? "color-mix(in srgb, var(--red) 35%, transparent)"
                    : "var(--line)",
              }}
            >
              <Checkbox
                checked={selectedIds.has(job.id)}
                onClick={(e) => onToggle(job.id, index, e.shiftKey, pageIds)}
                aria-label={`Select ${jobName(job)}`}
                className="size-4 rounded-md shrink-0 mt-0.5"
              />
              <Link
                href={BROWSE_ROUTES.FILE(job.media_file_id)}
                className="block flex-1 min-w-3/5 hover:opacity-80 transition-opacity cursor-pointer"
              >
                <div className="font-semibold text-sm wrap-anywhere">
                  {jobName(job)}
                </div>
                <div className="flex items-baseline gap-2 mt-0.5 flex-wrap">
                  {failed ? (
                    <span className="text-xs text-muted-fg wrap-anywhere">
                      {job.error_summary ?? job.error_message ?? "Failed"}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-dim font-mono">
                      {formatBytes(job.original_size_bytes)} →{" "}
                      {formatBytes(job.output_size_bytes ?? 0)}
                      {skipped && " · original kept"}
                    </span>
                  )}
                  {completed && saved > 0 && (
                    <span className="text-xs text-green font-semibold">
                      -{formatBytes(saved)}
                      {sharePct(saved, job.original_size_bytes) &&
                        ` (${sharePct(saved, job.original_size_bytes)})`}
                    </span>
                  )}
                  {completed && predictedSavings != null && (
                    <span className="text-xs text-muted-dim font-mono">
                      predicted -{formatBytes(predictedSavings)}
                      {savingsDiff != null && Math.abs(savingsDiff) > 0 && (
                        <>
                          {" · "}
                          <span
                            className={
                              savingsDiff >= 0 ? "text-green" : "text-red"
                            }
                          >
                            {formatSignedBytes(savingsDiff)}
                          </span>
                        </>
                      )}
                    </span>
                  )}
                </div>
                {failed && job.error_summary && job.error_message && (
                  <div className="text-xs text-muted-dim font-mono mt-1 wrap-anywhere line-clamp-2">
                    {job.error_message}
                  </div>
                )}
                <VerifyChecks json={job.verification_result} />
                {completed && job.encode_duration_seconds != null && (
                  <div className="text-xs text-muted-dim mt-1">
                    took {formatDurationCompact(job.encode_duration_seconds)}
                    {job.estimated_duration_seconds != null && (
                      <>
                        {" "}
                        (predicted ~
                        {formatDurationCompact(job.estimated_duration_seconds)}
                        {durationDiff != null && Math.abs(durationDiff) > 0 && (
                          <>
                            {" · "}
                            <span
                              className={
                                durationDiff <= 0 ? "text-green" : "text-red"
                              }
                            >
                              {formatSignedDuration(durationDiff)}
                            </span>
                          </>
                        )}
                        )
                      </>
                    )}
                    {job.encode_preset && (
                      <>
                        {" "}
                        · {job.encode_preset}
                        {job.encode_crf != null && <> · CRF {job.encode_crf}</>}
                      </>
                    )}
                  </div>
                )}
              </Link>
              <div className="ml-auto flex items-center gap-2 shrink-0">
                {job.completed_at && (
                  <span className="text-xs text-muted-dim">
                    {relativeTime(job.completed_at)}
                  </span>
                )}
                <Badge
                  className={`text-xs rounded-3xl border-transparent ${failed ? "text-red bg-red-soft" : skipped ? "text-muted-fg bg-surface-3" : "text-green bg-green-soft"}`}
                >
                  {skipped ? "no savings" : job.status}
                </Badge>
                {failed && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onRetry(job.id)}
                    disabled={retryPending}
                    aria-label={`Retry ${jobName(job)}`}
                    className="rounded-xl text-xs"
                  >
                    <RotateCcwIcon />
                    Retry
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => onDelete(job.id)}
                  disabled={deletePending}
                  aria-label="Remove from history"
                  className="text-muted-dim opacity-0 max-sm:opacity-100 transition-opacity hover:bg-surface-2 hover:text-text group-hover:opacity-100 focus:opacity-100 disabled:opacity-40"
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="w-3.5 h-3.5"
                  >
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </Button>
              </div>
            </div>
          );
        })}
        <Pagination
          page={page}
          pageCount={lastPage(total, QUEUE_PAGE_SIZE)}
          onPageChange={setPage}
          totalItems={total}
          itemLabel={filtered ? "matching" : "jobs"}
        />
      </div>
    </>
  );
}
