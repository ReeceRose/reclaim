import { Badge } from "@/components/ui/badge";
import type { CandidateState, MediaFile } from "@/lib/api";

export const STATE_OPTIONS: { value: CandidateState; label: string }[] = [
  { value: "candidate", label: "Candidate" },
  { value: "already_efficient", label: "Already efficient" },
  { value: "probe_failed", label: "Probe failed" },
  { value: "unknown_codec", label: "Unknown codec" },
  { value: "queued", label: "Queued" },
  { value: "completed", label: "Completed" },
  { value: "no_savings", label: "No savings" },
  { value: "missing", label: "Missing" },
];

/** isQueueable reports whether a file is eligible to be queued for encoding. */
export function isQueueable(file: MediaFile): boolean {
  return file.candidate_state === "candidate";
}

/** stateLabel resolves a candidate state to its human-readable label. */
export function stateLabel(state: CandidateState): string {
  return STATE_OPTIONS.find((o) => o.value === state)?.label ?? state;
}

const COMPACT_STATE_LABELS: Partial<Record<CandidateState, string>> = {
  already_efficient: "Efficient",
  probe_failed: "Failed",
  unknown_codec: "Unknown",
};

/** queueBlockReason explains, in a few words, why a file cannot be queued. */
export function queueBlockReason(file: MediaFile): string {
  switch (file.candidate_state) {
    case "already_efficient":
      return "Already HEVC/AV1";
    case "probe_failed":
      return "Probe failed";
    case "unknown_codec":
      return "Unknown codec";
    case "queued":
      return "Already queued";
    case "completed":
      return "Already completed";
    case "no_savings":
      return "Already tried: the encode was no smaller";
    case "missing":
      return "Missing from disk";
    default:
      return "";
  }
}

/**
 * StateBadge renders a candidate state as a colour-coded pill. `compact`
 * shortens the two-word labels for the fixed-width table column.
 */
export function StateBadge({
  state,
  compact = false,
}: {
  state: CandidateState;
  compact?: boolean;
}) {
  const cls =
    state === "candidate"
      ? "text-brand border-brand-line bg-brand-soft"
      : state === "already_efficient" || state === "completed"
        ? "text-green border-green-soft bg-green-soft"
        : state === "probe_failed"
          ? "text-red border-red/28 bg-red/9"
          : state === "queued"
            ? "text-sky border-sky/32 bg-sky/10"
            : "text-muted-fg border-line bg-surface-3";
  return (
    <Badge className={`text-xs rounded-lg font-semibold ${cls}`}>
      {(compact ? COMPACT_STATE_LABELS[state] : undefined) ?? stateLabel(state)}
    </Badge>
  );
}
