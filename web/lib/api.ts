// Typed client for the Reclaim Go API. Same-origin in production (the Go binary
// serves this static build); proxied to the backend by next.config rewrites in
// dev. All requests send cookies so the session rides along automatically.

const BASE = process.env.NEXT_PUBLIC_API_BASE ?? "";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "ApiError";
  }
}

/**
 * Thrown when a request fails before reaching the server (DNS failure,
 * dropped VPN, offline) — fetch rejects these with a TypeError rather than
 * resolving to a Response. Kept distinct from other TypeErrors (e.g. bugs in
 * response handling) so those aren't misreported as "server unreachable".
 */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super("Network request failed");
    this.name = "NetworkError";
    this.cause = cause;
  }
}

export function isNetworkError(error: unknown): boolean {
  return error instanceof NetworkError;
}

export interface RequestOptions {
  signal?: AbortSignal;
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  options?: RequestOptions,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      credentials: "include",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: options?.signal,
    });
  } catch (err) {
    if (options?.signal?.aborted) throw err;
    throw new NetworkError(err);
  }

  if (res.status === 204) return undefined as T;

  let data: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const message =
      (data && typeof data === "object" && "error" in data
        ? String((data as { error: unknown }).error)
        : null) ?? `request failed (${res.status})`;
    throw new ApiError(res.status, message);
  }
  return data as T;
}

// ---------------------------------------------------------------------------
// Types (wire shapes mirror internal/api DTOs)
// ---------------------------------------------------------------------------

export interface Session {
  setup_complete: boolean;
  authenticated: boolean;
  username: string | null;
  version: string;
  commit: string;
}

export interface ReleaseNote {
  tag: string;
  version: string;
  date: string;
  body: string;
  url: string;
  current: boolean;
}

export interface ReleasesResponse {
  current_version: string;
  repo_url: string;
  whats_new: boolean;
  releases: ReleaseNote[];
}

export interface CodecStat {
  codec: string;
  file_count: number;
  total_bytes: number;
  predicted_savings_bytes: number;
  ratio_source: "seed" | "learned";
  learned_sample_count?: number;
}

export interface ResolutionStat {
  band: string;
  file_count: number;
  total_bytes: number;
  predicted_savings_bytes: number;
}

export interface LibraryStat {
  library_type: string;
  file_count: number;
  total_bytes: number;
  predicted_savings_bytes: number;
}

export interface SavingsSummary {
  files_encoded: number;
  original_bytes: number;
  output_bytes: number;
  bytes_saved: number;
  encode_seconds_total: number;
  compression_ratio: number;
  files_encoded_7d: number;
  bytes_saved_7d: number;
  files_encoded_30d: number;
  bytes_saved_30d: number;
  first_completed_at: number | null;
  last_completed_at: number | null;
  best_saved_bytes: number;
  best_path: string;
  savings_estimate_ratio: number | null;
  savings_estimate_samples: number;
  duration_estimate_ratio: number | null;
  duration_estimate_samples: number;
  mean_encode_seconds: number | null;
  bytes_saved_per_encode_hour: number | null;
  projected_remaining_encode_seconds: number | null;
  remaining_candidates: number;
}

export interface SavingsBucket {
  key: string;
  files_encoded: number;
  original_bytes: number;
  output_bytes: number;
  bytes_saved: number;
  compression_ratio: number;
}

export interface SavingsDay {
  day: string;
  files_encoded: number;
  bytes_saved: number;
  files_replaced: number;
  bytes_replaced: number;
}

export interface SavingsEntry {
  job_id: number;
  media_file_id: number;
  path: string;
  library_type: string;
  source_codec: string | null;
  result_codec: string | null;
  width: number | null;
  height: number | null;
  original_size_bytes: number;
  output_size_bytes: number;
  bytes_saved: number;
  encode_seconds: number | null;
  completed_at: number;
}

/**
 * Bytes reclaimed by deleting a file and re-acquiring it rather than
 * re-encoding it. bytes_delta is signed: a replacement that upgrades to a
 * larger release costs space, and bytes_reclaimed / bytes_added split the net
 * into its two halves so neither is hidden inside the other.
 */
export interface ReplacementSummary {
  files_replaced: number;
  original_bytes: number;
  output_bytes: number;
  bytes_delta: number;
  bytes_reclaimed: number;
  bytes_added: number;
  replacements_smaller: number;
  replacements_larger: number;
  files_replaced_7d: number;
  bytes_delta_7d: number;
  files_replaced_30d: number;
  bytes_delta_30d: number;
  first_replaced_at: number | null;
  last_replaced_at: number | null;
  best_saved_bytes: number;
  best_path: string;
}

export interface ReplacementEntry {
  media_file_id: number;
  path: string;
  previous_path: string;
  library_type: string;
  match_kind: string;
  source_codec: string | null;
  result_codec: string | null;
  width: number | null;
  height: number | null;
  result_width: number | null;
  result_height: number | null;
  original_size_bytes: number;
  output_size_bytes: number;
  bytes_saved: number;
  completed_at: number;
}

export interface ReplacementReport {
  summary: ReplacementSummary;
  by_library: SavingsBucket[];
  recent: ReplacementEntry[];
  top: ReplacementEntry[];
}

export interface SavingsReport {
  summary: SavingsSummary;
  by_codec: SavingsBucket[];
  by_target_codec: SavingsBucket[];
  by_library: SavingsBucket[];
  by_resolution: SavingsBucket[];
  daily: SavingsDay[];
  top_wins: SavingsEntry[];
  recent: SavingsEntry[];
  replacements: ReplacementReport;
  job_outcomes: Record<string, number>;
  days: number;
}

export interface Stats {
  savings_target_codec: TargetCodec;
  total_files: number;
  total_bytes: number;
  total_recoverable_bytes: number;
  by_codec: CodecStat[];
  by_resolution: ResolutionStat[];
  by_library: LibraryStat[];
  savings: SavingsSummary;
  replacements: ReplacementSummary;
}

export interface MediaFile {
  id: number;
  path: string;
  library_type: string;
  size_bytes: number;
  mtime: number;
  video_codec: string | null;
  video_codec_profile: string | null;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  bitrate_kbps: number | null;
  audio_codec: string | null;
  audio_channels: number | null;
  container_format: string | null;
  is_efficient_codec: boolean;
  link_count: number;
  metadata_key: string;
  predicted_savings_bytes: number;
  /** Default-profile encode time estimate; candidates list only. */
  estimated_encode_seconds?: number;
  oversize_ratio: number;
  is_oversized: boolean;
  last_probed_at: number | null;
  probe_error: string | null;
  status: string;
  candidate_state: CandidateState;
  release_date: string | null;
  poster_path?: string | null;
  backdrop_path?: string | null;
  overview?: string | null;
  tagline?: string | null;
  genres?: string[] | null;
  vote_average?: number | null;
  vote_count?: number | null;
  release_year?: number | null;
  runtime_mins?: number | null;
}

export type CandidateState =
  | "candidate"
  | "already_efficient"
  | "probe_failed"
  | "unknown_codec"
  | "queued"
  | "completed"
  | "no_savings"
  | "missing";

export interface KeysetCursor {
  after_savings: number;
  after_id: number;
}

export interface CandidatesPage {
  items: MediaFile[];
  next_cursor?: KeysetCursor;
  total_count?: number;
}

export interface FilesPage {
  items: MediaFile[];
  total_count?: number;
}

export interface Episode extends MediaFile {
  season: number;
  episode: number | null;
}

export interface SeasonGroup {
  season: number;
  file_count: number;
  candidate_count: number;
  total_bytes: number;
  predicted_savings_bytes: number;
  episode_ids: number[];
  eligible_ids: number[];
}

export interface SeriesGroup {
  title: string;
  library_type: string;
  file_count: number;
  candidate_count: number;
  season_count: number;
  total_bytes: number;
  predicted_savings_bytes: number;
  seasons: SeasonGroup[];
}

export interface GroupedCandidates {
  series: SeriesGroup[];
  total_count?: number;
}

export interface LibrarySeasonGroup {
  season: number;
  file_count: number;
  eligible_count: number;
  queued_count: number;
  missing_count: number;
  total_bytes: number;
  predicted_savings_bytes: number;
  episode_ids: number[];
}

export interface LibrarySeriesGroup {
  title: string;
  library_type: string;
  file_count: number;
  eligible_count: number;
  queued_count: number;
  missing_count: number;
  season_count: number;
  total_bytes: number;
  predicted_savings_bytes: number;
  seasons: LibrarySeasonGroup[];
  poster_path?: string | null;
  backdrop_path?: string | null;
}

export interface GroupedFiles {
  series: LibrarySeriesGroup[];
  total_count?: number;
}

export type SeriesSort =
  | "title_asc"
  | "size_desc"
  | "savings_desc"
  | "episodes_desc";

/** TVProgress narrows a grouped TV view by how far through re-encoding it is. */
export type TVProgress = "converted" | "partial" | "unconverted" | "missing";

export interface RankedSeason {
  series_title: string;
  season: number;
  file_count: number;
  eligible_count: number;
  queued_count: number;
  missing_count: number;
  total_bytes: number;
  predicted_savings_bytes: number;
  poster_path?: string | null;
}

export interface RankedSeasons {
  seasons: RankedSeason[];
  total_count: number;
}

export interface GroupedSeasonEpisodes {
  episodes: Episode[];
  total_count?: number;
}

export type TargetCodec = "hevc" | "av1";

/** An output codec a profile can encode to, and whether this host can run it. */
export interface Encoder {
  codec: TargetCodec;
  label: string;
  encoder: string;
  available: boolean;
  crf_min: number;
  crf_max: number;
  default_crf: number;
  presets: string[];
  default_preset: string;
}

export interface Profile {
  id: number;
  name: string;
  codec: TargetCodec;
  crf: number;
  preset: string;
  extra_args: string | null;
  is_default: boolean;
}

export interface Job {
  id: number;
  media_file_id: number;
  profile_id: number;
  status: string;
  queued_at: number;
  started_at: number | null;
  completed_at: number | null;
  original_size_bytes: number;
  output_size_bytes: number | null;
  progress_percent: number;
  output_path: string | null;
  error_message: string | null;
  error_summary?: string;
  verification_result: string | null;
  source_path: string | null;
  queue_position: number;
  forced: boolean;
  encode_codec: string | null;
  encode_preset: string | null;
  encode_crf: number | null;
  encode_extra_args: string | null;
  estimated_duration_seconds?: number | null;
  encode_duration_seconds?: number | null;
  estimate_source?: string;
  estimate_sample_count?: number | null;
  predicted_savings_bytes?: number | null;
}

export interface HistorySummary {
  completed_count: number;
  failed_count: number;
  cancelled_count: number;
  skipped_count: number;
  original_size_bytes: number;
  output_size_bytes: number;
  bytes_saved: number;
  encode_seconds: number;
}

export interface JobsListResult {
  items: Job[];
  total_count?: number;
  queue_total_estimated_seconds?: number;
  queue_estimated_finish_at?: number;
  queued_count?: number;
  queue_total_original_bytes?: number;
  queue_total_predicted_savings_bytes?: number;
  history?: HistorySummary;
  history_source_codecs?: string[];
  filtered_queue?: FilteredQueueSummary;
}

/** JobFilter narrows the job list; bulk queue actions accept the same shape. */
export interface JobFilter {
  search?: string;
  library_type?: string;
  video_codec?: string;
  encode_codec?: string;
  profile_id?: number;
  media_file_id?: number;
  forced?: boolean;
}

export type HistoryStatus = "completed" | "failed" | "skipped";

export interface CandidateSelectionFilter {
  library_type?: string;
  video_codec?: string;
  height?: string;
  search?: string;
  series?: string;
  season?: number;
}

export type CandidateSelection =
  | { file_ids: number[] }
  | { filter: CandidateSelectionFilter };

export interface FilteredQueueSummary {
  count: number;
  original_size_bytes: number;
  predicted_savings_bytes: number;
  estimated_seconds: number;
}

export type QueueSelection = { job_ids: number[] } | { filter: JobFilter };

export type HistorySelection =
  | { job_ids: number[] }
  | { filter: JobFilter; status: "" | HistoryStatus };

export interface RetryJobsResult {
  queued: number;
  skipped: { job_id: number; reason: string }[];
}

export type QueuePosition = "top" | "up" | "down" | "bottom";

export type QueueSortKey =
  | "savings_per_hour_desc"
  | "savings_desc"
  | "duration_asc"
  | "size_desc"
  | "path_asc"
  | "queued_at_asc"
  | "queued_at_desc";

export interface MissingFilesSummary {
  count: number;
  oldest_since: number;
  size_bytes: number;
}

/** ClockFormat is the instance-wide 12h/24h display preference. */
export type ClockFormat = "12h" | "24h";

export interface Settings {
  timezone: string;
  clock_format: ClockFormat;
  server_time: string;
  window_open: boolean;
  window_changes_at: number | null;
  queue_paused: boolean;
  queue_resume_at: number | null;
  encode_window_start: string;
  encode_window_end: string;
  scan_interval: string;
  scan_anchor: string;
  probe_concurrency: number;
  oversize_threshold: number;
  missing_retention: string;
  replace_lookback: string;
  movies_path: string;
  tv_path: string;
  tmdb_configured?: boolean;
  missing_files?: MissingFilesSummary;
  notify_enabled: boolean;
  notify_delay_seconds: number;
  notify_webhook_url: string;
  notify_webhook_format: WebhookFormat;
  notify_job_failed: boolean;
}

export type QueuePauseState = Pick<
  Settings,
  "queue_paused" | "queue_resume_at"
>;

export type WebhookFormat = "json" | "discord" | "slack" | "ntfy";

export interface PruneMissingResult {
  deleted: number;
  missing_files: MissingFilesSummary;
}

export interface MetadataSearchResult {
  tmdb_id: number;
  title: string;
  year: number;
  poster_url: string;
}

export interface MediaMetadata {
  key: string;
  media_type: string;
  tmdb_id: number | null;
  title: string | null;
  tagline: string | null;
  overview: string | null;
  poster_path: string | null;
  backdrop_path: string | null;
  release_year: number | null;
  runtime_mins: number | null;
  vote_average: number | null;
  vote_count: number | null;
  genres: string[] | null;
  status: string | null;
  network: string | null;
  in_production: boolean | null;
  is_manual: boolean;
  no_match: boolean;
}

export function tmdbImageURL(
  path: string | null | undefined,
  size: string,
): string | null {
  if (!path) return null;
  if (path.startsWith("http")) return path;
  return `https://image.tmdb.org/t/p/${size}${path}`;
}

export interface QueuedItem {
  job_id: number;
  media_file_id: number;
  path: string;
}

export interface SkippedItem {
  media_file_id: number;
  reason: string;
}

export interface CreateJobsResult {
  profile: Profile;
  queued: QueuedItem[];
  skipped: SkippedItem[];
}

export interface VerificationResult {
  duration_match?: boolean;
  duration_delta_seconds?: number;
  playable?: boolean;
  stream_count_match?: boolean;
  resolution_match?: boolean;
  codec_match?: boolean;
  passed?: boolean;
  expected_codec?: string;
  output_codec?: string;
  source_streams?: string;
  output_streams?: string;
  source_resolution?: string;
  output_resolution?: string;
  [k: string]: unknown;
}

export interface AppEvent {
  id: number;
  type:
    | "job_completed"
    | "job_failed"
    | "job_cancelled"
    | "job_skipped"
    | "scan_completed"
    | "orphan_restored"
    | "missing_pruned"
    | "file_superseded"
    | "file_replaced"
    | "candidates_added";
  severity: "info" | "warn" | "error";
  message: string;
  metadata: Record<string, unknown> | null;
  created_at: number;
}

export interface ScanProgress {
  scan_run_id: number;
  kind: "incremental" | "full";
  trigger: string;
  started_at: number;
  files_seen: number;
  files_processed: number;
  files_scanned: number;
  files_added: number;
  files_updated: number;
  files_moved: number;
  files_removed: number;
  errors: number;
}

// ---------------------------------------------------------------------------
// Query params
// ---------------------------------------------------------------------------

export interface CandidateFilters {
  sort?: string;
  library_type?: string;
  video_codec?: string;
  height?: string;
  search?: string;
}

export interface FileFilters extends CandidateFilters {
  status?: string;
  candidate_state?: CandidateState | "";
  oversized?: "true" | "";
}

// biome-ignore lint/suspicious/noExplicitAny: params come from heterogeneous filter objects across callers
function buildQuery(params: Record<string, any>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

// ---------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------

export const api = {
  // Auth
  session: (o?: RequestOptions) =>
    request<Session>("GET", "/api/session", undefined, o),
  setup: (username: string, password: string) =>
    request<{ username: string }>("POST", "/api/setup", { username, password }),
  login: (username: string, password: string) =>
    request<{ username: string }>("POST", "/api/login", { username, password }),
  logout: () => request<void>("POST", "/api/logout"),
  changeCredentials: (username: string, password: string) =>
    request<{ username: string }>("PUT", "/api/settings/credentials", {
      username,
      password,
    }),

  // Read side
  stats: (o?: RequestOptions) =>
    request<Stats>("GET", "/api/stats", undefined, o),
  savings: (days?: number, o?: RequestOptions) =>
    request<SavingsReport>(
      "GET",
      `/api/stats/savings${buildQuery({ days })}`,
      undefined,
      o,
    ),
  files: (
    filters: FileFilters & { limit?: number; offset?: number },
    o?: RequestOptions,
  ) =>
    request<FilesPage>("GET", `/api/files${buildQuery(filters)}`, undefined, o),
  groupedFiles: (
    filters: FileFilters & {
      progress?: TVProgress | "";
      series?: string;
      limit?: number;
      offset?: number;
    },
    o?: RequestOptions,
  ) =>
    request<GroupedFiles>(
      "GET",
      `/api/files/grouped${buildQuery(filters)}`,
      undefined,
      o,
    ),
  groupedFileEpisodes: (
    filters: FileFilters & {
      series: string;
      season: number;
      limit?: number;
      offset?: number;
    },
    o?: RequestOptions,
  ) =>
    request<GroupedSeasonEpisodes>(
      "GET",
      `/api/files/grouped/episodes${buildQuery(filters)}`,
      undefined,
      o,
    ),
  groupedFileSeasons: (series: string, o?: RequestOptions) =>
    request<{ seasons: LibrarySeasonGroup[] }>(
      "GET",
      `/api/files/grouped/seasons${buildQuery({ series })}`,
      undefined,
      o,
    ),
  seasonsRanked: (
    params: {
      sort?: "size_desc" | "savings_desc";
      search?: string;
      progress?: TVProgress | "";
      limit?: number;
      offset?: number;
    },
    o?: RequestOptions,
  ) =>
    request<RankedSeasons>(
      "GET",
      `/api/seasons${buildQuery(params)}`,
      undefined,
      o,
    ),
  candidates: (
    filters: CandidateFilters & {
      limit?: number;
      offset?: number;
      after_savings?: number;
      after_id?: number;
    },
    o?: RequestOptions,
  ) =>
    request<CandidatesPage>(
      "GET",
      `/api/candidates${buildQuery(filters)}`,
      undefined,
      o,
    ),
  groupedCandidates: (
    filters: CandidateFilters & { limit?: number; offset?: number },
    o?: RequestOptions,
  ) =>
    request<GroupedCandidates>(
      "GET",
      `/api/candidates/grouped${buildQuery(filters)}`,
      undefined,
      o,
    ),
  file: (id: number, o?: RequestOptions) =>
    request<MediaFile>("GET", `/api/files/${id}`, undefined, o),

  // Scanning
  scan: () => request<{ started: boolean; kind: string }>("POST", "/api/scan"),
  rescanFiles: (ids: number[]) =>
    request<{ items: MediaFile[] }>("POST", "/api/files/rescan", { ids }),

  // Profiles
  profiles: (o?: RequestOptions) =>
    request<{ items: Profile[] }>("GET", "/api/profiles", undefined, o),
  createProfile: (p: Omit<Profile, "id">) =>
    request<Profile>("POST", "/api/profiles", p),
  updateProfile: (id: number, p: Omit<Profile, "id">) =>
    request<Profile>("PUT", `/api/profiles/${id}`, p),
  deleteProfile: (id: number) => request<void>("DELETE", `/api/profiles/${id}`),
  encoders: () =>
    request<{ items: Encoder[]; savings_target_codec: TargetCodec }>(
      "GET",
      "/api/encoders",
    ),

  // Jobs
  createJobs: (selection: CandidateSelection, profileId?: number | null) =>
    request<CreateJobsResult>("POST", "/api/jobs", {
      ...selection,
      profile_id: profileId ?? null,
    }),
  jobs: (
    params?: JobFilter & {
      status?: string;
      order?: "queue" | "recent";
      limit?: number;
      offset?: number;
    },
    o?: RequestOptions,
  ) =>
    request<JobsListResult>(
      "GET",
      `/api/jobs${buildQuery({ ...params, forced: params?.forced || undefined })}`,
      undefined,
      o,
    ),
  reorderJobs: (selection: QueueSelection, position: QueuePosition) =>
    request<{ moved: number; position: QueuePosition }>(
      "POST",
      "/api/jobs/reorder",
      { ...selection, position },
    ),
  sortQueue: (by: QueueSortKey, filter?: JobFilter) =>
    request<{ sorted: number; by: QueueSortKey }>("POST", "/api/jobs/sort", {
      by,
      filter: filter ?? null,
    }),
  cancelJobs: (selection: QueueSelection) =>
    request<{ cancelled: number }>("POST", "/api/jobs/cancel", selection),
  forceJobs: (selection: QueueSelection) =>
    request<{ forced: number }>("POST", "/api/jobs/force", selection),
  retryJobs: (selection: HistorySelection) =>
    request<RetryJobsResult>("POST", "/api/jobs/retry", selection),
  dismissJobs: (selection: HistorySelection) =>
    request<{ dismissed: number }>("POST", "/api/jobs/dismiss", selection),
  cancelJob: (id: number) =>
    request<{ job_id: number; status: string }>(
      "POST",
      `/api/jobs/${id}/cancel`,
    ),
  forceJob: (id: number) =>
    request<{ job_id: number; forced: boolean }>(
      "POST",
      `/api/jobs/${id}/force`,
    ),
  deleteJob: (id: number) => request<void>("DELETE", `/api/jobs/${id}`),

  // Events
  events: (
    params?: {
      after_id?: number;
      limit?: number;
      severity?: string;
      type?: string;
    },
    o?: RequestOptions,
  ) =>
    request<{ items: AppEvent[]; next_cursor?: number }>(
      "GET",
      `/api/events${buildQuery(params ?? {})}`,
      undefined,
      o,
    ),
  deleteEvent: (id: number) => request<void>("DELETE", `/api/events/${id}`),
  clearEvents: () => request<void>("DELETE", "/api/events"),

  // Settings
  settings: (o?: RequestOptions) =>
    request<Settings>("GET", "/api/settings", undefined, o),
  pauseQueue: (skipWindow: boolean) =>
    request<QueuePauseState>("POST", "/api/queue/pause", {
      skip_window: skipWindow,
    }),
  resumeQueue: () => request<QueuePauseState>("POST", "/api/queue/resume"),

  // Release notes (embedded changelog — no outbound request from the server)
  releases: (o?: RequestOptions) =>
    request<ReleasesResponse>("GET", "/api/releases", undefined, o),
  markReleaseSeen: () => request<void>("POST", "/api/releases/seen"),
  updateSettings: (
    s: Partial<
      Pick<
        Settings,
        | "timezone"
        | "clock_format"
        | "encode_window_start"
        | "encode_window_end"
        | "scan_interval"
        | "scan_anchor"
        | "probe_concurrency"
        | "oversize_threshold"
        | "missing_retention"
        | "replace_lookback"
        | "notify_enabled"
        | "notify_delay_seconds"
        | "notify_webhook_url"
        | "notify_webhook_format"
        | "notify_job_failed"
      >
    >,
  ) => request<Settings>("PUT", "/api/settings", s),
  pruneMissing: () =>
    request<PruneMissingResult>("POST", "/api/settings/prune-missing"),
  testNotification: (webhook: {
    notify_webhook_url: string;
    notify_webhook_format: WebhookFormat;
  }) =>
    request<{ sent: boolean }>("POST", "/api/settings/notify-test", webhook),

  // Metadata
  getMetadata: (key: string, o?: RequestOptions) =>
    request<MediaMetadata | null>(
      "GET",
      `/api/metadata${buildQuery({ key })}`,
      undefined,
      o,
    ),
  searchMetadata: (query: string, type: "tv" | "movie", o?: RequestOptions) =>
    request<{ results: MetadataSearchResult[] }>(
      "GET",
      `/api/metadata/search${buildQuery({ query, type })}`,
      undefined,
      o,
    ),
  overrideMetadata: (
    key: string,
    mediaType: string,
    posterUrl: string | null,
    backdropUrl: string | null,
  ) =>
    request<{ status: string }>("PUT", "/api/metadata", {
      key,
      media_type: mediaType,
      poster_url: posterUrl,
      backdrop_url: backdropUrl,
    }),
  refreshMetadata: (key?: string, mediaType?: string) =>
    request<{ status: string }>(
      "POST",
      "/api/metadata/refresh",
      key && mediaType ? { key, media_type: mediaType } : {},
    ),
};

/** wsURL builds the WebSocket URL for live progress, honoring the API base. */
export function wsURL(): string {
  if (typeof window === "undefined") return "";
  // In dev the app is served by the Next dev server (:3000), whose rewrite proxy
  // does NOT forward WebSocket upgrades to the Go backend — the socket would just
  // hang. NEXT_PUBLIC_WS_BASE (set in `make dev`) points the socket straight at
  // the backend. As a fallback, the Next dev port also routes there directly so
  // a bare `pnpm run dev` still gets live updates. Production leaves both unset
  // and uses the same origin the Go binary serves from.
  const wsBase = process.env.NEXT_PUBLIC_WS_BASE;
  if (wsBase) return `${wsBase.replace(/\/+$/, "")}/api/ws`;
  if (window.location.port === "3000") {
    return `ws://${window.location.hostname}:8080/api/ws`;
  }
  const base = BASE || window.location.origin;
  const u = new URL("/api/ws", base);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  return u.toString();
}
