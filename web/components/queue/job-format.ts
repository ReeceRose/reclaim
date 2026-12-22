import type { Job } from "@/lib/api";
import { encodeSettingsLabel } from "@/lib/codec";
import { baseName, formatBytes, formatDurationCompact } from "@/lib/format";

// jobName renders the originating file name, falling back to the temp output
// path and finally a synthetic label if the media row was deleted.
export function jobName(job: Job): string {
  const path = job.source_path ?? job.output_path;
  return path ? baseName(path) : `File #${job.media_file_id}`;
}

export function jobSettingsLabel(job: Job): string {
  return encodeSettingsLabel(
    job.encode_codec,
    job.encode_crf ?? 26,
    job.encode_preset ?? "medium",
  );
}

export function formatSignedBytes(diffBytes: number): string {
  const sign = diffBytes > 0 ? "+" : diffBytes < 0 ? "-" : "";
  return `${sign}${formatBytes(Math.abs(diffBytes))}`;
}

export function formatSignedDuration(diffSeconds: number): string {
  const sign = diffSeconds > 0 ? "+" : diffSeconds < 0 ? "-" : "";
  return `${sign}${formatDurationCompact(Math.abs(diffSeconds))}`;
}

// sharePct renders part-of-whole as a whole-number percent, or an empty string
// when the whole is zero and the ratio would be meaningless.
export function sharePct(part: number, whole: number): string {
  if (whole <= 0) return "";
  return `${Math.round((part / whole) * 100)}%`;
}
