// Dropping the escapes @tiptap/markdown adds defensively costs parses of the block.
// 0.1.0 tried one escape per parse, up to 40, and left every later escape in place.
// Now a group goes in one parse and only a group that changes the block is split,
// and the answer is remembered per block. Groups are paid from a credit, so a dense
// block (most escapes needed) never keeps more escapes than 0.1.0 did.
import { Transform } from "@tiptap/pm/transform";
import type { Node as PMNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { contentNodes, ESCAPE_CACHE_SIZE, MAX_ESCAPE_PARSES, openDocument, removeNeedlessEscapes, saveWithProof, sharedCodec, SPARE_ESCAPE_PARSES, type MarkdownCodec } from "../fidelity/document";

const shared = sharedCodec();

/** A fresh codec (so a fresh cache) that counts parses. */
function counting(inner: MarkdownCodec = shared) {
  const counts = { parse: 0 };
  const codec: MarkdownCodec = { ...inner, parse: (markdown) => (counts.parse++, inner.parse(markdown)) };
  return { codec, counts };
}

function block(markdown: string): { node: PMNode; serialized: string } {
  const opened = openDocument(markdown + "\n", shared);
  if (!opened.ok) throw new Error("gated");
  const [node, ...rest] = contentNodes(opened.doc);
  expect(rest).toHaveLength(0);
  return { node: node!, serialized: shared.serialize([node!]).replace(/\n+$/, "") };
}

const escapes = (text: string) => (text.match(/\\[[\]_*~`]/g) ?? []).length;
const reparsesTo = (text: string, node: PMNode) => {
  const [only, ...rest] = contentNodes(shared.parse(text));
  return rest.length === 0 && !!only && JSON.stringify(only.toJSON()) === JSON.stringify(node.toJSON());
};

// One list item needs its stars escaped (else they'd be emphasis); every other escape is needless.
const LIST = Array.from({ length: 100 }, (_, i) => (i === 57 ? `- item \\*${i}\\* stays` : `- item_${i} with some_name [${i}]`)).join("\n");

describe("removeNeedlessEscapes", () => {
  it("drops every needless escape in a big block in a few parses", () => {
    const { node, serialized } = block(LIST);
    expect(escapes(serialized)).toBeGreaterThan(300);
    const { codec, counts } = counting();
    const out = removeNeedlessEscapes(serialized, node, codec);
    expect(counts.parse).toBeLessThanOrEqual(16); // 0.1.0: 41, and it kept 358 escapes
    expect(escapes(out)).toBe(1);
    expect(out).toContain("- item_3 with some_name [3]");
    expect(reparsesTo(out, node)).toBe(true);
  });

  it("costs one parse when all escapes go, and one when the only one must stay", () => {
    const needless = block("snake_case and [brackets] and more_snake_case");
    const first = counting();
    expect(escapes(removeNeedlessEscapes(needless.serialized, needless.node, first.codec))).toBe(0);
    expect(first.counts.parse).toBe(1);

    const needed = block("\\*not emphasis*");
    expect(escapes(needed.serialized)).toBeGreaterThan(0);
    const second = counting();
    const out = removeNeedlessEscapes(needed.serialized, needed.node, second.codec);
    expect(reparsesTo(out, needed.node)).toBe(true);
    expect(second.counts.parse).toBeLessThanOrEqual(escapes(needed.serialized) === 1 ? 1 : 3);
  });

  it("never spends more than MAX_ESCAPE_PARSES, and what it gives back still parses the same", () => {
    const stars = Array.from({ length: 40 }, (_, i) => `\\*a${i}\\*`).join(" ");
    const { node, serialized } = block(stars);
    const { codec, counts } = counting();
    const out = removeNeedlessEscapes(serialized, node, codec);
    expect(counts.parse).toBeLessThanOrEqual(MAX_ESCAPE_PARSES);
    expect(reparsesTo(out, node)).toBe(true);
  });

  it("remembers a block: the same block again costs no parse", () => {
    const { node, serialized } = block(LIST);
    const { codec, counts } = counting();
    const out = removeNeedlessEscapes(serialized, node, codec);
    const spent = counts.parse;
    expect(removeNeedlessEscapes(serialized, node, codec)).toBe(out);
    expect(counts.parse).toBe(spent);
  });

  it("does not reuse an answer for a different node with the same text", () => {
    const { codec } = counting();
    const schema = shared.schema;
    const paragraph = (text: string) => schema.nodes.paragraph!.create(null, schema.text(text));
    expect(removeNeedlessEscapes("a\\_b", paragraph("a_b"), codec)).toBe("a_b");
    // A literal backslash: "a\_b" must keep its escape, whatever the last answer was.
    expect(removeNeedlessEscapes("a\\_b", paragraph("a\\_b"), codec)).toBe("a\\_b");
  });

  it("keeps the cache bounded", () => {
    const { codec, counts } = counting();
    const blocks = Array.from({ length: ESCAPE_CACHE_SIZE + 1 }, (_, i) => block(`word_${i} and [x]`));
    for (const { node, serialized } of blocks) removeNeedlessEscapes(serialized, node, codec);
    const before = counts.parse;
    const last = blocks.at(-1)!;
    removeNeedlessEscapes(last.serialized, last.node, codec); // still cached
    expect(counts.parse).toBe(before);
    const first = blocks[0]!;
    removeNeedlessEscapes(first.serialized, first.node, codec); // evicted
    expect(counts.parse).toBe(before + 1);
  });
});

describe("saving an edited block with many escapes", () => {
  it("costs a few parses, and a second save of the same text costs only the proof", () => {
    const text = `# Notes\n\n${LIST}\n\nLast paragraph.\n`;
    const opened = openDocument(text, shared);
    if (!opened.ok) throw new Error("gated");
    // Type at the end of the first list item.
    let at = -1;
    opened.doc.descendants((node, pos) => {
      if (at < 0 && node.isTextblock && node.textContent.startsWith("item_0")) at = pos + node.nodeSize - 1;
      return at < 0;
    });
    const edited = new Transform(opened.doc).insert(at, opened.doc.type.schema.text(" edited")).doc;
    const { codec, counts } = counting();
    const saved = saveWithProof(edited, opened.baseline, codec);
    expect(saved.proof).not.toBeNull();
    expect(counts.parse).toBeLessThanOrEqual(18); // 0.1.0: 42
    expect(saved.text).toContain("- item_0 with some_name [0] edited\n");
    expect(saved.text).toContain("# Notes\n\n");
    expect(saved.text.endsWith("\n\nLast paragraph.\n")).toBe(true);

    const again = counts.parse;
    expect(saveWithProof(edited, opened.baseline, codec).text).toBe(saved.text);
    expect(counts.parse - again).toBe(1); // the final proof is never skipped
  });
});

/** 0.1.0's removeNeedlessEscapes, kept as the bar: all at once, then one at a time, 40 tries. */
function as010(markdown: string, node: PMNode, codec: MarkdownCodec): string {
  const ESCAPE = /\\([[\]_*~`])/g;
  const keeps = (candidate: string) => reparsesWith(codec, candidate, node);
  const all = markdown.replace(ESCAPE, "$1");
  if (all !== markdown && keeps(all)) return all;
  let out = markdown;
  let from = 0;
  for (let tries = 0; tries < 40; tries += 1) {
    ESCAPE.lastIndex = from;
    const match = ESCAPE.exec(out);
    if (!match) break;
    const candidate = out.slice(0, match.index) + out.slice(match.index + 1);
    if (keeps(candidate)) {
      out = candidate;
      from = match.index + 1;
    } else {
      from = match.index + 2;
    }
  }
  return out;
}

function reparsesWith(codec: MarkdownCodec, text: string, node: PMNode): boolean {
  const nodes = contentNodes(codec.parse(text));
  return nodes.length === 1 && nodes[0]!.eq(node);
}

describe("blocks where most escapes are needed", () => {
  it("30 literal *pairs*: no more escapes left than 0.1.0 (the group split left 50, 0.1.0 40)", () => {
    const { node, serialized } = block(Array.from({ length: 30 }, (_, i) => `\\*a${i}\\*`).join(" "));
    expect(escapes(serialized)).toBe(60);
    const old = as010(serialized, node, shared);
    const { codec, counts } = counting();
    const out = removeNeedlessEscapes(serialized, node, codec);
    expect(escapes(old)).toBe(40);
    expect(escapes(out)).toBeLessThanOrEqual(40);
    expect(counts.parse).toBeLessThanOrEqual(MAX_ESCAPE_PARSES);
    expect(MAX_ESCAPE_PARSES).toBe(40 + SPARE_ESCAPE_PARSES); // 0.1.0: 41
    expect(reparsesTo(out, node)).toBe(true);
  });

  it("never leaves more escapes than 0.1.0, from sparse to dense", () => {
    let seed = 11;
    const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const needless = ["snake_case", "[x]", "a_b_c", "word", "**bold**", "~~gone~~", "\\[!NOTE\\]"];
    const needed = ["\\*lit\\*", "\\`tick\\`", "\\_u\\_"];
    for (let round = 0; round < 60; round++) {
      const length = 5 + Math.floor(random() * 100);
      const density = random();
      const words = Array.from({ length }, () => (random() < density ? needed : needless)[Math.floor(random() * 3)]!);
      const { node, serialized } = block(words.join(" "));
      const old = as010(serialized, node, shared);
      const { codec, counts } = counting();
      const out = removeNeedlessEscapes(serialized, node, codec);
      expect(reparsesTo(out, node), words.join(" ")).toBe(true);
      expect(escapes(out), words.join(" ")).toBeLessThanOrEqual(escapes(old));
      expect(counts.parse).toBeLessThanOrEqual(MAX_ESCAPE_PARSES);
    }
  });
});
