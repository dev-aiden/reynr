import { describe, expect, it } from "vitest";
import { inOrder, placeBefore, placeEntries } from "../order";

const list = (ids: string) => [...ids].map((id) => ({ id }));
const ids = (items: { id: string }[]) => items.map((i) => i.id).join("");

describe("order of projects and tasks", () => {
  it.each([
    ["d", "b", "adbc"],
    ["a", null, "bcda"],
    ["a", "c", "bacd"],
    ["b", "b", "abcd"],
    ["x", "a", "abcd"],
    ["a", "gone", "abcd"],
  ])("%s before %s", (id, before, want) => expect(ids(placeBefore(list("abcd"), id, before))).toBe(want));

  it("keeps newer items after the ones the user placed", () => {
    expect(ids(inOrder(list("abcd"), ["c", "gone", "a"]))).toBe("cabd");
  });

  it("gives back the same list when nothing moved", () => {
    const items = list("ab");
    expect(inOrder(items, ["a", "b"])).toBe(items);
    expect(inOrder(items, [])).toBe(items);
  });

  it("moves one step from the menu and stops at both ends", () => {
    const run = (id: string, entry: 0 | 1) => {
      let items = list("abc");
      const e = placeEntries("en", items, id, (i, before) => (items = placeBefore(items, i, before)))[entry];
      if (e !== "line" && !e.disabled) e.onSelect();
      return ids(items);
    };
    expect([run("a", 0), run("b", 0), run("c", 0)]).toEqual(["abc", "bac", "acb"]);
    expect([run("a", 1), run("b", 1), run("c", 1)]).toEqual(["bac", "acb", "abc"]);
    expect(placeEntries("en", list("a"), "a", () => {})).toEqual([]);
  });
});
