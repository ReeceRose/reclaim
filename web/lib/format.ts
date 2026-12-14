// Human-readable formatting helpers shared across screens.

import type { ClockFormat, Settings } from "@/lib/api";

const TB = 1024 ** 4;
const GB = 1024 ** 3;
const MB = 1024 ** 2;
const KB = 1024;

/** formatBytes renders a byte count as TB/GB/MB/KB with sensible precision. */
export function formatBytes(bytes: number, digits = 1): string {
  if (bytes == null || bytes <= 0) return "0 B";
  if (bytes >= TB) return `${(bytes / TB).toFixed(digits)} TB`;
  if (bytes >= GB) return `${(bytes / GB).toFixed(digits)} GB`;
  if (bytes >= MB) return `${(bytes / MB).toFixed(digits)} MB`;
  if (bytes >= KB) return `${(bytes / KB).toFixed(0)} KB`;
  return `${bytes} B`;
}

/** formatInt adds thousands separators. */
export function formatInt(n: number): string {
  return n.toLocaleString("en-US");
}

/** formatPct renders part/total as a percentage string. */
export function formatPct(part: number, total: number, digits = 0): string {
  if (total <= 0) return "0%";
  return `${((part / total) * 100).toFixed(digits)}%`;
}

/** formatCoverage renders files, candidates, and the candidate share of the season. */
export function formatCoverage(files: number, candidates: number): string {
  return `${formatInt(files)} files · ${formatInt(candidates)} candidates · ${formatPct(candidates, files)}`;
}

/** formatVersion renders the build version + short commit, e.g. "v1.4.2 · a3f9c1d" or "dev · a3f9c1d". */
export function formatVersion(version: string, commit: string): string {
  const short = (commit ?? "").slice(0, 7);
  const label = version === "dev" ? "dev" : `v${version}`;
  return short && short !== "unknown" ? `${label} · ${short}` : label;
}

/** relativeTime renders a unix-seconds timestamp as "18 min ago". */
export function relativeTime(unixSeconds: number | null | undefined): string {
  if (!unixSeconds) return "never";
  const diff = Date.now() / 1000 - unixSeconds;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function resolutionLabel(
  width: number | null | undefined,
  height: number | null | undefined,
): string {
  const w = width ?? 0;
  const h = height ?? 0;
  if (!w && !h) return "—";
  if (w >= 3840 || h >= 2160) return "4K";
  if (w >= 1920 || h >= 1080) return "1080p";
  if (w >= 1280 || h >= 720) return "720p";
  return "SD";
}

/** resolutionBucketLabel formats a stats bucket key for display. */
export function resolutionBucketLabel(bucket: string): string {
  const labels: Record<string, string> = {
    uhd8k: "8K",
    uhd: "4K/UHD",
    qhd: "1440p",
    fhd: "1080p",
    hd: "720p",
    sd: "SD",
    unknown: "Unknown",
  };
  if (labels[bucket]) return labels[bucket];
  if (!bucket || bucket === "unknown") return "Unknown";
  const h = Number(bucket);
  if (!Number.isFinite(h) || h <= 0) return bucket;
  return `${h}p`;
}

/**
 * formatClock renders an "HH:MM" wall time on the chosen clock. On the 12-hour
 * clock minutes are dropped when zero, so the common whole-hour window stays
 * short; the 24-hour clock always keeps them.
 */
export function formatClock(hhmm: string, format: ClockFormat): string {
  const [rawH, rawM] = hhmm.split(":");
  const h24 = Number(rawH);
  if (!Number.isFinite(h24)) return hhmm;
  const m = Number(rawM);
  const mins = Number.isFinite(m) ? m : 0;
  if (format === "24h") {
    return `${String(h24).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
  }
  const h12 = h24 % 12 || 12;
  const suffix = h24 >= 12 ? "PM" : "AM";
  return mins > 0
    ? `${h12}:${String(mins).padStart(2, "0")} ${suffix}`
    : `${h12} ${suffix}`;
}

/** formatZoneClock renders an instant as a wall time in the given IANA zone. */
export function formatZoneClock(
  at: Date,
  zone: string,
  format: ClockFormat,
): string | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hourCycle: format === "24h" ? "h23" : "h12",
      timeZone: zone,
    }).formatToParts(at);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    const h = get("hour");
    const m = get("minute");
    if (!h || !m) return null;
    if (format === "24h") return `${h.padStart(2, "0")}:${m}`;
    const suffix = get("dayPeriod").toUpperCase();
    if (!suffix) return null;
    return m === "00" ? `${h} ${suffix}` : `${h}:${m} ${suffix}`;
  } catch {
    return null;
  }
}

/**
 * formatZoneName gives a short display name for an IANA zone: its letter
 * abbreviation at `at` (EST/EDT) when the locale has one year-round, else the
 * city. Deciding per zone rather than per instant keeps London from flipping
 * between "GMT" and "London" with daylight saving.
 */
export function formatZoneName(zone: string, at: Date): string {
  const abbr = (d: Date) => {
    try {
      return (
        new Intl.DateTimeFormat("en-US", {
          timeZone: zone,
          timeZoneName: "short",
        })
          .formatToParts(d)
          .find((p) => p.type === "timeZoneName")?.value ?? null
      );
    } catch {
      return null;
    }
  };
  const year = at.getUTCFullYear();
  const lettered = (d: Date) => {
    const a = abbr(d);
    return a != null && /^[A-Z]+$/.test(a);
  };
  if (
    lettered(new Date(Date.UTC(year, 0, 15))) &&
    lettered(new Date(Date.UTC(year, 6, 15)))
  ) {
    return abbr(at) ?? zone;
  }
  if (zone.startsWith("Etc/")) return abbr(at) ?? zone;
  return (zone.split("/").pop() ?? zone).replace(/_/g, " ");
}

/**
 * formatZoneDay names the calendar day of an instant in the given zone relative
 * to now — "Today", "Tomorrow", or a weekday within the week — alongside its
 * short date. Past a week the date alone is the name.
 */
export function formatZoneDay(
  at: Date,
  now: Date,
  zone: string,
): { day: string; date: string | null } | null {
  try {
    const ymd = (d: Date) =>
      new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(d);
    const days = Math.round(
      (Date.parse(ymd(at)) - Date.parse(ymd(now))) / 86_400_000,
    );
    const date = new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      timeZone: zone,
    }).format(at);
    if (days <= 0) return { day: "Today", date };
    if (days === 1) return { day: "Tomorrow", date };
    if (days < 7) {
      const weekday = new Intl.DateTimeFormat("en-US", {
        weekday: "long",
        timeZone: zone,
      }).format(at);
      return { day: weekday, date };
    }
    return { day: date, date: null };
  } catch {
    return null;
  }
}

/**
 * windowInfo labels the encode window from the state the server reported. Open/
 * closed and the transition instant are decided server-side, in the configured
 * timezone, because that is the clock the worker gates on — computing them from
 * the browser clock makes the badge disagree with reality whenever the viewer
 * is in another timezone than the server.
 */
export function windowInfo(
  settings: Pick<
    Settings,
    | "encode_window_start"
    | "encode_window_end"
    | "window_open"
    | "window_changes_at"
  >,
  now: Date,
  format: ClockFormat,
): { open: boolean; label: string; detail: string } {
  const {
    encode_window_start: start,
    encode_window_end: end,
    window_open: open,
    window_changes_at: changesAt,
  } = settings;
  const label = `${formatClock(start, format)} – ${formatClock(end, format)}`;

  // A window with equal bounds is always open and never flips.
  if (changesAt == null) {
    return { open, label, detail: open ? "always open" : "closed" };
  }

  const diff = Math.max(
    0,
    Math.round((changesAt * 1000 - now.getTime()) / 60000),
  );
  const h = Math.floor(diff / 60);
  const m = diff % 60;
  const timeStr = h > 0 ? `${h}h ${m}m` : `${m}m`;

  return {
    open,
    label,
    detail: open ? `closes in ${timeStr}` : `opens in ${timeStr}`,
  };
}

/**
 * queuePauseInfo describes an operator pause of the queue, or null when the
 * queue is running. A pause with a resume time is a skipped window; the time is
 * shown in the server's zone, the clock the worker resumes on.
 */
export function queuePauseInfo(
  settings: Pick<Settings, "queue_paused" | "queue_resume_at" | "timezone">,
  now: Date,
  format: ClockFormat,
): { label: string; detail: string } | null {
  if (!settings.queue_paused) return null;
  const resumeAt = settings.queue_resume_at;
  if (resumeAt == null)
    return { label: "Queue paused", detail: "queue paused" };
  const at = new Date(resumeAt * 1000);
  const clock = formatZoneClock(at, settings.timezone, format);
  const day = formatZoneDay(at, now, settings.timezone)?.day;
  const dayWord =
    day === "Today" ? null : day === "Tomorrow" ? "tomorrow" : day;
  const when = [dayWord, clock].filter(Boolean).join(" ");
  const detail = when ? `window skipped · resumes ${when}` : "window skipped";
  return { label: `W${detail.slice(1)}`, detail };
}

/** baseName extracts the file name from an absolute path. */
export function baseName(path: string): string {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(i + 1) : path;
}

/** dirName extracts the directory portion of an absolute path. */
export function dirName(path: string): string {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(0, i) : "";
}

/** formatDurationCompact renders seconds without trailing zero seconds. */
export function formatDurationCompact(
  seconds: number | null | undefined,
): string {
  if (seconds == null || seconds <= 0) return "—";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

/**
 * formatDurationLong renders a long span in the largest unit that still reads
 * naturally: hours under two days, then days, weeks, months, and years.
 */
export function formatDurationLong(seconds: number | null | undefined): string {
  if (seconds == null || seconds <= 0) return "—";
  const hours = seconds / 3600;
  if (hours < 48) return formatDurationCompact(seconds);
  const days = hours / 24;
  const unit = (n: number, one: string) => {
    const r = n < 10 ? Math.round(n * 10) / 10 : Math.round(n);
    return `${r} ${r === 1 ? one : `${one}s`}`;
  };
  if (days < 14) return unit(Math.round(days), "day");
  if (days < 60) return unit(Math.round(days / 7), "week");
  if (days < 365) return unit(Math.round(days / 30.44), "month");
  return unit(days / 365.25, "year");
}

/** formatDuration renders seconds as h/m/s. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || seconds <= 0) return "—";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

/** formatDayLabel renders a YYYY-MM-DD ledger day as a short axis label. */
export function formatDayLabel(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return day;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** formatDayFull renders a YYYY-MM-DD ledger day with its year. */
export function formatDayFull(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return day;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * formatFileDate renders a unix-seconds timestamp as a short date. The year is
 * dropped inside the current year so the common case stays narrow.
 */
export function formatFileDate(unixSeconds: number | null | undefined): string {
  if (!unixSeconds) return "—";
  const d = new Date(unixSeconds * 1000);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** formatFileDateTime renders a unix-seconds timestamp in full, for tooltips. */
export function formatFileDateTime(
  unixSeconds: number | null | undefined,
): string {
  if (!unixSeconds) return "unknown";
  return new Date(unixSeconds * 1000).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function releaseDateString(date: string, month: "short" | "long"): string {
  const [year, m, d] = date.split("-");
  if (!m || !d) return year;
  return new Date(
    Date.UTC(Number(year), Number(m) - 1, Number(d)),
  ).toLocaleDateString("en-US", {
    month,
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatReleaseDate(date: string | null | undefined): string {
  return date ? releaseDateString(date, "short") : "—";
}

export function formatReleaseDateLong(date: string): string {
  return releaseDateString(date, "long");
}

export function formatBitrate(kbps: number | null | undefined): string {
  if (!kbps || kbps <= 0) return "—";
  if (kbps >= 10000) return `${(kbps / 1000).toFixed(1)} Mbps`;
  return `${formatInt(Math.round(kbps))} kbps`;
}

export function formatAudio(
  codec: string | null | undefined,
  channels: number | null | undefined,
): string {
  const layout =
    channels === 8
      ? "7.1"
      : channels === 6
        ? "5.1"
        : channels === 2
          ? "2.0"
          : channels === 1
            ? "mono"
            : channels
              ? `${channels}ch`
              : "";
  const name = codec?.toUpperCase() ?? "";
  if (!name && !layout) return "—";
  return [name, layout].filter(Boolean).join(" ");
}

export function formatContainer(
  path: string,
  containerFormat: string | null | undefined,
): string {
  const ext = baseName(path).split(".").pop() ?? "";
  if (ext && ext.length <= 5 && !ext.includes(" ")) return ext.toUpperCase();
  const probed = containerFormat?.split(",")[0]?.trim();
  return probed ? probed.toUpperCase() : "—";
}
