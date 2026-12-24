// What one block needs to know about the rest of its file. `[text][docs]` is a link only
// when some line says `[docs]: https://…`, and `[^1]` a footnote only when one says
// `[^1]: …`. A block parsed by itself has to be told.
import type { Node as PMNode } from "@tiptap/pm/model";
import { definitionLabel, referenceLabel, type ParseContext } from "../editor/marked";

interface Names {
  defined: string[];
  used: string[];
}

const NONE: Names = { defined: [], used: [] };
// Nodes never change, so their names never do either.
const known = new WeakMap<PMNode, Names>();

function namesIn(block: PMNode): Names {
  const before = known.get(block);
  if (before) return before;
  let names = NONE;
  const add = (list: keyof Names, name: string | null) => {
    if (name === null) return;
    if (names === NONE) names = { defined: [], used: [] };
    names[list].push(name);
  };
  const visit = (node: PMNode) => {
    if (node.attrs.kind === "definition" || node.attrs.kind === "footnote") add("defined", definitionLabel(node.attrs.raw));
    else if (node.attrs.kind === "reference") add("used", referenceLabel(node.attrs.raw));
  };
  visit(block);
  block.descendants(visit);
  known.set(block, names);
  return names;
}

/**
 * For a file with exactly these blocks: what to tell a parse of the whole file (`file`),
 * and of a part of it (`part`).
 *
 * Even the whole file doesn't say that the user deleted a definition. The references to it
 * stay as they are, in the editor (an undo brings the link back) and in the file.
 */
export function contextOf(blocks: readonly PMNode[]): { file: ParseContext; part: ParseContext } {
  const defined = new Set<string>();
  const missing = new Set<string>();
  const sources = new Set<string>();
  for (const block of blocks) {
    for (const name of namesIn(block).defined) defined.add(name);
    if (block.attrs.kind === "source") sources.add(block.attrs.raw);
  }
  for (const block of blocks) for (const name of namesIn(block).used) if (!defined.has(name)) missing.add(name);
  return { file: { labels: missing, sources }, part: { labels: [...defined, ...missing], sources } };
}
