import { readdirSync, readFileSync } from "node:fs";
import { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createExtensions } from "../editor/extensions";
import { contentNodes, createCodec, openDocument, saveWithProof, saveWithRemoteProof, sharedCodec, type Editable, type MarkdownCodec } from "../fidelity/document";
import { blockDelta, createProver, PROOF_TIMEOUT_MS, setProofPortFactory } from "../fidelity/proof-client";
import { splitFile } from "../fidelity/text";
import { fakeWorker } from "./fake-worker";

const dir = `${process.cwd()}/test/corpus/`;
const files = readdirSync(dir).filter((name) => name.endsWith(".md")).sort();

/** The editor's codec: its own schema, as in the app, unlike the worker's shared one. */
function editorCodec() {
  const inner = createCodec(new Editor({ element: null, extensions: createExtensions(), content: { type: "doc", content: [{ type: "paragraph" }] } }));
  const parsed: string[] = [];
  const codec: MarkdownCodec = { ...inner, parse: (markdown) => (parsed.push(markdown), inner.parse(markdown)) };
  return { codec, parsed };
}

const typed = (doc: PMNode, pos: number) => new Transform(doc).insert(pos, doc.type.schema.text(" edited")).doc;

function textblockEnds(doc: PMNode): number[] {
  const ends: number[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock && node.type.name !== "codeBlock") ends.push(pos + node.nodeSize - 1);
    return !node.isTextblock;
  });
  return ends;
}

const EDITS: Record<string, (doc: PMNode) => PMNode> = {
  unedited: (doc) => doc,
  "edit the first textblock": (doc) => typed(doc, textblockEnds(doc)[0]!),
  "edit the last textblock": (doc) => typed(doc, textblockEnds(doc).at(-1)!),
  "delete the first block": (doc) => new Transform(doc).delete(0, doc.child(0).nodeSize).doc,
  "append a paragraph": (doc) => new Transform(doc).insert(doc.content.size, doc.type.schema.nodes.paragraph!.create(null, doc.type.schema.text("New *paragraph* [x]"))).doc,
};

afterEach(() => {
  setProofPortFactory(null);
  vi.useRealTimers();
});

describe("save proof in a worker", () => {
  it("gives exactly the main thread's save, without parsing the body on the main thread", async () => {
    const worker = fakeWorker();
    const main = editorCodec();
    let proven = 0;
    for (const name of files) {
      const opened = openDocument(readFileSync(dir + name, "utf8"), main.codec);
      if (!opened.ok) continue;
      for (const [label, edit] of Object.entries(EDITS)) {
        const doc = edit(opened.doc);
        const prover = createProver();
        const expected = saveWithProof(doc, opened.baseline, main.codec);
        main.parsed.length = 0;
        worker.workerParses.length = 0;
        const saved = await saveWithRemoteProof(doc, opened.baseline, main.codec, prover.prove);
        expect(saved.text, `${name}: ${label}`).toBe(expected.text);
        const body = splitFile(saved.text).body;
        if (saved.text !== opened.baseline.original) {
          // The whole new body was parsed once, in the worker, never here.
          expect(worker.workerParses.filter((markdown) => markdown === body), `${name}: ${label}`).toHaveLength(1);
          expect(main.parsed.filter((markdown) => markdown === body), `${name}: ${label}`).toHaveLength(0);
        }
        if (saved.proof) {
          proven += 1;
          // Re-baselining from the worker's proof gives what a fresh open gives.
          const hinted = openDocument(saved.text, main.codec, { previous: opened.baseline, parsed: saved.proof });
          const fresh = openDocument(saved.text, main.codec);
          expect(hinted.ok && fresh.ok).toBe(true);
          if (hinted.ok && fresh.ok) {
            expect(hinted.baseline.canonical).toBe(fresh.baseline.canonical);
            expect(hinted.baseline.segments.map((s) => s.raw)).toEqual(fresh.baseline.segments.map((s) => s.raw));
            hinted.baseline.segments.forEach((segment, i) => segment.nodes.forEach((node, k) => expect(node.eq(fresh.baseline.segments[i]!.nodes[k]!)).toBe(true)));
          }
        }
        prover.close();
      }
    }
    expect(proven).toBeGreaterThan(20);
  });

  it("sends only the blocks that changed since the last copy", async () => {
    const worker = fakeWorker();
    const main = editorCodec();
    const sections = Array.from({ length: 60 }, (_, i) => `## Section ${i}\n\nParagraph ${i}.`).join("\n\n") + "\n";
    const opened = openDocument(sections, main.codec) as Editable;
    const prover = createProver({
      idle: (run) => {
        const handle = setTimeout(run, 0);
        return () => clearTimeout(handle);
      },
    });
    prover.warm(opened.doc);
    await vi.waitFor(() => expect(worker.sent.some((m) => m.type === "sync" && m.final)).toBe(true));
    const copied = worker.sent.filter((m) => m.type === "sync").flatMap((m) => (m.type === "sync" ? m.ops : []));
    expect(copied).toHaveLength(120); // the first copy: every block once

    const edited = typed(opened.doc, textblockEnds(opened.doc)[41]!);
    worker.sent.length = 0;
    const saved = await saveWithRemoteProof(edited, opened.baseline, main.codec, prover.prove);
    expect(saved.text).toBe(sections.replace("Paragraph 20.", "Paragraph 20. edited"));
    const sync = worker.sent.find((m) => m.type === "sync")!;
    expect(sync.type === "sync" && sync.ops).toEqual([[0, 41], expect.objectContaining({ type: "paragraph" }), [42, 78]]);
  });

  it("splits the first copy of a large document into idle-time slices", async () => {
    const worker = fakeWorker();
    const blocks = Array.from({ length: 300 }, (_, i) => `Paragraph ${i} with **bold** and \`code\`.`).join("\n\n") + "\n";
    const opened = openDocument(blocks, editorCodec().codec) as Editable;
    let idle = 0;
    const prover = createProver({
      idle: (run) => {
        idle += 1;
        const handle = setTimeout(run, 0);
        return () => clearTimeout(handle);
      },
      sliceMs: 0, // one block per slice
    });
    prover.warm(opened.doc);
    await vi.waitFor(() => expect(worker.sent.some((m) => m.type === "sync" && m.final)).toBe(true), { timeout: 5000 });
    const parts = worker.sent.filter((m) => m.type === "sync");
    expect(parts.flatMap((m) => (m.type === "sync" ? m.ops : []))).toHaveLength(300);
    expect(parts).toHaveLength(300);
    expect(idle).toBe(300); // each slice in its own idle callback, none in one long task
  });

  it("blockDelta keeps moved and untouched blocks by identity", () => {
    const opened = openDocument("A\n\nB\n\nC\n\nD\n", sharedCodec()) as Editable;
    const [a, b, c, d] = contentNodes(opened.doc);
    const x = opened.doc.type.schema.nodes.paragraph!.create();
    expect(blockDelta([a!, b!, c!, d!], [a!, c!, b!, x, d!])).toEqual([[0, 1], [2, 1], [1, 1], x.toJSON(), [3, 1]]);
    expect(blockDelta([a!, b!], [a!, b!])).toEqual([[0, 2]]);
    expect(blockDelta([a!, b!], [])).toEqual([]);
  });
});

describe("save proof fallbacks", () => {
  const TEXT = "# Title\n\nFirst paragraph.\n\n- a point\n- another\n\nLast paragraph.\n";

  async function saveEdited(proverFactory = () => createProver()) {
    const main = editorCodec();
    const opened = openDocument(TEXT, main.codec) as Editable;
    const doc = typed(opened.doc, textblockEnds(opened.doc)[1]!);
    const expected = saveWithProof(doc, opened.baseline, main.codec);
    main.parsed.length = 0;
    const prover = proverFactory();
    const saved = await saveWithRemoteProof(doc, opened.baseline, main.codec, prover.prove);
    expect(saved).toEqual(expected);
    expect(saved.text).toBe(TEXT.replace("First paragraph.", "First paragraph. edited"));
    return { mainParsedBody: main.parsed.includes(splitFile(saved.text).body), prover };
  }

  it("proves on the main thread when there is no Worker", async () => {
    setProofPortFactory(null); // the real factory; jsdom has no Worker
    expect(typeof Worker).toBe("undefined");
    expect((await saveEdited()).mainParsedBody).toBe(true);
  });

  it("proves on the main thread when the worker script fails, and stops using it", async () => {
    const worker = fakeWorker({ crash: true });
    expect((await saveEdited()).mainParsedBody).toBe(true);
    await vi.waitFor(() => expect(worker.port.terminated).toBe(true));
    worker.sent.length = 0;
    expect((await saveEdited()).mainParsedBody).toBe(true);
    expect(worker.sent).toHaveLength(0);
  });

  it("proves on the main thread when the worker takes too long", async () => {
    vi.useFakeTimers();
    const worker = fakeWorker({ silent: true });
    const main = editorCodec();
    const opened = openDocument(TEXT, main.codec) as Editable;
    const doc = typed(opened.doc, textblockEnds(opened.doc)[1]!);
    main.parsed.length = 0;
    const pending = saveWithRemoteProof(doc, opened.baseline, main.codec, createProver().prove);
    await vi.advanceTimersByTimeAsync(PROOF_TIMEOUT_MS - 1);
    expect(main.parsed).toHaveLength(0); // still waiting for the worker
    await vi.advanceTimersByTimeAsync(1);
    const saved = await pending;
    expect(saved).toEqual(saveWithProof(doc, opened.baseline, main.codec));
    expect(worker.port.terminated).toBe(true);
  });

  it("a proof that fails in the worker is never taken on trust: the main thread's chain decides", async () => {
    fakeWorker({ lie: (reply) => ("answer" in reply ? { ...reply, answer: { ...reply.answer, ok: false, same: false } } : reply) });
    expect((await saveEdited()).mainParsedBody).toBe(true);
  });

  it("a body that really fails the proof is not written as is", async () => {
    const worker = fakeWorker();
    const main = editorCodec();
    const opened = openDocument("1. a\n\nPara\n", main.codec) as Editable;
    const s = main.codec.schema;
    const list = s.nodes.orderedList!.create(null, s.nodes.listItem!.create(null, s.nodes.paragraph!.create(null, s.text("b"))));
    const doc = new Transform(opened.doc).replaceWith(opened.doc.child(0).nodeSize, opened.doc.content.size, list).doc;
    const saved = await saveWithRemoteProof(doc, opened.baseline, main.codec, createProver().prove);
    const answers = worker.sent.filter((m) => m.type === "prove");
    expect(answers).toHaveLength(1);
    expect(saved).toEqual(saveWithProof(doc, opened.baseline, main.codec)); // the same fallback chain as before
    expect(saved.proven).toBe(false);
  });

  it("a closed prover answers nothing, so its editor's last flush proves on the main thread", async () => {
    const worker = fakeWorker();
    const { mainParsedBody } = await saveEdited(() => {
      const prover = createProver();
      prover.close();
      return prover;
    });
    expect(mainParsedBody).toBe(true);
    expect(worker.sent.filter((m) => m.type === "prove")).toHaveLength(0);
  });

  it("a copy that doesn't match the editor's document is never proven against", async () => {
    const worker = fakeWorker();
    const main = editorCodec();
    const opened = openDocument(TEXT, main.codec) as Editable;
    const doc = typed(opened.doc, textblockEnds(opened.doc)[1]!);
    const prover = createProver();
    // Corrupt the copy: the worker's checks see a different block count and refuse it.
    const real = worker.port.postMessage.bind(worker.port);
    worker.port.postMessage = (message) => real(message.type === "sync" ? { ...message, count: message.count + 1 } : message);
    const saved = await saveWithRemoteProof(doc, opened.baseline, main.codec, prover.prove);
    expect(saved).toEqual(saveWithProof(doc, opened.baseline, main.codec));
    expect(worker.port.terminated).toBe(true); // a whole copy it couldn't use: stop using the worker
  });
});
