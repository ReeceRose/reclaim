"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import { type AppEvent, type ScanProgress, wsURL } from "@/lib/api";
import {
  invalidateAfterReconnect,
  invalidateJobs,
  invalidateMedia,
  invalidateMissingFiles,
  queryKeys,
} from "@/lib/query-keys";

const SCAN_EVENTS = new Set(["scan_started", "scan_completed", "scan_failed"]);
const JOB_EVENTS = new Set([
  "job_started",
  "jobs_queued",
  "jobs_reordered",
  "job_completed",
  "job_failed",
  "job_cancelled",
  "job_skipped",
]);

const MIN_DELAY_MS = 1_000;
const MAX_DELAY_MS = 30_000;
const SCAN_POLL_MS = 10_000;

export function useWS() {
  const qc = useQueryClient();

  useEffect(() => {
    const url = wsURL();
    if (!url) return;

    let ws: WebSocket;
    let reconnectTimer: ReturnType<typeof setTimeout>;
    let scanPollTimer: ReturnType<typeof setInterval> | undefined;
    let alive = true;
    let delay = MIN_DELAY_MS;
    let hasConnected = false;

    function startScanPoll() {
      if (scanPollTimer) return;
      scanPollTimer = setInterval(
        () => void invalidateMedia(qc, { cancelRefetch: false }),
        SCAN_POLL_MS,
      );
    }

    function stopScanPoll() {
      if (!scanPollTimer) return;
      clearInterval(scanPollTimer);
      scanPollTimer = undefined;
    }

    function setConnected(connected: boolean) {
      qc.setQueryData(queryKeys.wsConnected, connected);
    }

    function connect() {
      ws = new WebSocket(url);

      ws.onopen = () => {
        delay = MIN_DELAY_MS;
        setConnected(true);
        if (hasConnected) {
          qc.setQueryData(queryKeys.scanning, false);
          qc.setQueryData(queryKeys.scanProgress, null);
          void invalidateAfterReconnect(qc);
        }
        hasConnected = true;
      };

      ws.onmessage = (evt) => {
        let msg: { event: string; data?: unknown };
        try {
          msg = JSON.parse(evt.data as string);
        } catch {
          return;
        }

        const { event, data } = msg;

        if (SCAN_EVENTS.has(event)) {
          const scanning = event === "scan_started";
          qc.setQueryData(queryKeys.scanning, scanning);
          if (scanning) {
            qc.setQueryData(queryKeys.scanProgress, null);
          }
          if (scanning) {
            startScanPoll();
          } else {
            stopScanPoll();
          }
          void invalidateMedia(qc);
          if (event === "scan_completed") {
            const d = data as
              | {
                  files_added?: number;
                  files_updated?: number;
                  files_removed?: number;
                  errors?: number;
                }
              | undefined;
            const added = d?.files_added ?? 0;
            const updated = d?.files_updated ?? 0;
            const removed = d?.files_removed ?? 0;
            const errors = d?.errors ?? 0;
            const parts: string[] = [];
            if (added) parts.push(`${added} added`);
            if (updated) parts.push(`${updated} updated`);
            if (removed) parts.push(`${removed} removed`);
            if (errors > 0) {
              const desc = [
                parts.join(", "),
                `${errors} error${errors === 1 ? "" : "s"}`,
              ]
                .filter(Boolean)
                .join(" · ");
              toast.warning("Scan completed with errors", {
                description: desc,
              });
            } else {
              toast.success("Scan complete", {
                description: parts.length ? parts.join(", ") : "No changes",
              });
            }
          } else if (event === "scan_failed") {
            const d = data as { error?: string } | undefined;
            toast.error("Scan failed", { description: d?.error });
          }
        } else if (event === "scan_progress") {
          qc.setQueryData(queryKeys.scanning, true);
          qc.setQueryData<ScanProgress>(
            queryKeys.scanProgress,
            data as ScanProgress,
          );
          startScanPoll();
        } else if (JOB_EVENTS.has(event)) {
          const jobID = (data as { job_id?: number } | undefined)?.job_id;
          if (jobID != null) {
            qc.setQueryData<Record<number, number>>(
              queryKeys.jobProgress,
              (prev) => {
                if (!prev || !(jobID in prev)) return prev;
                const { [jobID]: _, ...rest } = prev;
                return rest;
              },
            );
          }
          void invalidateJobs(qc);
        } else if (event === "queue_pause_changed") {
          qc.invalidateQueries({ queryKey: queryKeys.settings });
          qc.invalidateQueries({ queryKey: queryKeys.jobs });
        } else if (event === "job_progress") {
          const { job_id, percent } = data as {
            job_id: number;
            percent: number;
          };
          qc.setQueryData<Record<number, number>>(
            queryKeys.jobProgress,
            (prev) => ({
              ...(prev ?? {}),
              [job_id]: percent,
            }),
          );
        } else if (event === "event_created") {
          const newEvent = data as AppEvent;
          qc.setQueryData<{ items: AppEvent[] }>(
            queryKeys.events,
            (prev) =>
              prev && { items: [newEvent, ...prev.items].slice(0, 200) },
          );
          if (newEvent.type === "missing_pruned") {
            void invalidateMissingFiles(qc);
          } else if (
            newEvent.type === "candidates_added" ||
            newEvent.type === "file_superseded" ||
            newEvent.type === "file_replaced"
          ) {
            void invalidateMedia(qc);
          }
        }
      };

      ws.onerror = () => {
        setConnected(false);
      };

      ws.onclose = () => {
        stopScanPoll();
        if (!alive) return;
        setConnected(false);
        reconnectTimer = setTimeout(() => {
          delay = Math.min(delay * 2, MAX_DELAY_MS);
          connect();
        }, delay);
      };
    }

    connect();

    return () => {
      alive = false;
      stopScanPoll();
      clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [qc]);
}
