// Blocks as the handle beside the text takes them: a top-level one, or one item of a list.
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import { TextSelection, type Transaction } from "@tiptap/pm/state";
import type { Transform } from "@tiptap/pm/transform";
import { markerOf } from "../fidelity/style";

interface Move {
  from: number;
  to: number;
  by: number;
}
const MOVED = "bbmdMoved";
/** The last moves, newest first. An undo doesn't say that it takes one back. */
const moves: { before: PMNode; after: PMNode; move: Move }[] = [];
const MAX_MOVES = 20;
const known = new WeakMap<Transaction, Move | null>();
/** The block that `tr` moves, also when it undoes that, or does it again. */
function moveOf(tr: Transaction): Move | null {
  let move = (tr.getMeta(MOVED) as Move | undefined) ?? known.get(tr);
  if (move !== undefined) return move;
  move = null;
  if (isHistoryTransaction(tr)) {
    const { before, doc } = tr;
    const undone = moves.find((one) => one.after.eq(before) && one.before.eq(doc))?.move;
    move = undone ? { from: undone.from + undone.by, to: undone.to + undone.by, by: -undone.by } : (moves.find((one) => one.before.eq(before) && one.after.eq(doc))?.move ?? null);
  }
  known.set(tr, move);
  return move;
}
export const isMove = (tr: Transaction) => moveOf(tr) !== null;
/** Mapped, all in a moved block seems deleted. How much further this part of the document is, when it was in one. */
export function movedBy(tr: Transform, from: number, to: number): number | null {
  const move = "getMeta" in tr ? moveOf(tr as Transaction) : null;
  return move && (from < to ? from >= move.from && to <= move.to : from > move.from && to < move.to) ? move.by : null;
}

const STEP = "bbmdBlockStep";
/** What the handle does is a step of its own for ⌘Z, which gets back the exact source of what it took away. */
export const blockStep = (tr: Transaction) => closeHistory(tr).setMeta(STEP, true);
export const isBlockStep = (tr: Transaction) => !!tr.getMeta(STEP);

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);
export const isList = (node: PMNode | null | undefined) => !!node && LISTS.has(node.type.name);
/** Whether `node` is a list that has items of this kind. */
const takes = (node: PMNode | null | undefined, item: PMNode) => isList(node) && node!.firstChild?.type === item.type;

/** The block that starts here, with the list that is empty without it. */
function rangeOf(doc: PMNode, pos: number): { from: number; to: number } {
  const $pos = doc.resolve(pos);
  if (isList($pos.parent) && $pos.parent.childCount === 1) return { from: $pos.before(), to: $pos.after() };
  return { from: pos, to: pos + $pos.nodeAfter!.nodeSize };
}

/** Remove the block at `pos`. Two lists that come together are one: Markdown can't tell them apart. */
export function deleteBlock(tr: Transform, pos: number) {
  const { from, to } = rangeOf(tr.doc, pos);
  tr.delete(from, to);
  const { nodeBefore: above, nodeAfter: below } = tr.doc.resolve(from);
  if (isList(above) && above!.type === below?.type && (!markerOf(above!) || !markerOf(below) || markerOf(above!) === markerOf(below))) tr.join(from);
}

/** Where the top-level block starts that this position is in, or beside. */
const topOf = ($pos: ResolvedPos) => ($pos.depth ? $pos.before(1) : $pos.nodeAfter ? $pos.pos : $pos.pos - $pos.nodeBefore!.nodeSize);

/** Where the block starts that this position is in: the innermost item, else the top-level block. What is in a quote belongs to the quote. */
export function blockAt($pos: ResolvedPos): number {
  let start = topOf($pos);
  for (let depth = 1; isList($pos.node(depth)) && $pos.depth > depth; depth += 2) start = $pos.before(depth + 1);
  return start;
}

/** The block near this position that the one at `from` can go beside. For an item that is one of its kind, else a top-level block. */
export function neighborAt($pos: ResolvedPos, from: number): number {
  const $from = $pos.doc.resolve(from);
  if (!isList($from.parent)) return topOf($pos);
  let near = topOf($pos);
  for (let depth = 1; isList($pos.node(depth)) && $pos.depth > depth; depth += 2) if ($pos.node(depth + 1).type === $from.nodeAfter!.type) near = $pos.before(depth + 1);
  return near;
}

/** Where the block at `from` goes, above or below the one at `near`. `past`: also below the items inside that. Null when it is there already, or can't. */
export function placeBeside(doc: PMNode, from: number, near: number, below: boolean, past = false): number | null {
  const [$from, $near] = [doc.resolve(from), doc.resolve(near)];
  const [node, beside] = [$from.nodeAfter!, $near.nodeAfter!];
  const end = from + node.nodeSize;
  if (near >= from && near < end) return null;
  let to = below ? near + beside.nodeSize : near;
  if (isList($near.parent)) {
    // Right below an item's own line are the items inside it.
    if (below && !past && beside.childCount > 1 && takes(beside.child(1), node)) to = near + beside.child(0).nodeSize + 2;
  } else if (isList($from.parent)) {
    const $to = doc.resolve(to);
    if (takes($to.nodeBefore, node)) to -= 1;
    else if (takes($to.nodeAfter, node)) to += 1;
  }
  return to === from || to === end ? null : to;
}

/** Move the block at `from` to a place of `placeBeside`. */
export function moveBlock(tr: Transaction, from: number, to: number): Transaction {
  const { selection } = tr;
  const $from = tr.doc.resolve(from);
  const [node, list] = [$from.nodeAfter!, $from.parent];
  const alone = isList(list) && !isList(tr.doc.resolve(to).parent); // it needs a list of its own there
  // The same node, so that a save finds its source.
  tr.insert(to, alone ? list.type.create(list.attrs, node) : node);
  const steps = tr.steps.length;
  deleteBlock(tr, tr.mapping.map(from));
  const move: Move = { from, to: from + node.nodeSize, by: tr.mapping.slice(steps).map(to + (alone ? 1 : 0)) - from };
  if (selection instanceof TextSelection && selection.from > move.from && selection.to < move.to) tr.setSelection(TextSelection.create(tr.doc, selection.anchor + move.by, selection.head + move.by));
  moves.unshift({ before: tr.before, after: tr.doc, move });
  moves.length = Math.min(moves.length, MAX_MOVES);
  return tr.setMeta(MOVED, move);
}

export function duplicateBlock(tr: Transform, pos: number) {
  const node = tr.doc.nodeAt(pos)!;
  tr.insert(pos + node.nodeSize, node);
}
