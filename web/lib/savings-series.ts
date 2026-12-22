import type { SavingsDay } from "@/lib/api";
import { formatBytes, formatInt } from "@/lib/format";

const DAY_MS = 86_400_000;
export const DAY_SECONDS = 86_400;

export type SeriesPoint = {
  day: string;
  encodes: number;
  encoded: number;
  replaced: number;
  delta: number;
  cumulative: number;
};

export function zoneDayKey(at: Date, zone: string): string {
  let parts: Intl.DateTimeFormatPart[];
  const options = {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  } as const;
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      ...options,
      timeZone: zone || "UTC",
    }).formatToParts(at);
  } catch {
    parts = new Intl.DateTimeFormat("en-US", {
      ...options,
      timeZone: "UTC",
    }).formatToParts(at);
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function buildSeries(
  daily: SavingsDay[],
  days: number,
  lifetimeReclaimed: number,
  now: Date,
  zone: string,
): SeriesPoint[] {
  const byDay = new Map(daily.map((d) => [d.day, d]));
  const inWindow = daily.reduce(
    (sum, d) => sum + d.bytes_saved + d.bytes_replaced,
    0,
  );
  let running = Math.max(0, lifetimeReclaimed - inWindow);
  const today = Date.parse(`${zoneDayKey(now, zone)}T00:00:00Z`);

  return Array.from({ length: days }, (_, i) => {
    const day = new Date(today - (days - 1 - i) * DAY_MS)
      .toISOString()
      .slice(0, 10);
    const row = byDay.get(day);
    const encoded = row?.bytes_saved ?? 0;
    const replaced = row?.bytes_replaced ?? 0;
    running += encoded + replaced;
    return {
      day,
      encodes: row?.files_encoded ?? 0,
      encoded,
      replaced,
      delta: encoded + replaced,
      cumulative: running,
    };
  });
}

function clockSeconds(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 3600 + (m || 0) * 60;
}

export function encodeWindowSeconds(start: string, end: string): number {
  const span = clockSeconds(end) - clockSeconds(start);
  return span > 0 ? span : span + DAY_SECONDS;
}

export function plural(n: number, one: string, many: string): string {
  return `${formatInt(n)} ${n === 1 ? one : many}`;
}

export function signedBytes(n: number): string {
  if (n === 0) return "0 B";
  return `${n > 0 ? "−" : "+"}${formatBytes(Math.abs(n))}`;
}
