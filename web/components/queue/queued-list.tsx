"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowDownToLineIcon, ArrowUpToLineIcon } from "lucide-react";
import Link from "next/link";
import { BROWSE_ROUTES } from "@/app/(app)/browse/browse";
import { QUEUE_PAGE_SIZE } from "@/app/(app)/queue/queue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination } from "@/components/ui/pagination";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useClampPage } from "@/hooks/use-clamp-page";
import type { IdToggleHandler } from "@/hooks/use-id-selection";
import {
  api,
  type Job,
  type JobFilter,
  type JobsListResult,
  type Profile,
  type QueuePosition,
} from "@/lib/api";
import { targetCodecLabel } from "@/lib/codec";
import { formatBytes, formatDurationCompact, formatInt } from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";
import { lastPage } from "@/lib/queue";
import { cn } from "@/lib/utils";
import { jobName, jobSettingsLabel, sharePct } from "./job-format";
import { QUEUE_MOVES } from "./job-selection-bar";
import { NoMatches } from "./no-matches";
import { JobRowSkeleton } from "./queue-skeletons";

function estimateTooltip(job: Job, profileName?: string): string | undefined {
  if (job.estimate_source === "learned_profile") return undefined;
  const preset = job.encode_preset ?? "medium";
  const crf = job.encode_crf ?? 26;
  const n = job.estimate_sample_count;
  switch (job.estimate_source) {
    case "learned_preset_crf":
      return `Based on ${n} jobs at ${preset}/CRF ${crf}`;
    case "learned_preset":
      return `Based on ${n} jobs at preset ${preset}`;
    case "learned_global":
      return `Based on ${n} completed ${targetCodecLabel(job.encode_codec)} jobs on this instance`;
    case "seed":
      return profileName
        ? `Conservative estimate for ${preset}/CRF ${crf} — ${profileName} has no encode history yet`
        : `Conservative estimate for ${preset}/CRF ${crf} until enough jobs complete`;
    default:
      return undefined;
  }
}

// QueuedStats is the metric line under a queued job: what the file weighs now,
// what the queue-time prediction expects it to weigh after, and how long that
// is expected to take.
function QueuedStats({ job, profileName }: { job: Job; profileName?: string }) {
  const predicted = job.predicted_savings_bytes ?? null;
  const expected =
    predicted != null ? job.original_size_bytes - predicted : null;
  const est = job.estimated_duration_seconds;
  const tip = estimateTooltip(job, profileName);

  const time =
    est && est > 0 ? (
      <span className="inline-flex items-center gap-1.5">
        ~{formatDurationCompact(est)}
        {job.estimate_source === "seed" && (
          <Badge className="text-xs font-bold tracking-widest text-brand bg-brand-soft border-brand-line rounded-md uppercase">
            estimate
          </Badge>
        )}
      </span>
    ) : null;

  return (
    <div className="flex items-center gap-x-2 gap-y-0.5 mt-1 flex-wrap text-xs font-mono text-muted-dim">
      <span className="text-muted-fg">
        {formatBytes(job.original_size_bytes)}
        {expected != null && expected > 0 && (
          <>
            {" → "}
            {formatBytes(expected)}
          </>
        )}
      </span>
      {predicted != null && predicted > 0 && (
        <>
          <span aria-hidden="true">·</span>
          <span className="text-green font-semibold">
            -{formatBytes(predicted)}
            {sharePct(predicted, job.original_size_bytes) &&
              ` (${sharePct(predicted, job.original_size_bytes)})`}
          </span>
        </>
      )}
      {time && (
        <>
          <span aria-hidden="true">·</span>
          {tip ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="cursor-help">{time}</span>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="max-w-xs text-xs">
                {tip}
              </TooltipContent>
            </Tooltip>
          ) : (
            time
          )}
        </>
      )}
      <span aria-hidden="true">·</span>
      <span>{jobSettingsLabel(job)}</span>
    </div>
  );
}

function MatchSummary({
  total,
  summary,
}: {
  total: number;
  summary: JobsListResult["filtered_queue"];
}) {
  const savings = summary?.predicted_savings_bytes ?? 0;
  const size = summary?.original_size_bytes ?? 0;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <span className="font-semibold text-text">
        {formatInt(total)} matching {total === 1 ? "job" : "jobs"}
      </span>
      {summary && size > 0 && (
        <>
          <span aria-hidden="true">·</span>
          <span className="font-mono">
            {formatBytes(size)} → {formatBytes(Math.max(size - savings, 0))}
          </span>
          {savings > 0 && (
            <span className="font-mono text-green font-semibold">
              -{formatBytes(savings)}
            </span>
          )}
        </>
      )}
      {summary && summary.estimated_seconds > 0 && (
        <>
          <span aria-hidden="true">·</span>
          <span className="font-mono">
            ~{formatDurationCompact(summary.estimated_seconds)}
          </span>
        </>
      )}
    </span>
  );
}

export function QueuedList({
  page,
  setPage,
  filter,
  filtered,
  queuedCount,
  profileByID,
  selectedIds,
  onToggle,
  onTogglePage,
  onForce,
  onCancel,
  onMove,
  onMoveMatches,
  onCancelMatches,
  forcePending,
  cancelPending,
  movePending,
}: {
  page: number;
  setPage: (page: number) => void;
  filter: JobFilter;
  filtered: boolean;
  queuedCount: number;
  profileByID: Map<number, Profile>;
  selectedIds: ReadonlySet<number>;
  onToggle: IdToggleHandler;
  onTogglePage: (ids: number[]) => void;
  onForce: (id: number) => void;
  onCancel: (id: number) => void;
  onMove: (id: number, to: QueuePosition) => void;
  onMoveMatches: (to: QueuePosition) => void;
  onCancelMatches: (count: number) => void;
  forcePending: boolean;
  cancelPending: boolean;
  movePending: boolean;
}) {
  const { data, isPlaceholderData } = useQuery<JobsListResult>({
    queryKey: queryKeys.jobsQueued(filter, page),
    queryFn: ({ signal }) =>
      api.jobs(
        {
          ...filter,
          status: "queued",
          order: "queue",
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

  if (jobs.length === 0) {
    if (filtered)
      return (
        <NoMatches description="Nothing in the queue matches these filters." />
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
            <polygon points="5 3 19 12 5 21 5 3" />
          </svg>
        }
        title="Queue is empty"
        description={
          <>
            Jobs run inside your encode window.{" "}
            <Link href="/candidates" className="text-brand hover:underline">
              Browse candidates
            </Link>{" "}
            to select files.
          </>
        }
      />
    );
  }

  const pageIds = jobs.map((j) => j.id);
  const pageSelected = pageIds.filter((id) => selectedIds.has(id)).length;

  return (
    <div className={cn(isPlaceholderData && "opacity-60 transition-opacity")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-3 min-h-8 text-xs text-muted-fg">
        <label
          htmlFor="queue-select-page"
          className="flex items-center gap-2.5 pl-4 cursor-pointer select-none"
        >
          <Checkbox
            id="queue-select-page"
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
          {!filtered && "Select page"}
        </label>
        {filtered && (
          <>
            <MatchSummary total={total} summary={data.filtered_queue} />
            <div className="flex flex-wrap gap-2 ml-auto">
              <Button
                size="sm"
                variant="outline"
                onClick={() => onMoveMatches("top")}
                disabled={movePending}
                className="rounded-xl text-xs"
              >
                <ArrowUpToLineIcon />
                Move all to top
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => onMoveMatches("bottom")}
                disabled={movePending}
                className="rounded-xl text-xs"
              >
                <ArrowDownToLineIcon />
                Move all to bottom
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => onCancelMatches(total)}
                disabled={cancelPending}
                className="rounded-xl text-xs text-red border-red/30 hover:bg-red-soft hover:text-red"
              >
                Cancel all
              </Button>
            </div>
          </>
        )}
      </div>
      {jobs.map((job, index) => (
        <div
          key={job.id}
          className={cn(
            "flex flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-3.5 border rounded-xl bg-surface mb-2.5",
            selectedIds.has(job.id) ? "border-brand-line" : "border-line",
          )}
        >
          <Checkbox
            checked={selectedIds.has(job.id)}
            onClick={(e) => onToggle(job.id, index, e.shiftKey, pageIds)}
            aria-label={`Select ${jobName(job)}`}
            className="size-4 rounded-md shrink-0"
          />
          <div className="w-7 h-7 rounded-lg bg-surface-3 text-muted-fg grid place-items-center font-bold text-sm shrink-0 tnum">
            {job.queue_position}
          </div>
          <Link
            href={BROWSE_ROUTES.FILE(job.media_file_id)}
            className="block flex-1 min-w-0 hover:opacity-80 transition-opacity cursor-pointer"
          >
            <div className="font-semibold text-sm truncate">{jobName(job)}</div>
            <QueuedStats
              job={job}
              profileName={profileByID.get(job.profile_id)?.name}
            />
          </Link>
          {job.forced ? (
            <Badge className="text-xs rounded-3xl border-transparent text-brand bg-brand-soft shrink-0">
              forced
            </Badge>
          ) : (
            <Badge
              variant="secondary"
              className="text-xs rounded-3xl text-muted-fg shrink-0"
            >
              queued
            </Badge>
          )}
          <div className="flex gap-2 basis-full justify-end sm:basis-auto sm:ml-0">
            <div className="flex">
              {QUEUE_MOVES.map((m) => (
                <Button
                  key={m.to}
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => onMove(job.id, m.to)}
                  disabled={
                    movePending ||
                    (m.to === "top" || m.to === "up"
                      ? job.queue_position === 1
                      : job.queue_position === queuedCount)
                  }
                  aria-label={m.label}
                  data-tooltip={m.label}
                  className="text-muted-fg hover:bg-surface-2 hover:text-text"
                >
                  {m.icon}
                </Button>
              ))}
            </div>
            {!job.forced && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onForce(job.id)}
                disabled={forcePending}
                className="rounded-xl text-xs"
                data-tooltip="Run now, bypassing the encode window"
              >
                Run now
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => onCancel(job.id)}
              disabled={cancelPending}
              className="rounded-xl text-red border-red/30 hover:bg-red-soft hover:text-red"
            >
              Cancel
            </Button>
          </div>
        </div>
      ))}
      <Pagination
        page={page}
        pageCount={lastPage(total, QUEUE_PAGE_SIZE)}
        onPageChange={setPage}
        totalItems={total}
        itemLabel={filtered ? "matching" : "queued"}
      />
    </div>
  );
}
