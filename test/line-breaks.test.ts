import type { Node as PMNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { describe, expect, it } from "vitest";
import { saveWithProof } from "../fidelity/document";
import { after, codec, edit, endOf, openText, typeAfter, typeAtEnd } from "./edit";

const { schema } = codec;
const br = () => schema.nodes.hardBreak!.create();
const atEnd = (type: string, ...nodes: PMNode[]) => (tr: Transform, doc: PMNode) => tr.insert(endOf(doc, type), nodes);
const atStart = (type: string, text: string) => (tr: Transform, doc: PMNode) => {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at < 0 && node.type.name === type) at = pos + 1;
  });
  tr.insert(at, schema.text(text));
};

describe("line breaks", () => {
  it("are written back the way they were read", () => {
    expect(typeAtEnd("one\\\ntwo  \nthree\n", "!")).toBe("one\\\ntwo  \nthree!\n");
    expect(typeAtEnd("> [!NOTE]\n> one \\\n> two\n", "!")).toBe("> [!NOTE]\n> one\\\n> two!\n");
  });

  it("leave the rest of the file alone at the end of a paragraph, where autosave can meet one", () => {
    const text = "* a\n\n__b__\n\nc\n";
    const saved = edit(`${text}\nd\n`, (tr, doc) => tr.insert(doc.content.size - 1, [schema.text("e"), br()]));
    expect(saved).toBe(`${text}\nde\n`);
  });

  it("work twice in a row, and at the start of a paragraph", () => {
    expect(edit("a\n", atEnd("paragraph", br(), br(), schema.text("b")))).toBe("a  \n\\\nb\n");
    expect(edit("a\n", (tr) => tr.insert(1, br()))).toBe("\\\na\n");
    expect(typeAtEnd("a  \n\\\nb\n", "!")).toBe("a  \n\\\nb!\n");
  });

  it("don't leave spaces beside them", () => {
    expect(edit("a\n", atEnd("paragraph", schema.text(" "), br(), schema.text("  b")))).toBe("a  \nb\n");
  });

  it("are <br> in a table cell, and so is a second paragraph there", () => {
    const text = "| a |\n| --- |\n| b |\n";
    const saved = "| a |\n| --- |\n| b<br>cd |\n";
    expect(edit(text, (tr, doc) => tr.insert(endOf(doc, "tableCell") - 1, [br(), schema.text("cd")]))).toBe(saved);
    expect(edit(text, (tr, doc) => tr.insert(endOf(doc, "tableCell"), schema.nodes.paragraph!.create(null, schema.text("cd"))))).toBe(saved);
  });
});

describe("headings", () => {
  it("of several lines stay whole", () => {
    const text = "[![a](a.svg)](x)\n[![b](b.svg)](y)\n===\n\nText\n";
    const saved = typeAtEnd(text, " Title", "heading");
    expect(saved).toBe("[![a](a.svg)](x)\n[![b](b.svg)](y) Title\n===\n\nText\n");
    expect(openText(saved).doc.firstChild!.type.name).toBe("heading");
    expect(typeAtEnd("one\ntwo\n---\n", "!", "heading")).toBe("one\ntwo!\n---\n");
  });

  it("can take a line break at any level", () => {
    expect(edit("## a\n", atEnd("heading", br(), schema.text("b")))).toBe("a  \nb\n---\n");
    expect(edit("### a\n", atEnd("heading", br(), schema.text("b")))).toBe("### a<br>b\n");
  });

  it("keep a # at their end, and may be empty", () => {
    expect(typeAtEnd("# C\n", " #", "heading")).toBe("# C \\#\n");
    expect(typeAtEnd("# C\n", "#", "heading")).toBe("# C#\n");
    expect(edit("## a\n\nb\n", (tr) => tr.delete(1, 2))).toBe("##\n\nb\n");
  });
});

describe("text that looks like another block", () => {
  it.each([
    ["- ", "\\- a"],
    ["+ ", "\\+ a"],
    ["* ", "\\* a"],
    ["# ", "\\# a"],
    ["> ", "\\> a"],
    ["1. ", "1\\. a"],
    ["12) ", "12\\) a"],
    ["    b", "ba"],
    ["#", "#a"],
    ["-", "-a"],
    ["1.", "1.a"],
  ])("stays text when typed at the start of a paragraph: %j", (typed, saved) => {
    expect(edit("a\n", atStart("paragraph", typed))).toBe(`${saved}\n`);
    expect(edit("* x\n\n__y__\n\n> a\n", (tr, doc) => tr.insert(endOf(doc, "blockquote") - 2, schema.text(typed)))).toBe(`* x\n\n__y__\n\n> ${saved}\n`);
  });

  it("stays text on a later line", () => {
    for (const line of ["\\- b", "\\# b", "\\> b", "\\---", "\\===", "\\`\\``js"]) expect(typeAfter(`a\n${line}\n`, "a", "!")).toBe(`a!\n${line}\n`);
    expect(typeAfter("a | b\n\\| - | - |\n", "a", "!")).toBe("a! | b\n\\| - | - |\n");
  });

  it("stays text when lines indented too far for a list are edited", () => {
    const text = "- a\n  b\n          - c\n          - d\n- e\n";
    const { doc } = openText(text);
    expect(doc.textContent).toContain("- c");
    const saved = typeAfter(text, "e", "!");
    expect(openText(saved).doc.firstChild!.childCount).toBe(2);
    expect(saved).toBe(text.replace("e", "e!")); // the item above keeps its source
  });
});

it("a paragraph split at a wrapped line saves", () => {
  expect(edit("one\ntwo X\n", (tr, doc) => tr.split(after(doc, "one\n")))).toBe("one\n\ntwo X\n");
});

describe("an edit Markdown can't write", () => {
  it("leaves every other block as it was, and says so", () => {
    // Two numbered lists with nothing between them are one list in Markdown.
    const text = "* a\n\n__b__\n\n1. one\n\nText\n\n1. two\n";
    const opened = openText(text);
    const from = after(opened.doc, "Text") - 5; // the whole paragraph
    const saved = saveWithProof(new Transform(opened.doc).delete(from, from + 6).doc, opened.baseline, codec);
    expect(saved).toEqual({ text: "* a\n\n__b__\n\n1. one\n\n1. two\n", proof: null, proven: false });
  });
});
