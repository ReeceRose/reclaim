"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PauseIcon, PlayIcon, SkipForwardIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ApiError, api, type Settings } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

export function QueuePauseControl({
  settings,
}: {
  settings: Pick<
    Settings,
    "queue_paused" | "queue_resume_at" | "window_changes_at"
  >;
}) {
  const qc = useQueryClient();

  const mutation = useMutation({
    mutationFn: (action: "pause" | "skip" | "resume") =>
      action === "resume"
        ? api.resumeQueue()
        : api.pauseQueue(action === "skip"),
    onSuccess: (state, action) => {
      qc.setQueryData<Settings>(queryKeys.settings, (prev) =>
        prev ? { ...prev, ...state } : prev,
      );
      qc.invalidateQueries({ queryKey: queryKeys.settings });
      qc.invalidateQueries({ queryKey: queryKeys.jobs });
      toast.success(
        action === "resume"
          ? "Queue resumed"
          : action === "skip"
            ? "Skipping the next encode window"
            : "Queue paused",
      );
    },
    onError: (err) =>
      toast.error(
        err instanceof ApiError ? err.message : "Could not update the queue",
      ),
  });

  if (settings.queue_paused) {
    return (
      <Button
        variant="outline"
        size="sm"
        disabled={mutation.isPending}
        onClick={() => mutation.mutate("resume")}
      >
        <PlayIcon />
        Resume queue
      </Button>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={mutation.isPending}
        onClick={() => mutation.mutate("pause")}
        data-tooltip="Start no queued jobs until resumed. A running job finishes; forced jobs still run."
      >
        <PauseIcon />
        Pause
      </Button>
      {settings.window_changes_at != null && (
        <Button
          variant="outline"
          size="sm"
          disabled={mutation.isPending}
          onClick={() => mutation.mutate("skip")}
          data-tooltip="Start no queued jobs until the current or next encode window closes, then resume on its own."
        >
          <SkipForwardIcon />
          Skip next window
        </Button>
      )}
    </div>
  );
}
