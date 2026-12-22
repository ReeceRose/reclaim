"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { QueueConfirmDialog } from "@/components/media/queue-confirm-dialog";
import { Button } from "@/components/ui/button";
import { useQueueFiles } from "@/hooks/use-queue-files";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

export function QueueSeriesButton({
  series,
  season,
  eligibleCount,
  savings,
  label,
}: {
  series: string;
  season?: number;
  eligibleCount: number;
  savings: number;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const queueMutation = useQueueFiles();
  const { data } = useQuery({
    queryKey: queryKeys.profiles,
    queryFn: api.profiles,
    staleTime: 60_000,
  });

  if (eligibleCount === 0) return null;

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => setOpen(true)}
        className="h-7 text-xs"
      >
        {label}
      </Button>
      <QueueConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        selectedFiles={[]}
        count={eligibleCount}
        totalSavings={savings}
        profiles={data?.items ?? []}
        subtitle={
          season == null
            ? `Every episode of ${series} that can be re-encoded.`
            : `Every episode of ${series} season ${season} that can be re-encoded.`
        }
        onConfirm={(profileId) =>
          queueMutation.mutateAsync({
            selection: { filter: { series, season } },
            profileId,
          })
        }
      />
    </>
  );
}
