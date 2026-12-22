import { describe, expect, it } from "vitest";
import {
  changesContainer,
  describeQueueResult,
  eventFileID,
  lastPage,
  queueRisks,
  summarizeReasons,
} from "@/lib/queue";

describe("changesContainer", () => {
  it.each([
    ["/tv/a.mkv", "hevc", false],
    ["/tv/a.MKV", "hevc", false],
    ["/tv/a.mov", "hevc", false],
    ["/tv/a.mov", "av1", true],
    ["/tv/a.webm", "av1", false],
    ["/tv/a.webm", "hevc", true],
    ["/tv/a.avi", "hevc", true],
    ["/tv.mkv/noext", "hevc", true],
  ] as const)("%s to %s", (path, codec, expected) => {
    expect(changesContainer(path, codec)).toBe(expected);
  });
});

describe("queueRisks", () => {
  it("counts hard links and container changes separately", () => {
    expect(
      queueRisks(
        [
          { path: "/a.mkv", link_count: 1 },
          { path: "/b.mkv", link_count: 2 },
          { path: "/c.avi", link_count: 3 },
        ],
        "hevc",
      ),
    ).toEqual({ hardLinked: 2, remuxed: 1 });
  });
});

describe("summarizeReasons", () => {
  it("prints a single shared reason without a count", () => {
    expect(summarizeReasons(["busy", "busy"])).toBe("busy");
  });
  it("counts and orders mixed reasons", () => {
    expect(summarizeReasons(["gone", "busy", "busy"])).toBe("2 busy · 1 gone");
  });
});

describe("describeQueueResult", () => {
  it("does not call an all-skipped request a success", () => {
    const result = describeQueueResult({
      queued: [],
      skipped: [{ media_file_id: 1, reason: "file not found" }],
    });
    expect(result.queued).toBe(0);
    expect(result.title).toBe("Nothing was queued");
    expect(result.description).toBe("1 skipped: file not found");
  });
});

describe("eventFileID", () => {
  it("reads either key and rejects anything unusable", () => {
    expect(eventFileID({ metadata: { file_id: 4 } })).toBe(4);
    expect(eventFileID({ metadata: { media_file_id: 5 } })).toBe(5);
    expect(eventFileID({ metadata: { file_id: "4" } })).toBeNull();
    expect(eventFileID({ metadata: null })).toBeNull();
  });
});

describe("lastPage", () => {
  it.each([
    [0, 1],
    [25, 1],
    [26, 2],
  ])("%i items", (total, expected) => {
    expect(lastPage(total, 25)).toBe(expected);
  });
});
