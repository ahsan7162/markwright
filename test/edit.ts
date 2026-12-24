// Open a Markdown text, change its document the way typing would, and save it.
import type { Node as PMNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { openDocument, saveWithProof, sharedCodec, type Editable } from "../fidelity/document";

export const codec = sharedCodec();

export function openText(text: string): Editable {
  const opened = openDocument(text, codec);
  if (!opened.ok) throw new Error(`gated: ${opened.reason}`);
  return opened;
}

/** The document position right after `find`, which must be in one text node. */
export function after(doc: PMNode, find: string): number {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text!.includes(find)) at = pos + node.text!.indexOf(find) + find.length;
  });
  if (at < 0) throw new Error(`no text "${find}" in ${doc}`);
  return at;
}

/** The end of the first text block of type `type`. */
export function endOf(doc: PMNode, type: string): number {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at < 0 && node.type.name === type) at = pos + node.nodeSize - 1;
  });
  if (at < 0) throw new Error(`no ${type} in ${doc}`);
  return at;
}

/** Save `text` after `change`. Throws when the save's read-back check failed. */
export function edit(text: string, change: (tr: Transform, doc: PMNode) => unknown): string {
  const opened = openText(text);
  const tr = new Transform(opened.doc);
  change(tr, opened.doc);
  tr.doc.check();
  const saved = saveWithProof(tr.doc, opened.baseline, codec);
  if (!saved.proven) throw new Error(`not proven:\n${saved.text}`);
  return saved.text;
}

/** Save `text` after typing `typed` right after `find`. */
export const typeAfter = (text: string, find: string, typed: string) => edit(text, (tr, doc) => tr.insert(after(doc, find), codec.schema.text(typed)));

/** Save `text` after typing `typed` at the end of the first text block of type `type`. */
export const typeAtEnd = (text: string, typed: string, type = "paragraph") => edit(text, (tr, doc) => tr.insert(endOf(doc, type), codec.schema.text(typed)));
