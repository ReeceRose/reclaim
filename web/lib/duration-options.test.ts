import { expect, it } from "vitest";
import { durationChoice } from "@/lib/duration-options";

const options = [
  { value: "0", label: "Never" },
  { value: "720h0m0s", label: "30 days" },
];

it("keeps a known value", () => {
  expect(durationChoice("720h0m0s", options)).toEqual({
    value: "720h0m0s",
    options,
  });
});

it("maps every spelling of zero to the zero option", () => {
  for (const zero of [undefined, "", "0", "0s"])
    expect(durationChoice(zero, options).value).toBe("0");
});

it.each([
  ["100h0m0s", "100h"],
  ["100h30m0s", "100h30m"],
  ["100h0m5s", "100h0m5s"],
  ["10m0s", "10m"],
])("shows %s instead of hiding it", (value, label) => {
  expect(durationChoice(value, options).options.at(-1)).toEqual({
    value,
    label,
  });
});
