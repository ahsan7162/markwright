// The text pane: what Find finds and replaces, only the lines that match, and what stands out in a log.
import { describe, expect, it } from "vitest";
import { insteadOf, ruleOf } from "../editor/query";
import { linesWith } from "../files/kit/Matching";
import { matchesOf } from "../files/kit/SourcePane";
import { levelsIn, log, ticksOf } from "../files/text/log";

const found = (text: string, query: Partial<Parameters<typeof ruleOf>[0]> & { text: string }) => {
  const { from, to } = matchesOf(text, { matchCase: false, ...query });
  return from.map((at, i) => text.slice(at, to[i]));
};

describe("Find", () => {
  it("finds words, whole words, and patterns", () => {
    expect(found("Cat cats CAT", { text: "cat" })).toEqual(["Cat", "cat", "CAT"]);
    expect(found("Cat cats CAT", { text: "cat", word: true })).toEqual(["Cat", "CAT"]);
    expect(found("Cat cats CAT", { text: "cat", matchCase: true })).toEqual(["cat"]);
    expect(found("über übers", { text: "über", word: true })).toEqual(["über"]);
    expect(found("a.c abc (x)", { text: "a.c" })).toEqual(["a.c"]);
    expect(found("a/b-c", { text: "a/b-c" })).toEqual(["a/b-c"]);
    expect(found("id=12\nid=7", { text: "^id=\\d+$", pattern: true })).toEqual(["id=12", "id=7"]);
    expect(found("aaa", { text: "x*", pattern: true })).toEqual([]);
    expect(() => ruleOf({ text: "(", matchCase: false, pattern: true })).toThrow();
  });
  it("counts and gives all of them, however many", () => {
    expect(matchesOf("ab\n".repeat(50_000), { text: "a", matchCase: true }).from).toHaveLength(50_000);
  });
  it("puts parts of the match into the new text, only for a pattern", () => {
    const query = { text: "(\\w+)@(\\w+)", matchCase: false, pattern: true };
    expect(insteadOf(query, "ann@home", "$2 of $1")).toBe("home of ann");
    expect(insteadOf({ text: "a", matchCase: false }, "a", "$1")).toBe("$1");
  });
});

it("lists the lines that match, with those around them", () => {
  const text = ["a", "b", "x x", "c", "d", "e", "f", "g", "x", ""].join("\n");
  const hits = matchesOf(text, { text: "x", matchCase: false });
  const lines = (around: boolean) => linesWith(text, hits, around).map(({ line, start, end, match }) => `${line + 1}${match < 0 ? "-" : ":"}${text.slice(start, end)}`);
  expect(lines(false)).toEqual(["3:x x", "9:x"]);
  expect(lines(true)).toEqual(["1-a", "2-b", "3:x x", "4-c", "5-d", "6-e", "7-f", "8-g", "9:x", "10-"]);
  expect(linesWith("\n\nx", matchesOf("\n\nx", { text: "x", matchCase: false }), true).map(({ line, start, end }) => [line, start, end])).toEqual([[0, 0, 0], [1, 1, 1], [2, 2, 3]]);
});

it("knows errors and warnings however a log writes them", () => {
  const lines = ["2026-01-02 ERROR no", "level=error msg", '{"level":"error"}', "[error] x", "error: x", "no error here", "WARN a ERROR b", "level=warning", "java.Exception"];
  const text = lines.join("\n");
  const at = (places: number[]) => places.map((place) => text.slice(0, place).split("\n").length);
  expect(at(levelsIn(text).errors)).toEqual([1, 2, 3, 4, 5, 7, 9]);
  expect(at(levelsIn(text).warnings)).toEqual([7, 8]);
  for (const line of lines) expect(log.partsOf(line, "", "").map(([part]) => part).join("")).toBe(line);
  expect(log.partsOf("12:00:01 INFO hi", "", "")).toEqual([["12:00:01", "sign"], [" ", ""], ["INFO", "link"], [" hi", ""]]);
});

it("marks where errors and warnings are, one mark for those that are close together", () => {
  const text = ["ok", "ERROR a", "ok", "WARN b", "ok", "ok", "WARN c", "ERROR d", "ok", "ok"].join("\n");
  expect(ticksOf(text, levelsIn(text), 10)).toEqual([{ top: 0.1, error: true }, { top: 0.3, error: false }, { top: 0.6, error: false }, { top: 0.7, error: true }]);
  expect(ticksOf(text, levelsIn(text), 2)).toEqual([{ top: 0, error: true }, { top: 0.5, error: true }]);
  expect(ticksOf("fine", levelsIn("fine"))).toEqual([]);
});
