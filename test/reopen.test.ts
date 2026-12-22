import { readdirSync, readFileSync } from "node:fs";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { describe, expect, it } from "vitest";
import { openDocument, saveWithProof, sharedCodec, type Editable, type MarkdownCodec, type Opened } from "../fidelity/document";

const dir = `${process.cwd()}/test/corpus/`;
const files = readdirSync(dir).filter((name) => name.endsWith(".md")).sort();
const codec = sharedCodec();

function counting(inner: MarkdownCodec) {
  const counts = { parse: 0, serializedNodes: 0 };
  const wrapped: MarkdownCodec = {
    ...inner,
    parse: (markdown) => (counts.parse++, inner.parse(markdown)),
    serialize: (nodes) => ((counts.serializedNodes += nodes.length), inner.serialize(nodes)),
  };
  return { codec: wrapped, counts };
}

/** Text positions inside the doc's textblocks, first to last. */
function textblockEnds(doc: PMNode): number[] {
  const ends: number[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock && node.type.name !== "codeBlock") ends.push(pos + node.nodeSize - 1);
    return !node.isTextblock;
  });
  return ends;
}

const typed = (doc: PMNode, pos: number) => new Transform(doc).insert(pos, doc.type.schema.text(" edited")).doc;

const EDITS: Record<string, (doc: PMNode) => PMNode> = {
  "edit the first textblock": (doc) => typed(doc, textblockEnds(doc)[0]!),
  "edit the last textblock": (doc) => typed(doc, textblockEnds(doc).at(-1)!),
  "delete the first block": (doc) => new Transform(doc).delete(0, doc.child(0).nodeSize).doc,
  "append a paragraph": (doc) => new Transform(doc).insert(doc.content.size, doc.type.schema.nodes.paragraph!.create(null, doc.type.schema.text("New *paragraph* [x]"))).doc,
};

function expectSameOpen(hinted: Opened, fresh: Opened) {
  expect(hinted.ok).toBe(fresh.ok);
  if (!hinted.ok || !fresh.ok) {
    expect(hinted).toEqual(fresh);
    return;
  }
  const a = hinted.baseline;
  const b = fresh.baseline;
  expect([a.original, a.lead, a.canonical, a.endsWithNewline, a.parts]).toEqual([b.original, b.lead, b.canonical, b.endsWithNewline, b.parts]);
  expect(a.segments.map((s) => [s.raw, s.trail, s.nodes.length])).toEqual(b.segments.map((s) => [s.raw, s.trail, s.nodes.length]));
  a.segments.forEach((segment, i) => segment.nodes.forEach((node, k) => expect(node.eq(b.segments[i]!.nodes[k]!)).toBe(true)));
  expect(hinted.doc.eq(fresh.doc)).toBe(true);
  expect([hinted.body, hinted.frontMatter]).toEqual([fresh.body, fresh.frontMatter]);
}

describe("re-opening after a save", () => {
  const eligible = files.map((name) => [name, openDocument(readFileSync(dir + name, "utf8"))] as const).filter((entry): entry is [string, Editable] => entry[1].ok);

  it("covers the corpus", () => expect(eligible.length).toBeGreaterThanOrEqual(10));

  for (const [label, edit] of Object.entries(EDITS)) {
    it(`gives exactly what a fresh open gives: ${label}`, () => {
      let proofs = 0;
      for (const [, opened] of eligible) {
        const saved = saveWithProof(edit(opened.doc), opened.baseline, codec);
        if (saved.proof) proofs += 1;
        const hinted = openDocument(saved.text, codec, { previous: opened.baseline, parsed: saved.proof });
        expectSameOpen(hinted, openDocument(saved.text, codec));
      }
      expect(proofs).toBeGreaterThan(eligible.length / 2); // the save's parse is really reused
    });
  }

  it("parses only the edited block, not the whole file again", () => {
    const sections = Array.from({ length: 100 }, (_, i) => `## Section ${i}\n\nParagraph ${i} with **bold** and a [link](./x-${i}.md).\n\n- [ ] task ${i}`);
    const text = sections.join("\n\n") + "\n";
    const opened = openDocument(text, codec);
    if (!opened.ok) throw new Error("gated");
    const saved = saveWithProof(typed(opened.doc, textblockEnds(opened.doc)[1]!), opened.baseline, codec);
    expect(saved.proof).not.toBeNull();

    const fresh = counting(codec);
    openDocument(saved.text, fresh.codec);
    const hinted = counting(codec);
    const reopened = openDocument(saved.text, hinted.codec, { previous: opened.baseline, parsed: saved.proof });
    expect(reopened.ok).toBe(true);
    expect(fresh.counts.parse).toBeGreaterThan(600); // every block twice, plus the whole body
    // The edited paragraph: its own parse, its stability check, and the escape check.
    expect(hinted.counts.parse).toBeLessThanOrEqual(4);
    // Nor serialized again: the save's serialization becomes the new canonical text.
    expect(fresh.counts.serializedNodes).toBeGreaterThanOrEqual(600); // every block, then the whole doc
    expect(hinted.counts.serializedNodes).toBeLessThanOrEqual(2);
  });

  it("ignores a proof made for a different body", () => {
    const opened = openDocument("# A\n\nB\n", codec);
    if (!opened.ok) throw new Error("gated");
    const other = codec.parse("# Something else\n");
    const reopened = openDocument("# A\n\nB changed\n", codec, { previous: opened.baseline, parsed: { body: "# A\n\nB\n", doc: other } });
    expectSameOpen(reopened, openDocument("# A\n\nB changed\n", codec));
  });
});
