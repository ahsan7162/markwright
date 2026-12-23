// What one block needs to know about the rest of its file. `[text][docs]` is a link only
// when some line says `[docs]: https://…`. A block parsed by itself has to be told.
import type { Node as PMNode } from "@tiptap/pm/model";
import { definitionLabel, referenceLabel } from "../editor/marked";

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
    if (node.attrs.kind === "definition") add("defined", definitionLabel(node.attrs.raw));
    else if (node.attrs.kind === "reference") add("used", referenceLabel(node.attrs.raw));
  };
  visit(block);
  block.descendants(visit);
  known.set(block, names);
  return names;
}

export interface References {
  /** Every name the blocks define or use. */
  all: ReadonlySet<string>;
  /**
   * Names used but not defined: the user deleted the definition. Those references stay as
   * they are, in the editor (an undo brings the link back) and in the file.
   */
  missing: ReadonlySet<string>;
}

export function referencesIn(blocks: readonly PMNode[]): References {
  const defined = new Set<string>();
  const missing = new Set<string>();
  for (const block of blocks) for (const name of namesIn(block).defined) defined.add(name);
  for (const block of blocks) for (const name of namesIn(block).used) if (!defined.has(name)) missing.add(name);
  return { all: new Set([...defined, ...missing]), missing };
}
