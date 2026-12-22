import { describe, expect, it } from "vitest";
import {
  type ColumnDef,
  columnOrder,
  isColumnVisible,
  isDefaultLayout,
  moveInOrder,
  reorderColumns,
  setColumnVisible,
} from "@/lib/table-columns";

function def(
  id: string,
  extra: Partial<ColumnDef<object, string>> = {},
): ColumnDef<object, string> {
  return { id, label: id, width: "", cell: () => id, ...extra };
}

const defs = [def("title", { locked: true }), def("codec"), def("size")];
const empty = { order: [], visible: {} };

describe("columnOrder", () => {
  it("puts a column added in a later release beside its neighbour", () => {
    expect(columnOrder(defs, { ...empty, order: ["size", "title"] })).toEqual([
      "size",
      "title",
      "codec",
    ]);
  });

  it("drops saved columns that no longer exist", () => {
    expect(
      columnOrder(defs, {
        ...empty,
        order: ["gone", "title", "codec", "size"],
      }),
    ).toEqual(["title", "codec", "size"]);
  });
});

describe("visibility", () => {
  it("never hides a locked column", () => {
    expect(
      isColumnVisible(defs[0], { order: [], visible: { title: false } }),
    ).toBe(true);
  });

  it("falls back to the default until the user changes it", () => {
    const hidden = def("extra", { defaultVisible: false });
    expect(isColumnVisible(hidden, empty)).toBe(false);
    expect(
      isColumnVisible(hidden, setColumnVisible([hidden], empty, "extra", true)),
    ).toBe(true);
  });
});

it("recognises the default layout", () => {
  expect(isDefaultLayout(defs, empty)).toBe(true);
  expect(
    isDefaultLayout(
      defs,
      reorderColumns(defs, empty, ["codec", "title", "size"]),
    ),
  ).toBe(false);
});

describe("moveInOrder", () => {
  it.each([
    ["a", 2, ["b", "c", "a"]],
    ["c", -5, ["c", "a", "b"]],
    ["a", 99, ["b", "c", "a"]],
    ["missing", 0, ["a", "b", "c"]],
  ])("moves %s to %i without mutating", (id, to, expected) => {
    const order = ["a", "b", "c"];
    expect(moveInOrder(order, id, to)).toEqual(expected);
    expect(order).toEqual(["a", "b", "c"]);
  });
});
