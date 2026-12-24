import { readdirSync, readFileSync } from "node:fs";
import { Editor, type AnyExtension } from "@tiptap/core";
import { Table } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import { Marked, type marked as globalMarked } from "marked";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createExtensions } from "../editor/extensions";
import { leadingLines } from "../editor/table";

const dir = `${process.cwd()}/test/corpus/`;
const corpus = readdirSync(dir).filter((name) => name.endsWith(".md")).map((name) => readFileSync(dir + name, "utf8"));

// Each editor gets its own marked instance so the two extension sets never share rules.
function lexerFor(extensions: AnyExtension[]) {
  const own = extensions.map((ext) => (ext.name === "markdown" ? Markdown.configure({ marked: new Marked() as unknown as typeof globalMarked, indentation: { style: "space", size: 2 }, markedOptions: { gfm: true } }) : ext));
  const editor = new Editor({ element: null, extensions: own });
  const marked = editor.markdown!.instance;
  return { editor, lex: (src: string) => JSON.stringify(new marked.Lexer(marked.defaults).lex(src)) };
}

const linear = () => lexerFor(createExtensions());
// Tiptap's own table tokenizer, in the same place in the list.
const upstream = () => lexerFor(createExtensions().map((ext) => (ext.name === "table" ? Table.configure({ resizable: false }) : ext)));

const tasks = (n: number, gap = "") => Array.from({ length: n }, (_, i) => `- [${i % 2 ? "x" : " "}] task ${i}${gap}`).join("\n");
const EDGE_CASES = [
  "- [ ] only",
  "- [ ] one\n- [x] two\n",
  "\n\n  \n- [ ] after blank lines\n",
  `${"\n".repeat(80)}- [ ] after 80 blank lines`,
  tasks(70), // longer than the first window
  tasks(300, "\n"), // blank line between every item
  `${tasks(65)}\n\n\n\n\nParagraph after.\n`,
  "- [ ] parent\n  - [ ] child\n    - [x] grandchild\n\n  continued\n\nNext paragraph\n",
  "- [ ] item\n\n\n" + "  indented after blanks\n".repeat(100) + "end\n",
  "- [ ] a\n- plain bullet\n- [ ] b\n",
  "Para\n- [ ] not first\n",
  "* [X] star\n+ [ ] plus\n",
  "- [] not a task\n",
  "| a | b |\n| - | - |\n| 1 | 2 |",
  "| a | b |\n| - | - |\n| 1 | 2 |\n\nAfter\n",
  "a | b\n- | -\n`x|y` | 2\n\nAfter\n", // no outer pipes and a pipe in code: the tokenizer's own path
  "a | b\n- | -\n`x|y` | 2",
  "a | b\n- | -\n`x|y` | 2\nplain line\n\n| c |\n| - |\n",
  "Para\n| a | b |\n| - | - |\n",
  "| not | a table |\nnext\n",
];

let editors: Editor[] = [];
afterEach(() => {
  editors.forEach((editor) => editor.destroy());
  editors = [];
});

describe("linear table tokenizer", () => {
  it("produce exactly the tokens Tiptap's tokenizer produces", () => {
    const a = linear();
    const b = upstream();
    editors.push(a.editor, b.editor);
    for (const src of [...EDGE_CASES, ...corpus]) expect(a.lex(src), src.slice(0, 80)).toBe(b.lex(src));
  });

  it("takes the first lines of a text like split does", () => {
    for (const count of [0, 1, 2, 5]) expect(leadingLines("a\nb\n\nc", count)).toBe("a\nb\n\nc".split("\n").slice(0, count).join("\n"));
  });

  it("leaves a table whose header has too few cells as text", () => {
    const { editor, lex } = linear();
    editors.push(editor);
    const tokens = (src: string) => JSON.parse(lex(src)).map(({ type, raw }: { type: string; raw: string }) => [type, raw]);
    expect(tokens("| a |\n| - | - |\n| 1 | 2 |\n")).toEqual([["paragraph", "| a |\n| - | - |\n| 1 | 2 |\n"]]);
  });

  it("split a file into lines a linear number of times, not once per block", () => {
    const { editor, lex } = linear();
    editors.push(editor);
    const doc = (n: number) => Array.from({ length: n }, (_, i) => `Paragraph ${i} with some words.\n\n- item ${i}\n\n${i % 50 === 0 ? `${tasks(3)}\n\n` : ""}`).join("");
    const splitChars = (src: string) => {
      let chars = 0;
      const original = String.prototype.split;
      const spy = vi.spyOn(String.prototype, "split").mockImplementation(function (this: string, ...args: Parameters<typeof original>) {
        if (args[1] === undefined) chars += this.length; // split(sep, limit) stops early
        return original.apply(this, args);
      });
      try {
        lex(src);
      } finally {
        spy.mockRestore();
      }
      return chars / src.length;
    };
    // Tiptap's tokenizers split the rest of the file at every block: about 2,000 times the
    // file for 1,000 paragraphs, and twice that for 2,000. Linear work stays flat.
    const small = splitChars(doc(1000));
    const large = splitChars(doc(2000));
    expect(small).toBeLessThan(10);
    expect(large).toBeLessThan(10);
  });
});
