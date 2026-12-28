import { Editor, type NodeViewRenderer } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { codeHighlightKey, codeHighlightPlugin, highlightAll, loadAllGrammars, lowlight } from "../editor/code-highlight";
import { createExtensions } from "../editor/extensions";
import { sharedCodec } from "../fidelity/document";

const { schema } = sharedCodec();
const code = (text: string, language: string | null = "ts") => schema.nodes.codeBlock!.create({ language }, text ? schema.text(text) : null);
const para = (text: string) => schema.nodes.paragraph!.create(null, schema.text(text));

const SAMPLES = [
  "const answer: number = 42;\nexport function twice(x: number) { return x * 2; }",
  "interface Point { x: number; y: number }\n// a comment\nlet p: Point = { x: 1, y: 2 };",
  'import { readFile } from "node:fs";\nawait readFile("a.txt", "utf8");',
];

function documentWith(blocks: number, unsaid: string | null = null): PMNode {
  const content: PMNode[] = [];
  for (let i = 0; i < blocks; i += 1) {
    content.push(para(`Paragraph ${i} before the code.`));
    content.push(code(SAMPLES[i % SAMPLES.length]!, i % 7 === 3 ? unsaid : "ts"));
  }
  return schema.nodes.doc!.create(null, content);
}

/** Positions of the code blocks, first to last. */
function codeBlocks(doc: PMNode): Array<{ pos: number; node: PMNode }> {
  const found: Array<{ pos: number; node: PMNode }> = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "codeBlock") found.push({ pos, node });
    return !node.isTextblock;
  });
  return found;
}

type Span = [number, number, string];
const spans = (decorations: readonly Decoration[]): Span[] =>
  decorations
    .map((d) => [d.from, d.to, String((d as unknown as { type: { attrs: { class: string } } }).type.attrs.class)] as Span)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2]));
const shown = (state: EditorState) => spans(codeHighlightKey.getState(state)!.decorations.find());

/** What Tiptap 3.34.0's lowlight plugin computed for a whole document (its getDecorations). */
function tiptapLowlight(doc: PMNode): Span[] {
  type Hast = { value?: string; children?: Hast[]; properties?: { className: string[] } };
  const parseNodes = (nodes: Hast[], className: string[] = []): Array<{ text: string; classes: string[] }> =>
    nodes.flatMap((node) => {
      const classes = [...className, ...(node.properties ? node.properties.className : [])];
      if (node.children) return parseNodes(node.children, classes);
      return { text: node.value!, classes };
    });
  const decorations: Decoration[] = [];
  codeBlocks(doc).forEach((block) => {
    let from = block.pos + 1;
    const language = block.node.attrs.language;
    const tree = language && lowlight.registered(language) ? lowlight.highlight(language, block.node.textContent) : lowlight.highlightAuto(block.node.textContent);
    parseNodes(tree.children as Hast[]).forEach((node) => {
      const to = from + node.text.length;
      if (node.classes.length) decorations.push(Decoration.inline(from, to, { class: node.classes.join(" ") }));
      from = to;
    });
  });
  return spans(DecorationSet.create(doc, decorations).find());
}

function countHighlights() {
  const highlight = vi.spyOn(lowlight, "highlight");
  const auto = vi.spyOn(lowlight, "highlightAuto");
  return () => highlight.mock.calls.length + auto.mock.calls.length;
}

// Grammars load on first use (test/code-grammars.test.ts); these tests compare colours.
beforeAll(async () => {
  await loadAllGrammars();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("code highlighting", () => {
  it("is the code block of every editor, once, in place of Tiptap's lowlight plugin", () => {
    // The visible editor extends the code block with a node view. Tiptap 3.34.0's lowlight
    // plugin came along twice then (lowlight$ and lowlight$1), so every block was highlighted twice.
    const nodeView = (() => ({ dom: document.createElement("pre") })) as unknown as NodeViewRenderer;
    for (const extensions of [createExtensions(), createExtensions({ codeBlockView: nodeView })]) {
      const editor = new Editor({ element: document.createElement("div"), extensions });
      const keys = editor.state.plugins.map((plugin) => (plugin as unknown as { key: string }).key);
      expect(keys.filter((key) => key.startsWith("bbmdCodeHighlight"))).toEqual(["bbmdCodeHighlight$"]);
      expect(keys.some((key) => key.startsWith("lowlight"))).toBe(false);
      editor.destroy();
    }
  });

  it("colours a document exactly as Tiptap's lowlight plugin did, and those without a language as the one they are in", () => {
    const doc = documentWith(12);
    const state = EditorState.create({ doc, plugins: [codeHighlightPlugin()] });
    expect(shown(state).length).toBeGreaterThan(100);
    expect(shown(state)).toEqual(tiptapLowlight(documentWith(12, "ts")));
  });

  it("highlights only the code block a keystroke changed", () => {
    let state = EditorState.create({ doc: documentWith(40), plugins: [codeHighlightPlugin()] });
    const highlights = countHighlights();
    const step = (tr: Transaction, expected: number) => {
      const before = highlights();
      state = state.apply(tr);
      expect(highlights() - before).toBe(expected);
      expect(shown(state)).toEqual(spans(highlightAll(state.doc)));
    };

    // Typing in one code block of 40. Tiptap's plugin highlighted all 40 again.
    const target = codeBlocks(state.doc)[20]!;
    step(state.tr.insertText("x", target.pos + 5), 1);
    // Typing in a paragraph highlights nothing.
    step(state.tr.insertText("y", 3), 0);
    // A new language from the picker (setNodeMarkup) or as an attribute step.
    step(state.tr.setNodeMarkup(codeBlocks(state.doc)[4]!.pos, undefined, { language: "python" }), 1);
    step(state.tr.setNodeAttribute(codeBlocks(state.doc)[5]!.pos, "language", "json"), 1);
    // A new code block is highlighted; a deleted one needs nothing.
    step(state.tr.insert(codeBlocks(state.doc)[9]!.pos, code("let z = 1;")), 1);
    const gone = codeBlocks(state.doc)[30]!;
    step(state.tr.delete(gone.pos, gone.pos + gone.node.nodeSize), 0);
  });

  it("matches a full highlight after any sequence of edits", () => {
    let seed = 5;
    const next = (below: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed >>> 8) % below; // the low bits of this generator repeat quickly
    };
    let state = EditorState.create({ doc: documentWith(8), plugins: [codeHighlightPlugin()] });
    const applied = new Set<number>();
    for (let round = 0; round < 150; round += 1) {
      const blocks = codeBlocks(state.doc);
      const block = blocks[next(blocks.length)];
      const tr = state.tr;
      const kind = next(7);
      if (!block) {
        tr.insert(0, code("const fresh = true;"));
      } else if (kind === 0) {
        tr.insertText(["x", "//", '"', "\n", "fn(", "}"][next(6)]!, block.pos + 1 + next(block.node.content.size + 1));
      } else if (kind === 1 && block.node.content.size > 2) {
        const from = block.pos + 1 + next(block.node.content.size - 1);
        tr.delete(from, from + 1 + next(2));
      } else if (kind === 2 && block.node.content.size > 2) {
        // Enter in the middle of a block, then turn the second half into its own code block.
        tr.split(block.pos + 1 + next(block.node.content.size));
      } else if (kind === 3) {
        // Join with whatever comes next (Delete at the end of the block).
        const end = block.pos + block.node.nodeSize;
        if (end < tr.doc.content.size) tr.delete(end - 1, end + 1);
      } else if (kind === 4) {
        tr.setNodeMarkup(block.pos, undefined, { language: [null, "ts", "python", "unknown", "json"][next(5)] });
      } else if (kind === 5) {
        tr.insert(block.pos, para("A new paragraph."));
      } else {
        // Select across two blocks and type over the selection.
        const end = Math.min(tr.doc.content.size - 1, block.pos + block.node.nodeSize + 6);
        tr.setSelection(TextSelection.create(tr.doc, block.pos + 1, end)).insertText("swap");
      }
      if (block && tr.docChanged) applied.add(kind);
      state = state.apply(tr);
      expect(shown(state)).toEqual(spans(highlightAll(state.doc)));
    }
    expect([...applied].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});
