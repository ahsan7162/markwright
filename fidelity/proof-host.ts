// The Web Worker side of the save proof (proof-client.ts is the other side). It keeps a
// copy of each open editor's document, updated with only the top-level blocks that
// changed, and proves a save's body against that copy with the very code the main
// thread would run (proveBody), so the proof is exactly as strict.
import type { Node as PMNode } from "@tiptap/pm/model";
import { withAddresses } from "./addresses";
import { contentNodes, proveBody, type MarkdownCodec, type ProofAnswer } from "./document";

type Json = ReturnType<PMNode["toJSON"]>;

/** A run of the previous copy's blocks as [start, length], or a new or changed block as JSON. */
export type Op = [number, number] | Json;

export type ToWorker =
  /**
   * Build copy `version` of document `id`: keep runs of copy `base` (null: start empty),
   * add the rest from JSON. A large copy comes in parts; `final` ends it. `count` and
   * `size` are the main thread's document's, checked before the copy is used.
   */
  | { type: "sync"; id: number; version: number; base: number | null; ops: Op[]; final: boolean; count: number; size: number; mdx: boolean }
  /** Prove `body` against copy `version`, and serialize that copy's blocks. */
  | { type: "prove"; id: number; req: number; version: number; body: string }
  | { type: "close"; id: number };

export type FromWorker =
  | { req: number; answer: ProofAnswer }
  /** The copy isn't the one asked for; send a whole new copy. */
  | { req: number; stale: true }
  | { req: number; error: string };

interface Copy {
  codec: MarkdownCodec;
  version: number;
  children: PMNode[];
  doc: PMNode;
}

interface Building {
  version: number;
  children: PMNode[];
  broken: boolean;
}

/** The worker's message handler; a reply goes back for each "prove". */
export function createProofHost(codecFor: (mdx: boolean) => MarkdownCodec): (message: ToWorker) => FromWorker | null {
  const copies = new Map<number, Copy>();
  const building = new Map<number, Building>();

  function sync(message: Extract<ToWorker, { type: "sync" }>) {
    const codec = codecFor(message.mdx);
    const base = copies.get(message.id);
    let next = building.get(message.id);
    if (!next || next.version !== message.version) {
      next = { version: message.version, children: [], broken: message.base !== null && base?.version !== message.base };
      building.set(message.id, next);
    }
    if (!next.broken) {
      try {
        for (const op of message.ops) {
          if (Array.isArray(op)) {
            const [start, length] = op as [number, number];
            for (let i = start; i < start + length; i += 1) next.children.push(base!.children[i]!);
          } else {
            next.children.push(codec.schema.nodeFromJSON(op));
          }
        }
      } catch {
        next.broken = true;
      }
    }
    if (!message.final) return;
    building.delete(message.id);
    copies.delete(message.id);
    if (next.broken) return;
    const doc = codec.schema.topNodeType.create(null, next.children);
    // A copy that doesn't match the editor's document is never used.
    if (doc.childCount === message.count && doc.content.size === message.size) copies.set(message.id, { codec, version: message.version, children: next.children, doc });
  }

  return (message) => {
    if (message.type === "close") {
      copies.delete(message.id);
      building.delete(message.id);
      return null;
    }
    if (message.type === "sync") {
      try {
        sync(message);
      } catch {
        copies.delete(message.id);
        building.delete(message.id);
      }
      return null;
    }
    const copy = copies.get(message.id);
    if (!copy || copy.version !== message.version) return { req: message.req, stale: true };
    try {
      const { codec } = copy;
      const current = contentNodes(copy.doc).map(withAddresses);
      const serialized = codec.serialize(current);
      const { ok, same } = proveBody(message.body, current, codec);
      return { req: message.req, answer: { ok, same, serialized } };
    } catch (error) {
      return { req: message.req, error: String(error) };
    }
  };
}
