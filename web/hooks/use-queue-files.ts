"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, type CandidateSelection } from "@/lib/api";
import { apiErrorMessage } from "@/lib/query-errors";
import { invalidateJobs } from "@/lib/query-keys";
import { describeQueueResult } from "@/lib/queue";

export function useQueueFiles(onQueued?: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      selection,
      profileId,
    }: {
      selection: CandidateSelection;
      profileId: number | null;
    }) => api.createJobs(selection, profileId),
    onSuccess: (result) => {
      const { queued, title, description } = describeQueueResult(result);
      if (queued > 0) toast.success(title, { description });
      else toast.warning(title, { description });
      onQueued?.();
      void invalidateJobs(qc);
    },
    onError: (err) =>
      toast.error("Failed to queue", { description: apiErrorMessage(err) }),
  });
}
