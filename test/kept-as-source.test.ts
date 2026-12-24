import type { Node as PMNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { describe, expect, it } from "vitest";
import { openDocument, saveWithProof } from "../fidelity/document";
import { codec, edit, openText, typeAfter } from "./edit";

// Italic that only `_` can write: `*…**"*` doesn't end there. The editor writes `*`.
const ITALIC = '_pronounced "**scr**een **c**o**py**"_';
// By itself this is one paragraph. In a file, marked reads the indented line on its own first.
const MISPLACED = "text\n    more";
const sources = (doc: PMNode) => {
  const found: string[] = [];
  doc.descendants((node) => {
    if (node.attrs.kind === "source") found.push(node.attrs.raw);
  });
  return found;
};

describe("a block the editor would change", () => {
  it("is shown as its source, and the rest of the file can be edited", () => {
    const text = `# Title\n\n${ITALIC}\n\nSome text.\n`;
    const { doc } = openText(text);
    expect(sources(doc)).toEqual([ITALIC]);
    expect(doc.childCount).toBe(3);
    expect(typeAfter(text, "Some", " more")).toBe(text.replace("Some", "Some more"));
  });

  it("is also one that reads differently by itself than in the file", () => {
    const text = `${MISPLACED}\n---\n\nSome text.\n`;
    expect(sources(openText(text).doc)).toEqual([MISPLACED]);
    expect(typeAfter(text, "Some", " more")).toBe(text.replace("Some", "Some more"));
  });

  it("keeps its bytes when it's moved, copied or restored", () => {
    const text = `${ITALIC}\n\nOne.\n\nTwo.\n`;
    const block = openText(text).doc.firstChild!;
    expect(edit(text, (tr, doc) => tr.insert(doc.content.size, block))).toBe(`${ITALIC}\n\nOne.\n\nTwo.\n\n${ITALIC}\n`);
    expect(edit(text, (tr, doc) => tr.insert(doc.content.size, block).delete(0, 1))).toBe(`One.\n\nTwo.\n\n${ITALIC}\n`);

    const opened = openText(text);
    const without = new Transform(opened.doc).delete(0, 1).doc;
    const saved = saveWithProof(without, opened.baseline, codec);
    expect(saved.text).toBe("One.\n\nTwo.\n");
    const rebased = openDocument(saved.text, codec, { previous: opened.baseline, parsed: saved.proof, doc: without });
    if (!rebased.ok) throw new Error(rebased.reason);
    expect(saveWithProof(opened.doc, rebased.baseline, codec).text).toBe(text);
  });

  it("stays one when the file is opened again after a change elsewhere", () => {
    const text = `${ITALIC}\n\n${ITALIC}\n\nOne.\n`;
    const opened = openText(text);
    const again = openDocument(text.replace("One", "Two"), codec, { previous: opened.baseline });
    if (!again.ok) throw new Error(again.reason);
    expect(sources(again.doc)).toEqual([ITALIC, ITALIC]);
    expect(again.doc.firstChild!.eq(opened.doc.firstChild!)).toBe(true);
  });
});

describe("any mix of lines", () => {
  // Lines that mean something in Markdown, put together at random.
  const LINES = (
    "a|a  |a\\|  b|   c|    code|\tcode|- a|- |-|+ [x] y|- [ ] t|* b|    - n|  - n|1. x|1. |2) z|0. z|> q|>|> - a|> [!NOTE]|# h|#|---|===|***|```|~~~js|" +
    "<div>|</div>|<!-- c|-->|<b>x</b>|<br>|<pre>|</pre>|[a]: ./x.md|[a]|[b]: <|\\[a]|![i](x.png)|`x|**b|b**|_i_|~~s~~|\\|&nbsp;|   |\u00a0|https://a.dev|<https://a.dev>"
  )
    .split("|")
    .concat("| a | b |", "|---|---|", "| 1 |", "a | b", "- | -", "$$", "$$ a", "b $$", "$x_1$ \\$5", "[^1]: n", "x[^1]", "    in note", "", "", "", "", "", "");

  /** Always the same numbers between 0 and 1 (mulberry32). */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };

  it("opens, and saves back exactly", () => {
    const next = random(1);
    for (let i = 0; i < 4000; i += 1) {
      const text = `${Array.from({ length: 1 + Math.floor(next() * 8) }, () => LINES[Math.floor(next() * LINES.length)]).join("\n")}\n`;
      const opened = openDocument(text, codec);
      if (!opened.ok) throw new Error(`${opened.reason}: ${JSON.stringify(text)}`);
      expect(saveWithProof(opened.doc, opened.baseline, codec).text).toBe(text);
    }
  });
});
