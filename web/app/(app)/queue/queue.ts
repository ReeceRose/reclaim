export const QUEUE_TAB = {
  QUEUED: "queued",
  HISTORY: "history",
} as const;

export const QUEUE_QUERY_PARAMS = {
  TAB: "tab",
  PAGE: "page",
  SEARCH: "q",
  LIBRARY: "library",
  CODEC: "codec",
  PROFILE: "profile",
  FORCED: "forced",
  STATUS: "status",
  TARGET: "target",
} as const;

export const HISTORY_STATUS = {
  COMPLETED: "completed",
  FAILED: "failed",
  SKIPPED: "skipped",
} as const;

export const ALL_HISTORY = Object.values(HISTORY_STATUS).join(",");

export const QUEUE_PAGE_SIZE = 25;
