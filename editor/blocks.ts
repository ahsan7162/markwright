// Blocks as the handle beside the text and the keys take them: a top-level one, or one item of a list.
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import type { Selection, Transaction } from "@tiptap/pm/state";
import { StepMap, type Transform } from "@tiptap/pm/transform";
import { markerOf } from "../fidelity/style";

interface Move {
  from: number;
  to: number;
  by: number;
}
const MOVED = "bbmdMoved";
/** The last moves, newest first. An undo doesn't say that it takes one back. */
const moves: { before: PMNode; after: PMNode; move: Move }[] = [];
const MAX_MOVES = 100; // as many steps as ⌘Z goes back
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
/** What the handle or a key does with a block is a step of its own for ⌘Z, which gets back the exact source of what it took away. */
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

/** Where the block starts that all of the selection is in. Null when it is in more than one. */
export function blockOf({ $from, $to }: Selection): number | null {
  const start = blockAt($from);
  return $to.pos <= start + $from.doc.nodeAt(start)!.nodeSize ? start : null;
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
    // Into a list like its own there. In a numbered one, a bullet would be a number.
    const $to = doc.resolve(to);
    if ($to.nodeBefore?.type === $from.parent.type) to -= 1;
    else if ($to.nodeAfter?.type === $from.parent.type) to += 1;
  }
  return to === from || to === end ? null : to;
}

/** Where the block at `from` goes, one step up or down: past the one beside it, or out of its list. Null when it can't. */
export function stepFrom(doc: PMNode, from: number, down: boolean): number | null {
  const $from = doc.resolve(from);
  /** The block right above or below the one at `at`. */
  const next = (at: number): number | null => {
    const $edge = doc.resolve(down ? at + doc.nodeAt(at)!.nodeSize : at);
    if (down) return $edge.nodeAfter && $edge.pos;
    return $edge.nodeBefore && $edge.pos - $edge.nodeBefore.nodeSize;
  };
  let near = next(from);
  if (near === null && $from.depth === 1) {
    near = next($from.before());
    const list = near === null ? null : doc.nodeAt(near);
    if (list?.type === $from.parent.type) return down ? near! + 1 : near! + list.nodeSize - 1;
  } else if (near === null && $from.depth > 1) {
    // Beside the item it is in, if that is in a list like its own. A bullet inside a task stays there.
    let depth = $from.depth - 2;
    while (depth > 0 && $from.node(depth).type !== $from.parent.type) depth -= 2;
    if (depth > 0) near = $from.before(depth + 1);
  }
  return near === null ? null : placeBeside(doc, from, near, down, true);
}

/** Take a selection that was in this part of the document along, `by` further. */
function carry(tr: Transaction, selection: Selection, from: number, to: number, by: number) {
  if (selection.from >= from && selection.to <= to) tr.setSelection(selection.map(tr.doc, StepMap.offset(by)));
}

/** Move the block at `from` to a place of `placeBeside` or `stepFrom`. */
export function moveBlock(tr: Transaction, from: number, to: number): Transaction {
  const { selection } = tr;
  const $from = tr.doc.resolve(from);
  const [node, list] = [$from.nodeAfter!, $from.parent];
  const alone = isList(list) && !isList(tr.doc.resolve(to).parent); // it needs a list of its own there
  // The same node, so that a save finds its source.
  tr.insert(to, alone ? list.type.create(list.attrs, node) : node);
  const steps = tr.steps.length;
  deleteBlock(tr, tr.mapping.map(from));
  return moved(tr, selection, { from, to: from + node.nodeSize, by: tr.mapping.slice(steps).map(to + (alone ? 1 : 0)) - from });
}

function moved(tr: Transaction, selection: Selection, move: Move): Transaction {
  carry(tr, selection, move.from, move.to, move.by);
  moves.unshift({ before: tr.before, after: tr.doc, move });
  moves.length = Math.min(moves.length, MAX_MOVES);
  return tr.setMeta(MOVED, move);
}

/** Move the top-level blocks between `from` and `to` to `place`, before a heading or at the end, so no two lists come together. */
export function moveRange(tr: Transaction, from: number, to: number, place: number): Transaction {
  const { selection } = tr;
  tr.insert(place, tr.doc.slice(from, to).content);
  tr.delete(tr.mapping.map(from), tr.mapping.map(to, -1));
  return moved(tr, selection, { from, to, by: place < from ? place - from : place - to });
}

/** Copy the block below itself. A caret in it goes to the copy, which is what the user edits next. */
export function duplicateBlock(tr: Transaction, pos: number): Transaction {
  const { selection } = tr;
  const node = tr.doc.nodeAt(pos)!;
  tr.insert(pos + node.nodeSize, node);
  carry(tr, selection, pos, pos + node.nodeSize, node.nodeSize);
  return tr;
}
