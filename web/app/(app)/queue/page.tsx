"use client";

import {
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { PauseIcon } from "lucide-react";
import { Suspense, useState } from "react";
import { toast } from "sonner";
import {
  ALL_HISTORY,
  HISTORY_STATUS,
  QUEUE_QUERY_PARAMS,
  QUEUE_TAB,
} from "@/app/(app)/queue/queue";
import { HistoryList } from "@/components/queue/history-list";
import { jobName, sharePct } from "@/components/queue/job-format";
import {
  HistorySelectionBar,
  JobSelectionBar,
} from "@/components/queue/job-selection-bar";
import { QueuePauseControl } from "@/components/queue/queue-pause-control";
import { QueueSkeleton } from "@/components/queue/queue-skeletons";
import {
  ConfirmQueueAction,
  HistoryToolbar,
  QUEUE_SORT_OPTIONS,
  QueueToolbar,
} from "@/components/queue/queue-toolbar";
import { QueuedList } from "@/components/queue/queued-list";
import { RunningCard } from "@/components/queue/running-card";
import { SummaryStrip } from "@/components/queue/summary-strip";
import { TabButton } from "@/components/queue/tab-button";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useClockFormat } from "@/hooks/use-clock-format";
import { useIdSelection } from "@/hooks/use-id-selection";
import { useNow } from "@/hooks/use-now";
import { parseQueryEnum, useQueryParams } from "@/hooks/use-query-params";
import { useSearchQuery } from "@/hooks/use-search-query";
import {
  api,
  type HistorySelection,
  type Job,
  type JobFilter,
  type Profile,
  type QueuePosition,
  type QueueSelection,
  type QueueSortKey,
} from "@/lib/api";
import { targetCodecLabel } from "@/lib/codec";
import {
  codecFilterOptions,
  codecListOptions,
  libraryFilterOptions,
} from "@/lib/filter-options";
import {
  formatBytes,
  formatDurationCompact,
  formatInt,
  formatZoneDay,
  formatZoneName,
  queuePauseInfo,
  windowInfo,
} from "@/lib/format";
import { apiErrorMessage } from "@/lib/query-errors";
import { invalidateJobs, queryKeys } from "@/lib/query-keys";
import { summarizeReasons } from "@/lib/queue";

function QueueContent() {
  const now = useNow();
  const clockFormat = useClockFormat();
  const qc = useQueryClient();

  // Tab and page are written through one `set` call: useQueryParams reads the
  // live URL from a ref that only refreshes after a render, so two successive
  // single-key writes in the same handler would drop the first.
  const { get, set } = useQueryParams();
  const tab = parseQueryEnum(
    get(QUEUE_QUERY_PARAMS.TAB),
    [QUEUE_TAB.QUEUED, QUEUE_TAB.HISTORY] as const,
    QUEUE_TAB.QUEUED,
  );
  const page = Math.max(
    1,
    Number.parseInt(get(QUEUE_QUERY_PARAMS.PAGE) ?? "1", 10) || 1,
  );
  const setPage = (next: number) =>
    set({ [QUEUE_QUERY_PARAMS.PAGE]: next <= 1 ? null : String(next) });
  const selectTab = (next: string) =>
    set({
      [QUEUE_QUERY_PARAMS.TAB]: next === QUEUE_TAB.QUEUED ? null : next,
      [QUEUE_QUERY_PARAMS.PAGE]: null,
    });

  const {
    input: searchInput,
    setInput: setSearchInput,
    committed: search,
  } = useSearchQuery(QUEUE_QUERY_PARAMS.SEARCH, QUEUE_QUERY_PARAMS.PAGE);

  const library = get(QUEUE_QUERY_PARAMS.LIBRARY) ?? "";
  const codec = get(QUEUE_QUERY_PARAMS.CODEC) ?? "";
  const profileParam = get(QUEUE_QUERY_PARAMS.PROFILE) ?? "";
  const forced = get(QUEUE_QUERY_PARAMS.FORCED) === "true" ? "true" : "";
  const setFilterParam = (key: string, value: string) =>
    set({ [key]: value || null, [QUEUE_QUERY_PARAMS.PAGE]: null });
  const profileID = Number.parseInt(profileParam, 10) || undefined;
  const filter: JobFilter = {
    search: search || undefined,
    library_type: library || undefined,
    video_codec: codec || undefined,
    profile_id: profileID,
    forced: forced === "true" || undefined,
  };
  const filtered = Object.values(filter).some((v) => v !== undefined);

  const historyStatus = parseQueryEnum(
    get(QUEUE_QUERY_PARAMS.STATUS),
    ["", ...Object.values(HISTORY_STATUS)] as const,
    "",
  );
  const target = get(QUEUE_QUERY_PARAMS.TARGET) ?? "";
  const historyFilter: JobFilter = {
    search: search || undefined,
    library_type: library || undefined,
    video_codec: codec || undefined,
    encode_codec: target || undefined,
    profile_id: profileID,
  };
  const historyFiltered =
    historyStatus !== "" ||
    Object.values(historyFilter).some((v) => v !== undefined);

  const {
    selectedIds,
    setSelectedIds,
    toggle: toggleSelected,
    clear: clearSelection,
  } = useIdSelection();
  const selectionScope = JSON.stringify([
    tab,
    filter,
    historyFilter,
    historyStatus,
  ]);
  const [selectionScopeSeen, setSelectionScopeSeen] = useState(selectionScope);
  if (selectionScopeSeen !== selectionScope) {
    setSelectionScopeSeen(selectionScope);
    setSelectedIds(new Set());
  }
  const togglePage = (ids: number[]) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const all = ids.every((id) => next.has(id));
      for (const id of ids) {
        if (all) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  const selection: QueueSelection = { job_ids: [...selectedIds] };

  const { data: stats } = useQuery({
    queryKey: queryKeys.stats,
    queryFn: api.stats,
    staleTime: 30_000,
  });

  const [confirm, setConfirm] = useState<
    | { kind: "sort"; by: QueueSortKey }
    | { kind: "stop"; job: Job }
    | { kind: "cancel"; count: number; selection: QueueSelection }
    | null
  >(null);
  const [historyConfirm, setHistoryConfirm] = useState<{
    kind: "retry" | "dismiss";
    count: number;
    selection: HistorySelection;
  } | null>(null);
  const historyMatches: HistorySelection = {
    filter: historyFilter,
    status: historyStatus,
  };

  const { data: runningData } = useSuspenseQuery({
    queryKey: queryKeys.jobsRunning,
    queryFn: () => api.jobs({ status: "running" }),
  });

  // Same key as the shell's sidebar badge, so the queue totals ride along on a
  // request the app already makes on every page and both stay in step.
  const { data: queueSummary } = useQuery({
    queryKey: queryKeys.jobsQueuedCount,
    queryFn: () => api.jobs({ status: "queued", limit: 1 }),
  });

  const { data: historyCodecs } = useQuery({
    queryKey: queryKeys.jobsHistoryCodecs,
    queryFn: () =>
      api.jobs({
        status: ALL_HISTORY,
        limit: 1,
      }),
    enabled: tab === QUEUE_TAB.HISTORY,
    select: (d) => d.history_source_codecs ?? [],
  });

  const { data: failedSummary } = useQuery({
    queryKey: queryKeys.jobsHistoryFailed,
    queryFn: ({ signal }) =>
      api.jobs({ status: HISTORY_STATUS.FAILED, limit: 1 }, { signal }),
  });
  const failedCount = failedSummary?.total_count ?? 0;

  const { data: progressMap = {} } = useQuery<Record<number, number>>({
    queryKey: queryKeys.jobProgress,
    queryFn: () => ({}),
    staleTime: Infinity,
    gcTime: Infinity,
  });

  const { data: settingsData } = useSuspenseQuery({
    queryKey: queryKeys.settings,
    queryFn: api.settings,
    refetchInterval: 60_000,
  });

  const { data: profilesData } = useSuspenseQuery({
    queryKey: queryKeys.profiles,
    queryFn: api.profiles,
  });
  const profileByID = new Map<number, Profile>(
    (profilesData.items ?? []).map((p) => [p.id, p]),
  );

  const cancelMutation = useMutation({
    mutationFn: (id: number) => api.cancelJob(id),
    onSuccess: (_, id) => {
      toast.success("Job cancelled");
      setConfirm(null);
      setSelectedIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      void invalidateJobs(qc);
    },
    onError: (err) =>
      toast.error("Cancel failed", { description: apiErrorMessage(err) }),
  });

  const forceMutation = useMutation({
    mutationFn: (id: number) => api.forceJob(id),
    onSuccess: () => {
      toast.success("Queued to run outside the encode window");
      void invalidateJobs(qc);
    },
    onError: (err) =>
      toast.error("Force failed", { description: apiErrorMessage(err) }),
  });

  const moveMutation = useMutation({
    mutationFn: ({
      target,
      to,
    }: {
      target: QueueSelection;
      to: QueuePosition;
    }) => api.reorderJobs(target, to),
    onSuccess: ({ moved, position }) => {
      if (position === "top" || position === "bottom")
        toast.success(
          `Moved ${formatInt(moved)} ${moved === 1 ? "job" : "jobs"} to the ${position} of the queue`,
        );
      void invalidateJobs(qc);
    },
    onError: (err) =>
      toast.error("Reorder failed", { description: apiErrorMessage(err) }),
  });

  const sortMutation = useMutation({
    mutationFn: (by: QueueSortKey) =>
      api.sortQueue(by, filtered ? filter : undefined),
    onSuccess: ({ sorted, by }) => {
      const label = QUEUE_SORT_OPTIONS.find((o) => o.value === by)?.label;
      toast.success(
        `Sorted ${formatInt(sorted)} ${sorted === 1 ? "job" : "jobs"}${label ? ` · ${label}` : ""}`,
      );
      setConfirm(null);
      void invalidateJobs(qc);
    },
    onError: (err) =>
      toast.error("Sort failed", { description: apiErrorMessage(err) }),
  });

  const bulkForceMutation = useMutation({
    mutationFn: (target: QueueSelection) => api.forceJobs(target),
    onSuccess: ({ forced }) => {
      toast.success(
        forced > 0
          ? `${formatInt(forced)} ${forced === 1 ? "job" : "jobs"} queued to run outside the encode window`
          : "Every selected job was already set to run now",
      );
      void invalidateJobs(qc);
    },
    onError: (err) =>
      toast.error("Force failed", { description: apiErrorMessage(err) }),
  });

  const bulkCancelMutation = useMutation({
    mutationFn: (target: QueueSelection) => api.cancelJobs(target),
    onSuccess: ({ cancelled }) => {
      toast.success(
        `Cancelled ${formatInt(cancelled)} ${cancelled === 1 ? "job" : "jobs"}`,
      );
      setConfirm(null);
      clearSelection();
      void invalidateJobs(qc);
    },
    onError: (err) =>
      toast.error("Cancel failed", { description: apiErrorMessage(err) }),
  });

  const retryMutation = useMutation({
    mutationFn: (target: HistorySelection) => api.retryJobs(target),
    onSuccess: ({ queued, skipped }) => {
      const message =
        queued > 0
          ? `Queued ${formatInt(queued)} ${queued === 1 ? "file" : "files"} again`
          : "Nothing was queued";
      const description =
        skipped.length > 0
          ? `${formatInt(skipped.length)} skipped: ${summarizeReasons(skipped.map((s) => s.reason))}`
          : undefined;
      if (queued > 0) toast.success(message, { description });
      else toast.warning(message, { description });
      setHistoryConfirm(null);
      clearSelection();
      void invalidateJobs(qc);
    },
    onError: (err) =>
      toast.error("Retry failed", { description: apiErrorMessage(err) }),
  });

  const dismissMutation = useMutation({
    mutationFn: (target: HistorySelection) => api.dismissJobs(target),
    onSuccess: ({ dismissed }) => {
      toast.success(
        `Removed ${formatInt(dismissed)} ${dismissed === 1 ? "job" : "jobs"} from history`,
      );
      setHistoryConfirm(null);
      clearSelection();
      void invalidateJobs(qc);
    },
    onError: (err) =>
      toast.error("Remove failed", { description: apiErrorMessage(err) }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.deleteJob(id),
    onSuccess: () => {
      void invalidateJobs(qc);
    },
    onError: (err) =>
      toast.error("Delete failed", { description: apiErrorMessage(err) }),
  });

  const running = runningData.items ?? [];
  const runningJob = running[0] as Job | undefined;
  const livePercent = runningJob
    ? (progressMap[runningJob.id] ?? runningJob.progress_percent)
    : 0;
  const runningElapsed = runningJob?.started_at
    ? Math.max(Math.floor(now.getTime() / 1000) - runningJob.started_at, 0)
    : 0;

  const queuedCount = queueSummary?.total_count ?? 0;
  const queuedBytes = queueSummary?.queue_total_original_bytes ?? 0;
  const queuedSavings = queueSummary?.queue_total_predicted_savings_bytes ?? 0;
  const queuedSeconds = queueSummary?.queue_total_estimated_seconds ?? 0;
  const win = windowInfo(settingsData, now, clockFormat);
  const pause = queuePauseInfo(settingsData, now, clockFormat);
  const finishDay = queueSummary?.queue_estimated_finish_at
    ? formatZoneDay(
        new Date(queueSummary.queue_estimated_finish_at * 1000),
        now,
        settingsData.timezone,
      )
    : null;

  const isQueued = tab === QUEUE_TAB.QUEUED;

  const profileOptions = (profilesData.items ?? []).map((p) => ({
    value: String(p.id),
    label: p.name,
  }));
  const targetOptions = [
    ...new Set((profilesData.items ?? []).map((p) => p.codec)),
  ].map((c) => ({ value: c, label: targetCodecLabel(c) }));
  const sortOption =
    confirm?.kind === "sort"
      ? QUEUE_SORT_OPTIONS.find((o) => o.value === confirm.by)
      : undefined;
  const confirmCopy =
    confirm?.kind === "stop"
      ? {
          title: "Stop this encode?",
          description: `Progress on ${jobName(confirm.job)} is thrown away and the original file is left as it is. You can queue it again from Candidates.`,
          confirmLabel: "Stop encode",
          destructive: true,
        }
      : confirm?.kind === "cancel"
        ? {
            title: `Cancel ${formatInt(confirm.count)} queued ${confirm.count === 1 ? "job" : "jobs"}?`,
            description: `${"job_ids" in confirm.selection ? "The selected jobs are cancelled." : "Every queued job matching the current filters is cancelled."} The running job is left alone, and cancelled files can be queued again from Candidates.`,
            confirmLabel: "Cancel jobs",
            destructive: true,
          }
        : {
            title: `Sort ${filtered ? "matching jobs" : "the queue"} · ${sortOption?.label ?? ""}`,
            description: `${sortOption?.hint ?? ""} ${filtered ? "Only the matching jobs move, within the places they already hold." : "This replaces the current order, including any jobs you moved by hand."}`,
            confirmLabel: "Sort",
            destructive: false,
          };

  return (
    <>
      <PageHeader
        title="Queue & history"
        subtitle={`${running.length > 0 ? `${running.length} running · ` : ""}${formatInt(queuedCount)} queued · window ${win.label} ${formatZoneName(settingsData.timezone, now)}`}
      >
        <div className="sm:ml-auto flex flex-wrap items-center gap-2">
          <QueuePauseControl settings={settingsData} />
          <Badge
            variant="outline"
            className="gap-2 text-sm font-semibold px-3.5 py-2 rounded-xl border-line bg-surface"
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${win.open ? "bg-green" : "bg-muted-dim"}`}
              style={
                win.open
                  ? { boxShadow: "0 0 0 3px var(--green-soft)" }
                  : undefined
              }
            />
            Window {win.open ? "open" : "closed"} · {win.detail}
          </Badge>
          {pause && (
            <Badge
              variant="outline"
              className="gap-2 text-sm font-semibold px-3.5 py-2 rounded-xl text-gold border-gold/32 bg-gold/10"
            >
              <PauseIcon className="size-3.5" />
              {pause.label}
            </Badge>
          )}
        </div>
      </PageHeader>

      <div className="px-4 py-6 w-full pb-14 sm:px-7 sm:py-7">
        {runningJob && (
          <RunningCard
            job={runningJob}
            livePercent={livePercent}
            elapsed={runningElapsed}
            onStop={() => setConfirm({ kind: "stop", job: runningJob })}
            stopPending={cancelMutation.isPending}
          />
        )}

        <div className="inline-flex bg-surface border border-line rounded-xl p-1 gap-0.5 mb-5">
          <TabButton
            active={isQueued}
            count={queuedCount}
            onClick={() => selectTab(QUEUE_TAB.QUEUED)}
          >
            Queued
          </TabButton>
          <TabButton
            active={!isQueued}
            onClick={() => selectTab(QUEUE_TAB.HISTORY)}
          >
            History
            {failedCount > 0 && (
              <span className="text-xs font-bold text-red">
                {formatInt(failedCount)} failed
              </span>
            )}
          </TabButton>
        </div>

        {isQueued ? (
          <>
            {queuedCount > 0 && (
              <SummaryStrip
                items={[
                  { label: "In queue", value: formatInt(queuedCount) },
                  { label: "Current size", value: formatBytes(queuedBytes) },
                  {
                    label: "Estimated after",
                    value: formatBytes(
                      Math.max(queuedBytes - queuedSavings, 0),
                    ),
                  },
                  {
                    label: "Estimated savings",
                    value: `-${formatBytes(queuedSavings)}`,
                    tone: queuedSavings > 0 ? "text-green" : undefined,
                    sub:
                      sharePct(queuedSavings, queuedBytes) &&
                      `${sharePct(queuedSavings, queuedBytes)} of queued bytes`,
                  },
                  {
                    label: "Estimated time",
                    info: "A projection from past encodes on this instance, not a guarantee — real encode times vary with each file's content.",
                    value: formatDurationCompact(queuedSeconds),
                    sub:
                      running.length > 0
                        ? "includes the running job"
                        : undefined,
                  },
                  {
                    label: "Estimated finish",
                    info: "A projection from the estimated time and the encode window, not a guarantee — it shifts as encodes run faster or slower than predicted.",
                    value: finishDay?.day ?? "—",
                    sub: finishDay?.date,
                  },
                ]}
              />
            )}
            {queuedCount > 0 && (
              <QueueToolbar
                search={searchInput}
                onSearchChange={setSearchInput}
                library={library}
                libraryOptions={libraryFilterOptions(stats, {
                  excludeUnknown: true,
                })}
                onLibraryChange={(v) =>
                  setFilterParam(QUEUE_QUERY_PARAMS.LIBRARY, v)
                }
                codec={codec}
                codecOptions={codecFilterOptions(stats, {
                  excludeEfficient: true,
                  excludeUnknown: true,
                })}
                onCodecChange={(v) =>
                  setFilterParam(QUEUE_QUERY_PARAMS.CODEC, v)
                }
                profile={profileID ? String(profileID) : ""}
                profileOptions={profileOptions}
                onProfileChange={(v) =>
                  setFilterParam(QUEUE_QUERY_PARAMS.PROFILE, v)
                }
                forced={forced}
                onForcedChange={(v) =>
                  setFilterParam(QUEUE_QUERY_PARAMS.FORCED, v)
                }
                onSort={(by) => setConfirm({ kind: "sort", by })}
                sortDisabled={sortMutation.isPending}
                filtered={filtered}
              />
            )}
            <QueuedList
              page={page}
              setPage={setPage}
              filter={filter}
              filtered={filtered}
              queuedCount={queuedCount}
              profileByID={profileByID}
              selectedIds={selectedIds}
              onToggle={toggleSelected}
              onTogglePage={togglePage}
              onForce={(id) => forceMutation.mutate(id)}
              onCancel={(id) => cancelMutation.mutate(id)}
              onMove={(id, to) =>
                moveMutation.mutate({ target: { job_ids: [id] }, to })
              }
              onMoveMatches={(to) =>
                moveMutation.mutate({ target: { filter }, to })
              }
              onCancelMatches={(count) =>
                setConfirm({ kind: "cancel", count, selection: { filter } })
              }
              forcePending={forceMutation.isPending}
              cancelPending={
                cancelMutation.isPending || bulkCancelMutation.isPending
              }
              movePending={moveMutation.isPending}
            />
            {selectedIds.size > 0 && (
              <JobSelectionBar
                count={selectedIds.size}
                onClear={clearSelection}
                onMove={(to) => moveMutation.mutate({ target: selection, to })}
                onForce={() => bulkForceMutation.mutate(selection)}
                onCancel={() =>
                  setConfirm({
                    kind: "cancel",
                    count: selectedIds.size,
                    selection,
                  })
                }
                movePending={moveMutation.isPending}
                forcePending={bulkForceMutation.isPending}
                cancelPending={
                  cancelMutation.isPending || bulkCancelMutation.isPending
                }
              />
            )}
          </>
        ) : (
          <>
            <HistoryToolbar
              search={searchInput}
              onSearchChange={setSearchInput}
              status={historyStatus}
              onStatusChange={(v) =>
                setFilterParam(QUEUE_QUERY_PARAMS.STATUS, v)
              }
              library={library}
              libraryOptions={libraryFilterOptions(stats, {
                excludeUnknown: true,
              })}
              onLibraryChange={(v) =>
                setFilterParam(QUEUE_QUERY_PARAMS.LIBRARY, v)
              }
              codec={codec}
              codecOptions={codecListOptions(historyCodecs ?? [])}
              onCodecChange={(v) => setFilterParam(QUEUE_QUERY_PARAMS.CODEC, v)}
              target={target}
              targetOptions={targetOptions}
              onTargetChange={(v) =>
                setFilterParam(QUEUE_QUERY_PARAMS.TARGET, v)
              }
              profile={profileID ? String(profileID) : ""}
              profileOptions={profileOptions}
              onProfileChange={(v) =>
                setFilterParam(QUEUE_QUERY_PARAMS.PROFILE, v)
              }
            />
            <HistoryList
              page={page}
              setPage={setPage}
              filter={historyFilter}
              status={historyStatus}
              filtered={historyFiltered}
              selectedIds={selectedIds}
              onToggle={toggleSelected}
              onTogglePage={togglePage}
              onDelete={(id) => deleteMutation.mutate(id)}
              onRetry={(id) => retryMutation.mutate({ job_ids: [id] })}
              onRetryMatches={(count) =>
                setHistoryConfirm({
                  kind: "retry",
                  count,
                  selection: historyMatches,
                })
              }
              onDismissMatches={(count) =>
                setHistoryConfirm({
                  kind: "dismiss",
                  count,
                  selection: historyMatches,
                })
              }
              deletePending={
                deleteMutation.isPending || dismissMutation.isPending
              }
              retryPending={retryMutation.isPending}
            />
            {selectedIds.size > 0 && (
              <HistorySelectionBar
                count={selectedIds.size}
                onClear={clearSelection}
                onRetry={() =>
                  retryMutation.mutate({ job_ids: [...selectedIds] })
                }
                onDismiss={() =>
                  setHistoryConfirm({
                    kind: "dismiss",
                    count: selectedIds.size,
                    selection: { job_ids: [...selectedIds] },
                  })
                }
                retryPending={retryMutation.isPending}
                dismissPending={dismissMutation.isPending}
              />
            )}
            <ConfirmQueueAction
              open={historyConfirm !== null}
              onOpenChange={(open) => !open && setHistoryConfirm(null)}
              title={
                historyConfirm?.kind === "retry"
                  ? `Retry ${formatInt(historyConfirm.count)} failed ${historyConfirm.count === 1 ? "job" : "jobs"}?`
                  : `Remove ${formatInt(historyConfirm?.count ?? 0)} ${historyConfirm?.count === 1 ? "job" : "jobs"} from history?`
              }
              description={
                historyConfirm?.kind === "retry"
                  ? "Each file is queued again on the profile it failed on, at the back of the queue. The failures leave history; they stay in the event log."
                  : "They leave this list but still count toward learned savings and encode-time estimates. The files themselves are untouched."
              }
              confirmLabel={
                historyConfirm?.kind === "retry" ? "Retry" : "Remove"
              }
              destructive={historyConfirm?.kind === "dismiss"}
              pending={retryMutation.isPending || dismissMutation.isPending}
              onConfirm={() => {
                if (!historyConfirm) return;
                if (historyConfirm.kind === "retry")
                  retryMutation.mutate(historyConfirm.selection);
                else dismissMutation.mutate(historyConfirm.selection);
              }}
            />
          </>
        )}

        <ConfirmQueueAction
          open={confirm !== null}
          onOpenChange={(open) => !open && setConfirm(null)}
          {...confirmCopy}
          pending={
            sortMutation.isPending ||
            bulkCancelMutation.isPending ||
            cancelMutation.isPending
          }
          onConfirm={() => {
            if (confirm?.kind === "cancel")
              bulkCancelMutation.mutate(confirm.selection);
            else if (confirm?.kind === "stop")
              cancelMutation.mutate(confirm.job.id);
            else if (confirm?.kind === "sort") sortMutation.mutate(confirm.by);
          }}
        />
      </div>
    </>
  );
}

export default function Page() {
  return (
    <div className="flex flex-col min-w-0">
      <Suspense
        fallback={
          <>
            <PageHeader
              title="Queue & history"
              subtitle={<Skeleton className="h-3 w-40 mt-1.5" />}
            />
            <QueueSkeleton />
          </>
        }
      >
        <QueueContent />
      </Suspense>
    </div>
  );
}
