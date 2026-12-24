import type { Node as PMNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { codec, edit, openText, typeAfter } from "./edit";

const text = (value: string) => codec.schema.text(value);
const rawPieces = (doc: PMNode) => {
  const found: Array<{ piece: string; pos: number }> = [];
  doc.descendants((node, pos) => {
    if (node.attrs.raw) found.push({ piece: `${node.attrs.kind} ${node.attrs.raw}`, pos });
  });
  return found;
};
const pieces = (source: string) => rawPieces(openText(source).doc).map(({ piece }) => piece);
const at = (source: string, piece: string) => rawPieces(openText(source).doc).find((entry) => entry.piece === piece)!.pos;

const NOTE = "Text.[^1] More.\n\n[^1]: The *note*.\n";

describe("footnotes", () => {
  it("keeps each mark in the text, and each note, as written", () => {
    expect(pieces("One[^1], *two[^Two]*.\n\n[^1]: The *note*.\n[^two]: Other.\n")).toEqual([
      "reference [^1]",
      "reference [^Two]",
      "footnote [^1]: The *note*.",
      "footnote [^two]: Other.",
    ]);
  });

  it.each([
    ["one word", "[^1]: Yes"],
    ["lines right below", "[^1]: One\ntwo\n  three"],
    ["indented text after blank lines", "[^1]: One\n\n    Two\n\n\n    Three\n\tFour"],
    ["code", "[^1]:\n    ```js\n    a\n\n    b\n    ```"],
    ["a list", "[^1]: One\n    - a\n    - b"],
  ])("takes %s as one note", (_, note) => {
    expect(pieces(`A[^1]\n\n${note}\n\nEnd.\n`)).toEqual(["reference [^1]", `footnote ${note}`]);
    expect(typeAfter(`A[^1]\n\n${note}\n\nEnd.\n`, "End", "!")).toBe(`A[^1]\n\n${note}\n\nEnd!.\n`);
  });

  it.each(["# Heading", "- item", "1. item", "> quote", "```\ncode\n```", "| a |\n| - |", "---", "<br>", "Text after a blank line"])("ends a note before %j", (next) => {
    const gap = next.startsWith("Text") ? "\n\n" : "\n";
    expect(pieces(`A[^1]\n\n[^1]: One${gap}${next}\n`)).toContain("footnote [^1]: One");
  });

  it("reads a note right below a paragraph, in a quote and in a list", () => {
    expect(pieces("A[^1]\n[^1]: One\n")).toEqual(["reference [^1]", "footnote [^1]: One"]);
    expect(pieces("> A[^1]\n>\n> [^1]: One\n")).toEqual(["reference [^1]", "footnote [^1]: One"]);
    expect(pieces("- A[^1]\n\n  [^1]: One\n\n      Two\n")).toEqual(["reference [^1]", "footnote [^1]: One\n\n    Two"]);
  });

  it("leaves a mark without a note as text", () => {
    expect(pieces("A[^1] and ^[inline].\n")).toEqual([]);
    expect(typeAfter("A[^1] and ^[inline].\n", " and", " b")).toBe("A[^1] and b ^[inline].\n");
  });

  it("changes only the words typed next to a mark", () => {
    expect(typeAfter(NOTE, "Text.", " Yes")).toBe(NOTE.replace("Text.", "Text. Yes"));
    expect(typeAfter(NOTE, " More", "!")).toBe(NOTE.replace("More", "More!"));
    for (const typed of [": a", "(a)", "[^1]"]) {
      const saved = edit(NOTE, (tr) => tr.insert(at(NOTE, "reference [^1]") + 1, text(typed)));
      expect(saved.replaceAll("\\", "")).toBe(NOTE.replace("[^1]", `[^1]${typed}`));
      expect(pieces(saved)).toEqual(pieces(NOTE));
    }
  });

  it("writes a note someone types as text", () => {
    expect(typeAfter("Text. More.\n", "Text.", "[^1]")).toBe("Text.[^1] More.\n");
    expect(edit("Text.\n", (tr) => tr.insert(0, codec.schema.nodes.paragraph!.create(null, text("[^1]: One"))))).toMatch(/^(?:\\\[\^1\]|\[\^1\\\]): One\n\nText\.\n$/);
  });

  it("keeps the marks when their note is deleted, and brings them back with it", () => {
    const start = at(NOTE, "footnote [^1]: The *note*.");
    expect(edit(NOTE, (tr) => tr.delete(start, start + 1))).toBe("Text.[^1] More.\n");
  });
});
