import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { isNumber, isText, placeIn } from "../opener/place";

let store: Map<string, string>;
beforeEach(() => {
  vi.useFakeTimers();
  store = new Map();
  vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const kept = () => JSON.parse(store.get("markwright:places") ?? "[]") as [string, Record<string, unknown>][];

it("knows a place at once, and writes it down a little later", () => {
  const place = placeIn({ hostId: "h", absPath: "/a.csv" });
  expect(place.was("row", isNumber)).toBeUndefined();
  place.keep({ row: 7 });
  expect(placeIn({ hostId: "h", absPath: "/a.csv" }).was("row", isNumber)).toBe(7);
  expect(placeIn({ hostId: "other", absPath: "/a.csv" }).was("row", isNumber)).toBeUndefined();
  expect(kept()).toEqual([]);
  vi.runAllTimers();
  expect(kept()).toEqual([["h:/a.csv", { row: 7 }]]);
});

it("doesn't give out what is no such value", () => {
  store.set("markwright:places", JSON.stringify([["h:/b.csv", { row: "many" }], "x", null]));
  expect(placeIn({ hostId: "h", absPath: "/b.csv" }).was("row", isNumber)).toBeUndefined();
  expect(placeIn({ hostId: "h", absPath: "/b.csv" }).was("row", isText)).toBe("many");
});

it("keeps the last 200 files, and what another window wrote", () => {
  store.set("markwright:places", JSON.stringify(Array.from({ length: 200 }, (_, i) => [`h:/old${i}`, { row: i }])));
  placeIn({ hostId: "h", absPath: "/new" }).keep({ row: 1 });
  vi.runAllTimers();
  expect(kept()).toHaveLength(200);
  expect(kept()[0]![0]).toBe("h:/new");
  expect(kept()[1]![0]).toBe("h:/old0");
});

it("leaves out a place that is too long to keep", () => {
  placeIn({ hostId: "h", absPath: "/long" }).keep({ sql: "x".repeat(10_000) });
  vi.runAllTimers();
  expect(kept()).toEqual([]);
});
