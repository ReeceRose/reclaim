"use client";

import { SquareIcon } from "lucide-react";
import Link from "next/link";
import { BROWSE_ROUTES } from "@/app/(app)/browse/browse";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Job } from "@/lib/api";
import { dirName, formatBytes, formatDurationCompact } from "@/lib/format";
import { jobName, jobSettingsLabel } from "./job-format";

export function RunningCard({
  job,
  livePercent,
  elapsed,
  onStop,
  stopPending,
}: {
  job: Job;
  livePercent: number;
  elapsed: number;
  onStop: () => void;
  stopPending: boolean;
}) {
  const remaining =
    livePercent >= 3
      ? Math.round((elapsed * (100 - livePercent)) / livePercent)
      : Math.max((job.estimated_duration_seconds ?? 0) - elapsed, 0);
  const predicted = job.predicted_savings_bytes ?? null;
  const expected =
    predicted != null ? job.original_size_bytes - predicted : null;

  return (
    <div
      className="border border-brand-line rounded-(--radius) p-5 mb-5"
      style={{
        background:
          "radial-gradient(120% 140% at 0% 0%, var(--brand-soft), transparent 50%), var(--surface)",
      }}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-1.5">
        <span className="flex items-center gap-1.5 text-xs font-bold tracking-widest uppercase text-brand">
          <span className="w-2 h-2 rounded-full bg-brand animate-pulse" />
          Encoding
        </span>
        <span className="text-muted-fg text-xs">{jobSettingsLabel(job)}</span>
        {job.forced && (
          <Badge
            className="text-xs rounded-3xl border-transparent text-brand bg-brand-soft shrink-0"
            data-tooltip="Started with Run now, so it ignores the encode window"
          >
            forced
          </Badge>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={onStop}
          disabled={stopPending}
          className="ml-auto rounded-xl text-xs text-red border-red/30 hover:bg-red-soft hover:text-red"
        >
          <SquareIcon />
          Stop encode
        </Button>
      </div>
      <Link
        href={BROWSE_ROUTES.FILE(job.media_file_id)}
        className="block group cursor-pointer"
      >
        <div className="font-semibold text-sm group-hover:text-brand transition-colors">
          {jobName(job)}
        </div>
        <div className="text-xs text-muted-dim font-mono mt-0.5 group-hover:text-brand transition-colors">
          {dirName(job.source_path ?? job.output_path ?? "")}
        </div>
      </Link>
      <div
        role="progressbar"
        aria-label={`Encoding ${jobName(job)}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={livePercent}
        className="h-3 bg-surface-2 rounded-lg overflow-hidden my-3 shadow-[inset_0_0_0_1px_var(--line)]"
      >
        <div
          className="h-full rounded-lg transition-[width] duration-400"
          style={{
            width: `${livePercent}%`,
            background: "linear-gradient(90deg, var(--brand), var(--brand-2))",
            boxShadow: "0 0 16px var(--brand-soft)",
          }}
        />
      </div>
      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-muted-fg">
        <span>
          {livePercent}%
          {elapsed > 0 && <> · {formatDurationCompact(elapsed)} elapsed</>}
          {remaining > 0 && (
            <> · ~{formatDurationCompact(remaining)} remaining</>
          )}
        </span>
        {job.original_size_bytes > 0 && (
          <span className="font-mono">
            {formatBytes(job.original_size_bytes)}
            {expected != null && expected > 0 && (
              <>
                {" → est. "}
                {formatBytes(expected)}
                <span className="text-green font-semibold">
                  {" "}
                  -{formatBytes(predicted ?? 0)}
                </span>
              </>
            )}
          </span>
        )}
      </div>
    </div>
  );
}
