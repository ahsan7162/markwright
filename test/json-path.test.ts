// The paths of a JSON file: written for a value, and searched for.
import { describe, expect, it } from "vitest";
import { readDoc } from "../files/json/doc";
import { find, jsonPath, jsPath, stepsOf } from "../files/json/path";

const text = '{"a": [{"b": 1, "c d": "x"}, {"b": 7}, {"b": [2, 3]}], "e": {"b": null}, "a": 5}';
const root = readDoc(text, "a.json").root!;
const found = (path: string) => find(root, path)?.map((node) => text.slice(node.offset, node.offset + node.length)) ?? null;

describe("a path", () => {
  it("finds what it says", () => {
    expect(found("$.a[*].b")).toEqual(["1", "7", "[2, 3]"]);
    expect(found("$..b")).toEqual(["1", "7", "[2, 3]", "null"]);
    expect(found("$.a[-1].b[0]")).toEqual(["2"]);
    expect(found("$.a[0:2].b")).toEqual(["1", "7"]);
    expect(found("$.a[?(@.b > 5)].b")).toEqual(["7"]);
    expect(found("$.a[0]['c d']")).toEqual(['"x"']);
    expect(found("$.none")).toEqual([]);
  });
  it("that is wrong finds nothing, and runs nothing", () => {
    expect(found("$.a[")).toBeNull();
    expect(found("$.a[?(alert(1))]")).toBeNull();
  });
  it("written for a value leads back to it", () => {
    const [value] = find(root, "$.a[0]['c d']")!;
    expect(find(root, jsonPath(stepsOf(value!)))).toEqual([value]);
    expect(jsPath(stepsOf(value!))).toBe('a[0]["c d"]');
  });
});
