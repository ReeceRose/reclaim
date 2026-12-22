import { describe, expect, it } from "vitest";
import {
  buildSeries,
  encodeWindowSeconds,
  signedBytes,
  zoneDayKey,
} from "@/lib/savings-series";

const at = new Date("2026-03-08T02:30:00Z");

describe("zoneDayKey", () => {
  it("uses the server's zone, not the browser's", () => {
    expect(zoneDayKey(at, "UTC")).toBe("2026-03-08");
    expect(zoneDayKey(at, "America/New_York")).toBe("2026-03-07");
    expect(zoneDayKey(at, "Pacific/Auckland")).toBe("2026-03-08");
  });
  it("falls back to UTC for an unknown zone", () => {
    expect(zoneDayKey(at, "Not/AZone")).toBe("2026-03-08");
  });
});

describe("buildSeries", () => {
  const daily = [
    {
      day: "2026-03-06",
      files_encoded: 2,
      bytes_saved: 100,
      bytes_replaced: 0,
    },
    {
      day: "2026-03-08",
      files_encoded: 1,
      bytes_saved: 50,
      bytes_replaced: -20,
    },
  ];

  it("ends on today and lands on the lifetime total", () => {
    const series = buildSeries(daily as never, 4, 1000, at, "UTC");
    expect(series.map((p) => p.day)).toEqual([
      "2026-03-05",
      "2026-03-06",
      "2026-03-07",
      "2026-03-08",
    ]);
    expect(series.map((p) => p.cumulative)).toEqual([870, 970, 970, 1000]);
  });

  it("has no repeated or missing day across a clock change", () => {
    const days = buildSeries(
      [],
      30,
      0,
      new Date("2026-03-20T12:00:00Z"),
      "America/New_York",
    ).map((p) => p.day);
    expect(new Set(days).size).toBe(30);
    expect(days[0]).toBe("2026-02-19");
  });
});

describe("encodeWindowSeconds", () => {
  it("wraps past midnight and treats equal ends as all day", () => {
    expect(encodeWindowSeconds("22:00", "06:00")).toBe(8 * 3600);
    expect(encodeWindowSeconds("01:00", "05:30")).toBe(4.5 * 3600);
    expect(encodeWindowSeconds("00:00", "00:00")).toBe(86_400);
  });
});

describe("signedBytes", () => {
  it("shows growth as a plus", () => {
    expect(signedBytes(-1).startsWith("+")).toBe(true);
    expect(signedBytes(1).startsWith("−")).toBe(true);
  });
});
