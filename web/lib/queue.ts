import type {
  AppEvent,
  CreateJobsResult,
  MediaFile,
  TargetCodec,
} from "@/lib/api";
import { formatInt } from "@/lib/format";

const CONTAINERS_KEPT: Record<TargetCodec, readonly string[]> = {
  hevc: ["mkv", "mp4", "m4v", "mov", "ts", "m2ts"],
  av1: ["mkv", "mp4", "m4v", "webm"],
};

export function changesContainer(path: string, codec: TargetCodec): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  const ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
  return !CONTAINERS_KEPT[codec].includes(ext);
}

export interface QueueRisks {
  hardLinked: number;
  remuxed: number;
}

export function queueRisks(
  files: readonly Pick<MediaFile, "path" | "link_count">[],
  codec: TargetCodec,
): QueueRisks {
  return {
    hardLinked: files.filter((f) => f.link_count > 1).length,
    remuxed: files.filter((f) => changesContainer(f.path, codec)).length,
  };
}

export function summarizeReasons(reasons: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const r of reasons) counts.set(r, (counts.get(r) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([reason, n]) =>
      counts.size === 1 && n === reasons.length
        ? reason
        : `${formatInt(n)} ${reason}`,
    )
    .join(" · ");
}

export function describeQueueResult(
  result: Pick<CreateJobsResult, "queued" | "skipped">,
): { queued: number; title: string; description?: string } {
  const queued = result.queued.length;
  const skipped = result.skipped.length;
  return {
    queued,
    title:
      queued > 0
        ? `${formatInt(queued)} ${queued === 1 ? "job" : "jobs"} queued`
        : "Nothing was queued",
    description:
      skipped > 0
        ? `${formatInt(skipped)} skipped: ${summarizeReasons(result.skipped.map((s) => s.reason))}`
        : undefined,
  };
}

export function eventFileID(event: Pick<AppEvent, "metadata">): number | null {
  const id = event.metadata?.media_file_id ?? event.metadata?.file_id;
  return typeof id === "number" && id > 0 ? id : null;
}

export function lastPage(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}
