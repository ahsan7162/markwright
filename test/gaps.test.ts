import type { Node as PMNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { codec, edit, typeAfter } from "./edit";

const startOf = (doc: PMNode, index: number) => {
  let pos = 0;
  for (let i = 0; i < index; i += 1) pos += doc.child(i).nodeSize;
  return pos;
};
const without = (text: string, index: number) => edit(text, (tr, doc) => tr.delete(startOf(doc, index), startOf(doc, index + 1)));
const withNew = (text: string, index: number) =>
  edit(text, (tr, doc) => tr.insert(startOf(doc, index), codec.schema.nodes.paragraph!.create(null, codec.schema.text("New"))));

describe("the space around an edited block", () => {
  it.each([
    ["no blank line", "# T\nText X\n- a\n\nEnd\n"],
    ["no blank line before code", "Text X\n```\na\n```\nEnd\n"],
    ["two blank lines", "One\n\n\nText X\n\n\n\nEnd\n"],
    ["lines of spaces", "One\n  \nText X\n \t\nEnd\n"],
    ["a definition below a heading", "# X\n[a]: https://a.dev\n[b]: https://b.dev\n"],
    ["blank lines at the end of the file", "One\n\nText X\n\n\n"],
    ["no line end at the end of the file", "One\nand\n\nText X"],
  ])("stays: %s", (_, text) => {
    expect(typeAfter(text, "X", "Y")).toBe(text.replace("X", "XY"));
  });

  it("gets a blank line where the blocks would become one", () => {
    // Code can stand right above text. When it becomes a paragraph, it can't.
    expect(edit("```\na\n```\nEnd\n", (tr) => tr.setNodeMarkup(0, codec.schema.nodes.paragraph!, {}))).toBe("a\n\nEnd\n");
  });

  it("is the larger one when a block between is deleted", () => {
    expect(without("[a]: x\n[b]: y\n[c]: z\n", 1)).toBe("[a]: x\n[c]: z\n");
    expect(without("# A\nB\n\nC\n", 1)).toBe("# A\n\nC\n");
    expect(without("A\n\n# B\nC\n", 1)).toBe("A\n\nC\n");
    expect(without("A\n# B\nC\n", 1)).toBe("A\n\nC\n");
    expect(without("A\n\nB\n", 1)).toBe("A\n");
    expect(without("A\n\nB\n", 0)).toBe("B\n");
  });

  it("is a blank line around a new block, unless there was less and it can stay", () => {
    expect(withNew("A\n\nB\n", 1)).toBe("A\n\nNew\n\nB\n");
    expect(withNew("A\n\n\nB\n", 0)).toBe("New\n\nA\n\n\nB\n");
    expect(withNew("A\n\n\nB\n", 2)).toBe("A\n\n\nB\n\nNew\n");
    expect(withNew("# A\nB\n", 1)).toBe("# A\nNew\n\nB\n");
    expect(withNew("[a]: x\n[b]: y\n", 1)).toBe("[a]: x\nNew\n\n[b]: y\n");
  });
});
