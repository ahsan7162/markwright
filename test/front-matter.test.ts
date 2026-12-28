import { describe, expect, it } from "vitest";
import { fieldsIn, withField, withNewField, withoutField } from "../editor/front-matter";

const front = (...lines: string[]) => `---\n${lines.join("\n")}\n---\n`;
const kinds = (text: string) => fieldsIn(text)?.map(({ name, kind, value }) => [name, kind, value]);

describe("the fields of front matter", () => {
  it("are read by kind", () => {
    const text = front("# top", "title: My doc # note", "quoted: 'It''s'", "draft: true", "date: 2026-01-05", 'tags: [a, "b, c"]', "", "globs: *.ts,*.tsx", "list:", "  - one # 1", "  - 'two'", "text: |", "  a", "", "    b", "empty:", "aliases:", "map:", "  a: 1", "url: https://a.dev/#x", "ref: *x");
    expect(kinds(text)).toEqual([
      ["title", "text", "My doc"],
      ["quoted", "text", "It's"],
      ["draft", "check", true],
      ["date", "date", "2026-01-05"],
      ["tags", "list", ["a", "b, c"]],
      ["globs", "text", "*.ts,*.tsx"],
      ["list", "list", ["one", "two"]],
      ["text", "lines", "a\n\n  b"],
      ["empty", "text", ""],
      ["aliases", "list", []],
      ["map", "raw", "\n  a: 1"],
      ["url", "text", "https://a.dev/#x"],
      ["ref", "raw", "*x"],
    ]);
    expect(fieldsIn(front("a: 1", "a: 2"))).toBeNull();
    expect(fieldsIn(front("just words"))).toBeNull();
    expect(kinds(front("a: [x, [y]]", "b: \"\\u00e9\"", "c: {}", "d: - x", "e: plain", "  goes on", "f:", "  - k: v"))!.map(([, kind]) => kind)).toEqual(Array(6).fill("raw"));
  });

  it.each([
    ["title: My doc # note", "New", "title: New # note"],
    ["title:   'Old'  # note", "It's", "title:   'It''s'  # note"],
    ['title: "Old"', 'Say "hi" \\ bye', 'title: "Say \\"hi\\" \\\\ bye"'],
    ["title: Old", "Part 1: go", 'title: "Part 1: go"'],
    ["title: Old", "a #1", 'title: "a #1"'],
    ["title: Old", "a#1:b", "title: a#1:b"],
    ["title: Old", "true", 'title: "true"'],
    ["title: Old", "- x", 'title: "- x"'],
    ["title: Old", "-x", "title: -x"],
    ["title: Old", "", "title:"],
    ["title:", "New ", "title: New"],
    ["title: # why", "New", "title: New # why"],
    ["order: 3", "12", "order: 12"],
    ["globs: *.ts", "**/*.{ts,tsx}", "globs: **/*.{ts,tsx}"],
    ["draft: false # yet", true, "draft: true # yet"],
    ["date: 2026-01-05", "2026-02-01", "date: 2026-02-01"],
    ["tags: [a, 'b'] # x", ["a", "b", "c, d"], "tags: [a, 'b', \"c, d\"] # x"],
    ["tags: [a]", [], "tags: []"],
    ["tags:", ["a"], "tags: [a]"],
    ["tags:\n- a # 1\n- b", ["a", "c"], "tags:\n- a # 1\n- c"],
    ["tags:\n  - \"a\"", ["a", "c"], "tags:\n  - \"a\"\n  - \"c\""],
    ["tags:\n  - a", [], "tags: []"],
    ["about: >-\n    One\n    two", "One\n\nthree", "about: >-\n    One\n\n    three"],
  ])("%j set to %j is %j", (before, value, after) => {
    const name = before.slice(0, before.indexOf(":"));
    expect(withField(front("# top", before, "last: 1"), name, value as string)).toBe(front("# top", after, "last: 1"));
  });

  it("come and go", () => {
    expect(withNewField(front("a: 1"), "b")).toBe(front("a: 1", "b:"));
    for (const name of ["a", "b:", "1", "b c", "-"]) expect(withNewField(front("a: 1"), name)).toBeNull();
    expect(withoutField(front("# x", "a: 1", "b:", "  - c", "d: 2"), "b")).toBe(front("# x", "a: 1", "d: 2"));
    expect(withoutField(front("a: 1"), "a")).toBe("");
    expect(withField(front("a:", "  b: 1"), "a", "x")).toBeNull();
  });
});
