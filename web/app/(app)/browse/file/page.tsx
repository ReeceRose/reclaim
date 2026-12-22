"use client";

import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { Suspense, useState } from "react";
import { toast } from "sonner";
import { BROWSE_ROUTES } from "@/app/(app)/browse/browse";
import { EditPosterDialog } from "@/components/browse/edit-poster-dialog";
import { StateBadge } from "@/components/media/candidate-state";
import { QueueConfirmDialog } from "@/components/media/queue-confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DetailRow, DetailSection } from "@/components/ui/detail";
import { Skeleton } from "@/components/ui/skeleton";
import { useQueryParams } from "@/hooks/use-query-params";
import { useQueueFiles } from "@/hooks/use-queue-files";
import { api, type MediaFile, tmdbImageURL } from "@/lib/api";
import {
  baseName,
  formatBytes,
  formatDuration,
  relativeTime,
  resolutionLabel,
} from "@/lib/format";
import { apiErrorMessage } from "@/lib/query-errors";
import { invalidateMedia, queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";

function goBack(router: ReturnType<typeof useRouter>) {
  if (window.history.length > 1) {
    router.back();
  } else {
    router.push(BROWSE_ROUTES.ROOT());
  }
}

function candidateStateReason(file: MediaFile): string | null {
  switch (file.candidate_state) {
    case "already_efficient":
      return "This file is already in an efficient codec (HEVC or AV1), so Reclaim does not re-encode it — another pass would cost quality for little or no space.";
    case "probe_failed":
      return "ffprobe could not read this file successfully. Fix the source file or rescan after the probe issue is resolved.";
    case "unknown_codec":
      return "Reclaim could not identify a source video codec for this file.";
    case "queued":
      return "This file already has an active encode job.";
    case "completed":
      return "This file has already completed an encode job.";
    case "no_savings":
      return "Reclaim already encoded this file and the result was no smaller, so the original was kept. A higher CRF, a slower preset, or a different codec may still save space.";
    case "missing":
      return "This file was seen before, but is currently missing from disk or outside the configured library roots.";
    default:
      return null;
  }
}

function FilePageContent() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { get } = useQueryParams();
  const idRaw = get("id");
  const id = idRaw ? Number(idRaw) : null;

  const [refreshing, setRefreshing] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);

  const {
    data: file,
    isLoading,
    isError,
  } = useQuery({
    queryKey: queryKeys.file(id),
    // biome-ignore lint/style/noNonNullAssertion: query only runs when `enabled` confirms id is a valid number
    queryFn: ({ signal }) => api.file(id!, { signal }),
    enabled: id !== null && !Number.isNaN(id),
  });

  const { data: profilesData } = useQuery({
    queryKey: queryKeys.profiles,
    queryFn: api.profiles,
    staleTime: 60_000,
  });
  const profiles = profilesData?.items ?? [];

  const { data: fileJobs } = useQuery({
    queryKey: queryKeys.jobsForFile(id),
    queryFn: ({ signal }) =>
      api.jobs(
        // biome-ignore lint/style/noNonNullAssertion: query only runs when `enabled` confirms id is a valid number
        { media_file_id: id!, order: "recent", limit: 10 },
        { signal },
      ),
    enabled: id !== null && !Number.isNaN(id),
  });
  const jobs = fileJobs?.items ?? [];
  const activeJob = jobs.find((j) => j.status === "queued");
  const lastFinished = jobs.find((j) => j.completed_at != null);
  const lastFailure =
    lastFinished?.status === "failed" && file?.candidate_state !== "queued"
      ? lastFinished
      : undefined;

  const queueMutation = useQueueFiles();

  const forceMutation = useMutation({
    mutationFn: (jobId: number) => api.forceJob(jobId),
    onSuccess: () => {
      toast.success("Queued to run outside the encode window");
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobs });
    },
    onError: (err) =>
      toast.error("Force failed", { description: apiErrorMessage(err) }),
  });

  const rescanMutationKey = ["rescan-files", id] as const;
  const rescanMutation = useMutation({
    mutationKey: rescanMutationKey,
    // biome-ignore lint/style/noNonNullAssertion: mutation is only triggered from UI gated on a valid id
    mutationFn: () => api.rescanFiles([id!]),
    onSuccess: () => {
      toast.success("File rescanned");
      void invalidateMedia(queryClient);
    },
    onError: (err) =>
      toast.error("Rescan failed", { description: apiErrorMessage(err) }),
  });
  const isRescanning = useIsMutating({ mutationKey: rescanMutationKey }) > 0;

  if (!id || Number.isNaN(id)) {
    return (
      <div className="flex flex-col items-center justify-center h-full py-32 text-center">
        <div className="text-sm font-semibold text-text">No file selected</div>
        <button
          type="button"
          onClick={() => goBack(router)}
          className="text-sm text-brand hover:underline mt-3 cursor-pointer"
        >
          ← Back
        </button>
      </div>
    );
  }

  if (isLoading) return <FileSkeleton />;

  if (isError || !file) {
    return (
      <div className="flex flex-col items-center justify-center h-full py-32 text-center">
        <div className="text-sm font-semibold text-text">File not found</div>
        <div className="text-xs text-muted-dim mt-2 mb-5">
          This file could not be found in the library.
        </div>
        <button
          type="button"
          onClick={() => goBack(router)}
          className="text-sm text-brand hover:underline cursor-pointer"
        >
          ← Back
        </button>
      </div>
    );
  }

  const displayTitle = baseName(file.path).replace(/\.[^/.]+$/, "");
  const posterURL = tmdbImageURL(file.poster_path, "w342");
  const backdropURL = tmdbImageURL(file.backdrop_path, "w1280");
  const genres = file.genres?.length ? file.genres : null;
  const isTV = file.library_type === "tv";
  const mediaType: "tv" | "movie" = isTV ? "tv" : "movie";
  const metadataKey = file.metadata_key;
  const notCandidateReason = candidateStateReason(file);

  const resolution =
    file.width && file.height
      ? `${file.width}×${file.height} (${resolutionLabel(file.width, file.height)})`
      : resolutionLabel(file.width, file.height);

  const audioChannels =
    file.audio_channels != null
      ? file.audio_channels === 1
        ? "Mono"
        : file.audio_channels === 2
          ? "Stereo"
          : `${file.audio_channels} ch`
      : null;

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await api.refreshMetadata(metadataKey, mediaType);
      await invalidateMedia(queryClient);
    } catch (err) {
      toast.error("Metadata refresh failed", {
        description: apiErrorMessage(err),
      });
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="flex flex-col min-w-0 h-screen overflow-hidden max-sm:h-full">
      <div className="relative px-4 py-4 border-b border-line shrink-0 sm:px-7 overflow-hidden">
        {backdropURL && (
          <div
            className="absolute inset-0"
            style={{
              backgroundImage: `url(${backdropURL})`,
              backgroundSize: "cover",
              backgroundPosition: "center 25%",
              filter: "blur(3px) brightness(0.28)",
              transform: "scale(1.06)",
            }}
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background: backdropURL
              ? "rgba(10,10,10,.55)"
              : "rgba(22,22,22,.82)",
            backdropFilter: "blur(10px)",
          }}
        />

        <div className="relative">
          <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
            <button
              type="button"
              onClick={() => goBack(router)}
              className="inline-flex items-center gap-1 text-xs text-muted-dim hover:text-text transition-colors cursor-pointer"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                className="w-3 h-3"
              >
                <path d="M19 12H5M12 5l-7 7 7 7" />
              </svg>
              Back
            </button>

            <div className="flex items-center gap-2 flex-wrap">
              {(file.candidate_state === "candidate" ||
                file.candidate_state === "no_savings") && (
                <Button
                  size="sm"
                  onClick={() => setQueueOpen(true)}
                  className="h-7 text-xs gap-1.5"
                  style={{
                    background: "var(--brand-gradient)",
                    boxShadow: "0 4px 14px var(--brand-soft)",
                  }}
                >
                  {file.candidate_state === "no_savings"
                    ? "Queue again"
                    : "Queue"}
                </Button>
              )}
              {file.candidate_state === "queued" &&
                activeJob &&
                !activeJob.forced && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => forceMutation.mutate(activeJob.id)}
                    disabled={forceMutation.isPending}
                    className="h-7 text-xs"
                    data-tooltip="Run now, bypassing the encode window"
                  >
                    {forceMutation.isPending ? "Forcing…" : "Run now"}
                  </Button>
                )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => rescanMutation.mutate()}
                disabled={isRescanning}
                className="h-7 text-xs text-muted-fg hover:text-text gap-1.5"
                data-tooltip="Re-probe this file with ffprobe"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  className={cn("w-3.5 h-3.5", isRescanning && "animate-spin")}
                >
                  <circle cx="11" cy="11" r="8" />
                  <path d="m21 21-4.3-4.3" />
                </svg>
                {isRescanning ? "Rescanning…" : "Rescan"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void handleRefresh()}
                disabled={refreshing || !metadataKey}
                className="h-7 text-xs text-muted-fg hover:text-text gap-1.5"
                data-tooltip="Re-fetch poster, title, and year from TMDB"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  className={cn("w-3.5 h-3.5", refreshing && "animate-spin")}
                >
                  <path d="M1 4v6h6M23 20v-6h-6" />
                  <path d="M20.49 9A9 9 0 0 0 5.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 0 1 3.51 15" />
                </svg>
                {refreshing ? "Refreshing…" : "Refresh metadata"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setEditOpen(true)}
                disabled={!metadataKey}
                className="h-7 text-xs text-muted-fg hover:text-text gap-1.5"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  className="w-3.5 h-3.5"
                >
                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                  <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                </svg>
                Edit Poster
              </Button>
            </div>
          </div>

          <div className="flex items-start gap-4">
            {posterURL && (
              <Image
                src={posterURL}
                alt={displayTitle}
                width={64}
                height={96}
                className="w-16 h-auto rounded-lg shrink-0 shadow-lg hidden sm:block"
              />
            )}

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <Badge
                  className={`text-xs rounded-md font-semibold ${
                    isTV
                      ? "text-sky border-sky/32 bg-sky/10"
                      : "text-violet border-violet/30 bg-violet/10"
                  }`}
                >
                  {isTV ? "TV" : "Movie"}
                </Badge>
                {file.candidate_state !== "candidate" && (
                  <StateBadge state={file.candidate_state} />
                )}
                {file.release_year != null && (
                  <span className="text-xs text-muted-dim">
                    {file.release_year}
                  </span>
                )}
                {file.vote_average != null && file.vote_average > 0 && (
                  <span className="text-xs text-muted-dim">
                    ★ {file.vote_average.toFixed(1)}
                  </span>
                )}
                {file.runtime_mins != null && (
                  <span className="text-xs text-muted-dim">
                    {file.runtime_mins} min
                  </span>
                )}
              </div>

              <h1 className="text-2xl font-bold tracking-tight leading-tight mb-1">
                {displayTitle}
              </h1>

              {file.tagline && (
                <p className="text-sm text-muted-fg italic mb-1">
                  {file.tagline}
                </p>
              )}

              {genres && (
                <div className="flex items-center gap-1 flex-wrap mb-1">
                  {genres.map((g, i) => (
                    <span key={g} className="text-xs text-muted-dim">
                      {g}
                      {i < genres.length - 1 ? " ·" : ""}
                    </span>
                  ))}
                </div>
              )}

              {file.overview && (
                <p className="text-xs text-muted-fg leading-relaxed line-clamp-2 mb-2">
                  {file.overview}
                </p>
              )}

              <div className="flex items-center gap-1.5 flex-wrap text-xs text-muted-fg">
                <span className="font-mono">
                  {formatBytes(file.size_bytes)}
                </span>
                {file.candidate_state === "candidate" &&
                  file.predicted_savings_bytes > 0 && (
                    <>
                      <span className="text-muted-dim">·</span>
                      <span className="text-brand font-semibold">
                        -{formatBytes(file.predicted_savings_bytes)} recoverable
                      </span>
                    </>
                  )}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto px-4 pt-5 pb-8 sm:px-7">
        <div>
          {notCandidateReason && (
            <div
              className="mb-5 rounded-xl border border-line px-3 py-3"
              style={{ background: "var(--surface-2)" }}
            >
              <div className="text-xs uppercase tracking-wider text-muted-fg">
                Why not a candidate?
              </div>
              <div className="text-sm text-muted-fg mt-1 leading-relaxed">
                {notCandidateReason}
              </div>
            </div>
          )}

          {lastFailure && (
            <div className="mb-5 rounded-xl border border-red/35 bg-red/9 px-3 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs uppercase tracking-wider text-red">
                  Last encode failed · {relativeTime(lastFailure.completed_at)}
                </div>
                {file.candidate_state === "candidate" && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setQueueOpen(true)}
                    className="h-7 text-xs"
                  >
                    Try again
                  </Button>
                )}
              </div>
              {lastFailure.error_summary && (
                <div className="text-sm text-text mt-1 leading-relaxed">
                  {lastFailure.error_summary}
                </div>
              )}
              <div className="text-xs font-mono text-muted-fg mt-1 wrap-anywhere">
                {lastFailure.error_message ?? "No further detail was recorded."}
              </div>
            </div>
          )}

          {file.link_count > 1 && (
            <div className="mb-5 rounded-xl border border-gold/30 bg-gold/10 px-3 py-3 text-sm text-muted-fg">
              This file has {file.link_count} hard links. Re-encoding it frees
              no space until the other copies are deleted.
            </div>
          )}

          <DetailSection title="Video">
            <DetailRow label="Codec" value={file.video_codec} mono />
            <DetailRow label="Profile" value={file.video_codec_profile} mono />
            <DetailRow label="Resolution" value={resolution} />
            <DetailRow
              label="Bitrate"
              value={
                file.bitrate_kbps != null
                  ? `${file.bitrate_kbps.toLocaleString()} kbps`
                  : null
              }
              mono
            />
            <DetailRow
              label="Duration"
              value={formatDuration(file.duration_seconds)}
            />
          </DetailSection>

          <DetailSection title="Audio">
            <DetailRow label="Codec" value={file.audio_codec} mono />
            <DetailRow label="Channels" value={audioChannels} />
          </DetailSection>

          <DetailSection title="Container">
            <DetailRow label="Format" value={file.container_format} mono />
          </DetailSection>

          <DetailSection title="File">
            <DetailRow label="Modified" value={relativeTime(file.mtime)} />
            <DetailRow
              label="Last probed"
              value={relativeTime(file.last_probed_at)}
            />
            {file.probe_error && (
              <div className="py-2 border-b border-line-soft last:border-b-0">
                <div className="text-xs text-muted-fg mb-1">Probe error</div>
                <div className="text-xs text-red font-mono break-all">
                  {file.probe_error}
                </div>
              </div>
            )}
          </DetailSection>

          <div
            className="mt-4 rounded-xl border border-line px-3 py-3"
            style={{ background: "var(--bg)" }}
          >
            <div className="text-xs uppercase tracking-wider text-muted-dim mb-1">
              Path
            </div>
            <div className="text-xs font-mono text-muted-fg break-all leading-relaxed">
              {file.path}
            </div>
          </div>
        </div>
      </div>

      <EditPosterDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        key={metadataKey}
        metadataKey={metadataKey}
        mediaType={mediaType}
        currentPosterPath={file.poster_path}
        currentBackdropPath={file.backdrop_path}
        onSaved={() => void invalidateMedia(queryClient)}
      />

      <QueueConfirmDialog
        open={queueOpen}
        onClose={() => setQueueOpen(false)}
        selectedFiles={[file]}
        profiles={profiles}
        subtitle="Review the file. Nothing runs until you confirm."
        onConfirm={(profileId) =>
          queueMutation.mutateAsync({
            selection: { file_ids: [file.id] },
            profileId,
          })
        }
      />
    </div>
  );
}

function FileSkeleton() {
  return (
    <div className="flex flex-col min-w-0">
      <div className="px-4 py-4 border-b border-line sm:px-7">
        <Skeleton className="h-3 w-16 mb-4" />
        <Skeleton className="h-8 w-64 mb-3" />
        <Skeleton className="h-3 w-48 mb-5" />
      </div>
      <div className="px-4 pt-5 pb-8 sm:px-7">
        <div className="max-w-2xl">
          <Skeleton className="h-20 w-full rounded-xl mb-5" />
          <Skeleton className="h-14 w-full rounded-xl mb-5" />
          <Skeleton className="h-20 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<FileSkeleton />}>
      <FilePageContent />
    </Suspense>
  );
}
