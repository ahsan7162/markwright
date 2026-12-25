// The file changed while the user had unsaved edits: what another program changed, and where it
// goes in the user's document. Blocks both changed are clashes, which only the user can settle.
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { isContent } from "../fidelity/document";
import { withAddresses } from "../fidelity/addresses";
import { HAS_ITEMS } from "../fidelity/merge";
import { allLookSame, hunksOf, looksSame, newId, positions, putBack, replaceDifference, words, type Change, type Hunk, type Placed } from "./outside-changes";

/** Places are those in the user's document. */
type Step = { from: number; to: number; nodes: readonly PMNode[] } | { at: number; attrs: Record<string, unknown> };

export interface Merge {
  /** What the other program did where the user did nothing, from the top. */
  steps: Step[];
  /** What both did. The user's version is in the document; `old` is the other one. */
  clashes: Change[];
  /** What tells each clash from the others, for the same two files. */
  keys: string[];
}

/** How an element is written. Never worth a question. */
const STYLE = new Set(["written", "gap", "indent", "loose", "marker"]);

/** Each attribute from the one who changed it. Null when both did, differently. */
function mergeAttrs(base: PMNode, mine: PMNode, theirs: PMNode): Record<string, unknown> | null {
  const attrs: Record<string, unknown> = { ...mine.attrs };
  for (const name of Object.keys(attrs)) {
    const [old, own, other] = [base, mine, theirs].map((node) => JSON.stringify(node.attrs[name]));
    if (own === old) attrs[name] = theirs.attrs[name];
    else if (other !== old && other !== own && !STYLE.has(name)) return null;
  }
  return attrs;
}

interface Group {
  from: number;
  to: number;
  mine: Hunk[];
  theirs: Hunk[];
}

/** The changes of both, from the top: together when they change the same blocks of `base`. Side by side isn't the same. */
function groups(mine: readonly Hunk[], theirs: readonly Hunk[]): Group[] {
  const all = [...mine.map((hunk) => ({ hunk, side: "mine" as const })), ...theirs.map((hunk) => ({ hunk, side: "theirs" as const }))];
  // What is only added goes before what stands there, and the user's own first.
  all.sort((a, b) => a.hunk.i - b.hunk.i || Number(a.hunk.iEnd > a.hunk.i) - Number(b.hunk.iEnd > b.hunk.i));
  const out: Group[] = [];
  for (const { hunk, side } of all) {
    const last = out[out.length - 1];
    if (last && hunk.i < last.to) last.to = Math.max(last.to, hunk.iEnd);
    else out.push({ from: hunk.i, to: hunk.iEnd, mine: [], theirs: [] });
    out[out.length - 1]![side].push(hunk);
  }
  return out;
}

const join = (a: Group, b: Group): Group => ({ from: a.from, to: b.to, mine: [...a.mine, ...b.mine], theirs: [...a.theirs, ...b.theirs] });

/** `decided`: the clashes the user has settled. The document has what they want there. */
export function threeWay(base: PMNode, mine: PMNode, theirs: PMNode, decided: ReadonlySet<string>): Merge {
  return walk(base.children.filter(isContent), positions(mine, 0).map(({ node, at }) => ({ node: withAddresses(node), at })), mine.content.size, mine.type.name, theirs.children.filter(isContent), "", decided);
}

function walk(base: readonly PMNode[], mine: readonly Placed[], end: number, parent: string, theirs: readonly PMNode[], path: string, decided: ReadonlySet<string>): Merge {
  const own = hunksOf(base, mine.map(({ node }) => node), looksSame);
  // Any difference: how the other program writes something is its change, too.
  const other = hunksOf(base, theirs, (a, b) => a.eq(b));

  /** Where the block of `base` at `index` is in the document. `after`: below what was added there. */
  const find = (index: number, after: boolean) =>
    own.reduce((at, { i, iEnd, j, jEnd }) => (i < index || (after && iEnd === index) ? at + (jEnd - j) - (iEnd - i) : at), index);
  const place = (index: number) => mine[index]?.at ?? end;

  /** The blocks of a group: before, in the document, and in the other version. */
  const blocksOf = (group: Group) => {
    const added = group.from === group.to && !group.mine.length;
    const [first, last] = [find(group.from, !group.mine.some(({ i, iEnd }) => i === iEnd && i === group.from)), find(group.to, added || group.mine.some(({ i, iEnd }) => i === iEnd && i === group.to))];
    const [top, bottom] = [group.theirs[0], group.theirs[group.theirs.length - 1]];
    return {
      from: place(first),
      to: last > first ? mine[last - 1]!.at + mine[last - 1]!.node.nodeSize : place(first),
      before: base.slice(group.from, group.to),
      ours: mine.slice(first, last).map(({ node }) => node),
      nodes: top && bottom ? theirs.slice(top.j - (top.i - group.from), bottom.jEnd + (group.to - bottom.iEnd)) : [],
    };
  };

  /** Whether words went from `a` to `b`, right below it, or back: one side split a block, say, or joined two. */
  const textMoved = (a: Group, b: Group): boolean =>
    ([["mine", mine.map(({ node }) => node)], ["theirs", theirs]] as const).some(([side, after]) => {
      const [above, below] = [a[side][a[side].length - 1], b[side][0]];
      if (!above || !below || above.iEnd !== below.i) return false;
      const wordsIn = (nodes: readonly PMNode[]) => new Set(nodes.flatMap((node) => [...words(node)]));
      const [[was, is], [wasBelow, isBelow]] = [above, below].map(({ i, iEnd, j, jEnd }) => [wordsIn(base.slice(i, iEnd)), wordsIn(after.slice(j, jEnd))] as const) as [[Set<string>, Set<string>], [Set<string>, Set<string>]];
      const went = (from: Set<string>, left: Set<string>, had: Set<string>, to: Set<string>) => [...from].some((word) => !left.has(word) && to.has(word) && !had.has(word));
      return went(was, is, wasBelow, isBelow) || went(wasBelow, isBelow, was, is);
    });

  /** Null: a clash. */
  const merge = (group: Group): Merge | null => {
    const out: Merge = { steps: [], clashes: [], keys: [] };
    if (!group.theirs.length) return out;
    const { from, to, before, ours, nodes } = blocksOf(group);
    if (!group.mine.length) {
      // Both added the very same: once is enough.
      const twin = from === to && own.find(({ i, iEnd, j, jEnd }) => i === group.from && iEnd === i && allLookSame(mine.slice(j, jEnd).map(({ node }) => node), nodes));
      out.steps.push({ from: twin ? place(twin.j) : from, to, nodes });
      return out;
    }
    if (allLookSame(nodes, before)) return out;
    if (allLookSame(ours, nodes)) {
      out.steps.push({ from, to, nodes });
      return out;
    }
    if (ours.length !== 1 || nodes.length !== 1 || before.length !== 1 || !HAS_ITEMS.has(before[0]!.type.name)) return null;
    // Item by item.
    const [old, yours, their] = [before[0]!, ours[0]!, nodes[0]!];
    const attrs = old.type === yours.type && old.type === their.type ? mergeAttrs(old, yours, their) : null;
    if (!attrs) return null;
    const inner = walk(old.children, positions(yours, from + 1), to - 1, yours.type.name, their.children, `${path}${group.from}/`, decided);
    const shares = (node: PMNode) => node.children.some((item) => old.children.some((was) => looksSame(was, item)));
    if (inner.clashes.length && !(shares(yours) && shares(their))) return null;
    if (JSON.stringify(attrs) !== JSON.stringify(yours.attrs)) inner.steps.push({ at: from, attrs });
    return inner;
  };

  const all = groups(own, other).map((group) => ({ group, merged: merge(group) }));
  for (let i = 0; i < all.length; i += 1) {
    if (all[i]!.merged) continue;
    // Text that moved to or from a neighbour must not be lost or doubled: one choice for both.
    while (all[i + 1] && textMoved(all[i]!.group, all[i + 1]!.group)) all.splice(i, 2, { group: join(all[i]!.group, all[i + 1]!.group), merged: null });
    for (; i > 0 && textMoved(all[i - 1]!.group, all[i]!.group); i -= 1) all.splice(i - 1, 2, { group: join(all[i - 1]!.group, all[i]!.group), merged: null });
  }

  const out: Merge = { steps: [], clashes: [], keys: [] };
  for (const { group, merged } of all) {
    if (merged) {
      out.steps.push(...merged.steps);
      out.clashes.push(...merged.clashes);
      out.keys.push(...merged.keys);
      continue;
    }
    const key = `${path}${group.from}-${group.to}`;
    if (decided.has(key)) continue;
    const { from, to, nodes } = blocksOf(group);
    out.clashes.push({ id: newId(), from, to, parent, old: nodes });
    out.keys.push(key);
  }
  return out;
}

/** Do what the other program did. The rest of the document, and the caret in it, stay as they are. */
export function applySteps(tr: Transaction, steps: readonly Step[]) {
  for (const step of [...steps].reverse()) {
    if ("attrs" in step) {
      tr.setNodeMarkup(step.at, null, step.attrs);
      continue;
    }
    const { from, to, nodes } = step;
    const node = tr.doc.nodeAt(from);
    if (nodes.length === 1 && node && from + node.nodeSize === to && node.sameMarkup(nodes[0]!)) replaceDifference(tr, from + 1, node, nodes[0]!);
    else putBack(tr, { from, to, old: nodes });
  }
}
