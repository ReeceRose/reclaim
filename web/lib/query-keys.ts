import type { InvalidateOptions, QueryClient } from "@tanstack/react-query";
import type { JobFilter } from "@/lib/api";

export const queryKeys = {
  session: ["session"],
  settings: ["settings"],
  stats: ["stats"],
  savings: ["savings"],
  savingsRange: (days: number) => ["savings", days],
  profiles: ["profiles"],
  encoders: ["encoders"],
  events: ["events"],
  releases: ["releases"],
  scanning: ["scanning"],
  scanProgress: ["scan_progress"],
  wsConnected: ["ws_connected"],
  jobProgress: ["job_progress"],
  jobs: ["jobs"],
  jobsRunning: ["jobs", "running"],
  jobsRunningCount: ["jobs", "running-count"],
  jobsQueuedCount: ["jobs", "queued-count"],
  jobsHistoryCodecs: ["jobs", "history-codecs"],
  jobsHistoryFailed: ["jobs", "history-failed"],
  jobsQueued: (filter: JobFilter, page: number) => [
    "jobs",
    "queued",
    filter,
    page,
  ],
  jobsHistory: (filter: JobFilter, status: string, page: number) => [
    "jobs",
    "history",
    filter,
    status,
    page,
  ],
  jobsForFile: (id: number | null) => ["jobs", "file", id],
  candidates: ["candidates"],
  candidateList: (filters: object) => ["candidates", filters],
  library: ["library"],
  libraryList: (filters: object) => ["library", filters],
  browse: ["browse"],
  browseList: (tab: string, ...filters: string[]) => [
    "browse",
    "list",
    tab,
    ...filters,
  ],
  show: (title: string) => ["browse", "show", title],
  showSeasons: (title: string) => ["browse", "seasons", title],
  seasonEpisodes: (title: string, season: number) => [
    "browse",
    "episodes",
    title,
    season,
  ],
  files: ["file"],
  file: (id: number | null) => ["file", id],
  metadata: (key: string) => ["metadata", key],
} as const;

const MEDIA_KEYS = [
  queryKeys.stats,
  queryKeys.savings,
  queryKeys.candidates,
  queryKeys.library,
  queryKeys.browse,
  queryKeys.files,
];

function invalidateAll(
  qc: QueryClient,
  keys: readonly (readonly unknown[])[],
  options?: InvalidateOptions,
) {
  return Promise.all(
    keys.map((queryKey) => qc.invalidateQueries({ queryKey }, options)),
  );
}

export function invalidateMedia(qc: QueryClient, options?: InvalidateOptions) {
  return invalidateAll(qc, MEDIA_KEYS, options);
}

export function invalidateJobs(qc: QueryClient) {
  return invalidateAll(qc, [queryKeys.jobs, ...MEDIA_KEYS]);
}

export function invalidateProfiles(qc: QueryClient) {
  return invalidateAll(qc, [
    queryKeys.profiles,
    queryKeys.encoders,
    queryKeys.jobs,
    ...MEDIA_KEYS,
  ]);
}

export function invalidateMissingFiles(qc: QueryClient) {
  return invalidateAll(qc, [
    queryKeys.settings,
    queryKeys.events,
    queryKeys.jobs,
    ...MEDIA_KEYS,
  ]);
}

export function invalidateAfterReconnect(qc: QueryClient) {
  return invalidateAll(qc, [
    queryKeys.jobs,
    queryKeys.events,
    queryKeys.settings,
    queryKeys.profiles,
    ...MEDIA_KEYS,
  ]);
}
