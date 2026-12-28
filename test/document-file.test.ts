// A Word file read into the editor's document and written back: only what was edited may be different.
import { readFileSync } from "node:fs";
import { getSchema } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { offsetsOf, Part } from "../files/document/source";
import { readDocument } from "../files/document/read";
import { SCHEMA } from "../files/document/schema";
import { WordFile } from "../files/document/word-file";
import { writeDocument } from "../files/document/write";
import { OfficePackage, toBase64 } from "../files/office/package";

const schema = getSchema(SCHEMA);
const RICH = toBase64(readFileSync("test/office/word-rich.docx"));
const SIMPLE = toBase64(readFileSync("test/office/python-docx.docx"));

function open(base64: string) {
  const file = new WordFile(base64);
  const doc = readDocument(file, schema);
  const cache = new WeakMap<PMNode, string>();
  return { file, doc, state: EditorState.create({ doc }), save: (now: PMNode) => writeDocument(file, now, doc, cache) };
}
/** The parts that are different. */
function changed(before: string, after: string): string[] {
  const [a, b] = [new OfficePackage(before), new OfficePackage(after)];
  return [...new Set([...a.paths(), ...b.paths()])].filter((path) => !a.has(path) || !b.has(path) || a.text(path) !== b.text(path));
}
const main = (base64: string) => new Part("word/document.xml", new OfficePackage(base64).text("word/document.xml"));
/** The XML of each block of the body. */
const blocksOf = (base64: string) => {
  const part = main(base64);
  return Array.from(part.root.firstElementChild!.children).map(part.slice);
};
/** The text blocks that can be edited. */
function paragraphs(doc: PMNode): { pos: number; node: PMNode }[] {
  const all: { pos: number; node: PMNode }[] = [];
  doc.descendants((node, pos) => void (node.isTextblock && all.push({ pos, node })));
  return all;
}

describe("the offsets of elements", () => {
  it("are those of each element, whatever stands in a tag", () => {
    const text = '<?xml version="1.0"?><!-- <no> --><w:a xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" t="a > b"><w:b/><![CDATA[<w:c>]]><w:c >x</w:c></w:a>';
    const part = new Part("x", text);
    expect(Array.from(part.root.children).map(part.slice)).toEqual(["<w:b/>", "<w:c >x</w:c>"]);
    expect(part.before(part.root) + "|" + part.after(part.root)).toBe(`${text.slice(0, text.indexOf("<w:b"))}|</w:a>`);
    expect(() => offsetsOf("<a><b")).toThrow();
  });
});

for (const [name, base64] of [["word-rich", RICH], ["python-docx", SIMPLE]] as const) {
  describe(`${name}.docx`, () => {
    it("is written as it was without an edit", () => {
      const { doc, save } = open(base64);
      doc.check();
      expect(save(doc)).toBe(base64);
    });

    it("changes only the one block that was edited, for each of its paragraphs", () => {
      const { doc, state, save } = open(base64);
      const before = blocksOf(base64);
      for (const { pos, node } of paragraphs(doc)) {
        const inBody = doc.resolve(pos).depth === 0 || !["header", "footer"].includes(doc.resolve(pos).node(1).type.name);
        const gap = pos > 0 && doc.resolve(pos).parent.attrs.gap;
        const now = state.tr.insertText("Zz", pos + node.nodeSize - 1).doc;
        const saved = save(now);
        const parts = changed(base64, saved);
        if (!inBody) expect(parts).toEqual([expect.stringMatching(/^word\/(?:header|footer)1\.xml$/)]);
        else {
          expect(parts).toEqual(["word/document.xml"]);
          const after = blocksOf(saved);
          expect(after.length).toBe(before.length);
          const other = after.filter((xml, i) => xml !== before[i]);
          expect(other.length).toBe(1);
          expect(other[0]).toContain("Zz");
        }
        // It reads back as what was shown.
        if (!gap) expect(readDocument(new WordFile(saved), schema).textContent).toBe(now.textContent);
      }
    });

    it("keeps everything else in a paragraph that is written anew", () => {
      const { doc, state, save } = open(base64);
      let { tr } = state;
      for (const { pos, node } of paragraphs(doc).reverse()) tr = tr.insertText("Zz", pos + node.nodeSize - 1);
      const [was, now] = [main(base64), main(save(tr.doc))];
      const count = (part: Part) => {
        const names: Record<string, number> = {};
        for (const { tagName, parentElement } of Array.from(part.root.getElementsByTagName("*"))) if (!/^w:(?:r|t|proofErr|gridAfter|wAfter|trPr|tc|tcPr|tcW|p)$/.test(tagName) && parentElement) names[tagName] = (names[tagName] ?? 0) + 1;
        return names;
      };
      expect(count(now)).toEqual(count(was));
    });

    it("gives the file as it was after an undo", () => {
      const { doc, state, save } = open(base64);
      const { pos } = paragraphs(doc)[2]!;
      const tr = state.tr.insertText("x", pos + 1);
      tr.delete(pos + 1, pos + 2);
      expect(tr.doc).not.toBe(doc);
      expect(save(tr.doc)).toBe(base64);
    });
  });
}
