// What another program (an agent, mostly) changed in the open file, block by block: marked in
// the document until the user keeps or undoes it. The marks are the editor's own; the file
// never gets them. Undo is an edit like any other, so ⌘Z and the checked save work as always.
//
// What an agent only suggests is the same the other way round: the document still has the old
// blocks, the marks show the new ones, and to accept is the edit. So nothing suggested is ever
// in the document, or saved, before the user accepts it.
import { Extension } from "@tiptap/core";
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import { DOMSerializer, Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { ReplaceStep, Transform } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { withAddresses } from "../fidelity/addresses";
import { movedBy } from "./blocks";
import { isBroad } from "./notes";
import { blockKey, contentNodes, isContent, matchNodes, type Matchable } from "../fidelity/document";
import { HAS_ITEMS } from "../fidelity/merge";

/** [from, to) in the document now stands where `old` was. Of a suggestion: where `old` would go. */
export interface Change {
  id: number;
  from: number;
  to: number;
  /** The type of the node both ends are in. */
  parent: string;
  old: readonly PMNode[];
  /** Of a suggestion or a clash: its number among all of them. */
  number?: number;
}

/**
 * `outside`: what another program changed, in the document already. `clash`: what both it and the user
 * changed, with the user's version in the document. `suggested`: what an agent suggests.
 * One kind is shown at a time: clashes first, suggestions last.
 */
export type Kind = "outside" | "clash" | "suggested";

interface State {
  changes: readonly Change[];
  kind: Kind;
  /** The changes from outside, while clashes are shown. */
  aside: readonly Change[];
  /** The one the arrows went to. */
  current: number | null;
  marks: DecorationSet;
}

type Action = { changes: readonly Change[]; kind: Kind } | { done: readonly number[] } | { go: number };

const NONE: State = { changes: [], kind: "outside", aside: [], current: null, marks: DecorationSet.empty };
const pluginKey = new PluginKey<State>("bbmdOutsideChanges");
const act = (tr: Transaction, action: Action) => tr.setMeta(pluginKey, action);
/** What `tr` does with the marked changes, if anything. */
export const actionOf = (tr: Transaction) => tr.getMeta(pluginKey) as Action | undefined;

export const outsideChanges = (state: EditorState): readonly Change[] => pluginKey.getState(state)?.changes ?? [];
export const kindOf = (state: EditorState): Kind => pluginKey.getState(state)?.kind ?? "outside";
/** What another program changed and the user has yet to keep or undo, shown now or not. */
export const waiting = (state: EditorState): readonly Change[] => (kindOf(state) === "outside" ? outsideChanges(state) : (pluginKey.getState(state)?.aside ?? []));
export const currentChange = (state: EditorState): number => outsideChanges(state).findIndex(({ id }) => id === pluginKey.getState(state)!.current);

// ---- Finding them

type Compared = Matchable & { node: PMNode };
const compared = (nodes: readonly PMNode[], same: Same): Compared[] =>
  nodes.map((node) => ({ node, eq: (other) => same(node, (other as Compared).node), toJSON: () => look(node) }));

const looks = new WeakMap<PMNode, string>();
/** Blocks that differ only in what a reader doesn't see, such as `*` or `-` for a bullet, are the same. */
export function look(node: PMNode): string {
  let key = looks.get(node);
  if (key === undefined) looks.set(node, (key = blockKey(node).replace(/"marker":"[^"]*"/g, "")));
  return key;
}
type Same = (a: PMNode, b: PMNode) => boolean;
export const looksSame: Same = (a, b) => a === b || a.eq(b) || look(a) === look(b);
export const allLookSame = (a: readonly PMNode[], b: readonly PMNode[]) => a.length === b.length && a.every((node, i) => looksSame(node, b[i]!));

const allWords = new WeakMap<PMNode, Set<string>>();
export function words(node: PMNode): Set<string> {
  let set = allWords.get(node);
  if (!set) allWords.set(node, (set = new Set(node.textBetween(0, node.content.size, " ").toLowerCase().match(/[\p{L}\p{N}]+/gu))));
  return set;
}
/** Whether `b` may be `a` after an edit: the same kind of block, with half of the words of the shorter one. `sure`: of the longer one. */
function related(a: PMNode, b: PMNode, sure = false): boolean {
  if (a.type !== b.type) return false;
  const [few, many] = [words(a), words(b)].sort((one, other) => one.size - other.size) as [Set<string>, Set<string>];
  let shared = 0;
  for (const word of few) if (many.has(word)) shared += 1;
  return shared > 0 && shared * 2 >= (sure ? many : few).size;
}
/** Larger runs of new and old blocks aren't paired by their words. */
const MAX_PAIRS = 2500;

// In lists and quotes (HAS_ITEMS), only the items that changed are marked. Tables, for now, are marked whole.
let lastId = 0;
export const newId = () => ++lastId;

function compare(before: readonly PMNode[], after: readonly Placed[], end: number, parent: string, changes: Change[], same = looksSame) {
  const add = (from: number, to: number, old: readonly PMNode[]) => void changes.push({ id: newId(), from, to, parent, old });

  /** One old block that became one new one: its changed items, or all of it. */
  const pair = (old: PMNode, { node, at }: Placed) => {
    if (HAS_ITEMS.has(node.type.name) && same(node.copy(Fragment.empty), old.copy(Fragment.empty)) && match(old.children, node.children, same).some((from) => from >= 0)) {
      compare(old.children, positions(node, at + 1), at + node.nodeSize - 1, node.type.name, changes, same);
    } else add(at, at + node.nodeSize, [old]);
  };
  for (const { i, iEnd, j, jEnd } of hunksOf(before, after.map(({ node }) => node), same)) {
    if (iEnd - i === 1 && jEnd - j === 1) pair(before[i]!, after[j]!);
    else if (jEnd > j) add(after[j]!.at, after[jEnd - 1]!.at + after[jEnd - 1]!.node.nodeSize, before.slice(i, iEnd));
    else add(after[j]?.at ?? end, after[j]?.at ?? end, before.slice(i, iEnd));
  }
}

/** Old blocks [i, iEnd) became new blocks [j, jEnd). */
export interface Hunk {
  i: number;
  iEnd: number;
  j: number;
  jEnd: number;
}

/** What differs, from the top, in pieces as small as they can be told apart. */
export function hunksOf(before: readonly PMNode[], after: readonly PMNode[], same: Same): Hunk[] {
  const hunks: Hunk[] = [];
  const run = (i: number, iEnd: number, j: number, jEnd: number) => {
    if (iEnd - i === jEnd - j) for (; i < iEnd; i += 1, j += 1) hunks.push({ i, iEnd: i + 1, j, jEnd: j + 1 });
    else hunks.push({ i, iEnd, j, jEnd });
  };
  between(match(before, after, same), before.length, (i, iEnd, j, jEnd) => {
    if ((iEnd - i) * (jEnd - j) > MAX_PAIRS) return run(i, iEnd, j, jEnd);
    const pairs = match(before.slice(i, iEnd), after.slice(j, jEnd), (a, b) => related(a, b));
    between(pairs, iEnd - i, (a, aEnd, b, bEnd) => run(i + a, i + aEnd, j + b, j + bEnd), (a, b) => run(i + a, i + a + 1, j + b, j + b + 1));
  });
  return hunks;
}

const match = (a: readonly PMNode[], b: readonly PMNode[], same: Same) => matchNodes(compared(a, same), compared(b, same));

/** In order: each stretch without a match, and each match. */
function between(matched: readonly number[], length: number, unmatched: (a: number, aEnd: number, b: number, bEnd: number) => void, both?: (a: number, b: number) => void) {
  let [a, b] = [0, 0];
  const upTo = (aEnd: number, bEnd: number) => void ((aEnd > a || bEnd > b) && unmatched(a, aEnd, b, bEnd));
  matched.forEach((from, to) => {
    if (from < 0) return;
    upTo(from, to);
    both?.(from, to);
    [a, b] = [from + 1, to + 1];
  });
  upTo(length, matched.length);
}

export interface Placed {
  node: PMNode;
  at: number;
}

export function positions(parent: PMNode, start: number): Placed[] {
  const out: Placed[] = [];
  parent.forEach((node, offset) => void out.push({ node, at: start + offset }));
  return out;
}

/** Put the old blocks of `change` back. */
export function putBack(tr: Transform, { from, to, old }: Pick<Change, "from" | "to" | "old">) {
  let $from = tr.doc.resolve(from);
  let content = Fragment.from(old);
  if (!old.length) {
    // Not an empty list, or an empty document.
    while (from === $from.start() && to === $from.end()) {
      if ($from.depth === 0) {
        content = Fragment.from(tr.doc.type.schema.nodes.paragraph!.create());
        break;
      }
      [from, to] = [$from.before(), $from.after()];
      $from = tr.doc.resolve(from);
    }
  }
  tr.replaceWith(from, to, content);
}

/** The document without the changes that still wait: what the next ones are compared with. Suggestions aren't in it. */
export function withoutChanges(state: EditorState): PMNode {
  const tr = new Transform(state.doc);
  for (const change of [...waiting(state)].reverse()) putBack(tr, change);
  return tr.doc;
}

/** Mark what differs between `before` and the document `tr` makes, which is just what the file says. */
export function markChanges(tr: Transaction, before: PMNode) {
  const changes: Change[] = [];
  // As the file has it, so what only the editor holds, such as an empty line, is no change.
  const after = positions(tr.doc, 0).filter(({ node }) => isContent(node));
  compare(contentNodes(before).map(withAddresses), after, tr.doc.content.size, tr.doc.type.name, changes);
  act(tr, { changes, kind: "outside" });
}

/** Mark what both changed. The document has the user's version. */
export const markClashes = (tr: Transaction, clashes: readonly Change[]) => act(tr, { changes: clashes.map((clash, number) => ({ ...clash, number })), kind: "clash" });

/** Whether what `change` would put in is there already. */
function isThere(doc: PMNode, { from, to, old }: Change): boolean {
  if (!old.length) return false;
  if (to > from) return allLookSame(old, doc.slice(from, to).content.content);
  const $from = doc.resolve(from);
  return allLookSame(old, $from.parent.children.slice(Math.max(0, $from.index() - old.length), $from.index()));
}

/**
 * Mark what an agent suggests: the changes from `base`, the file it started from, to `suggested`,
 * where they belong in the document now. What the user changed since is not one of them.
 * `settled`: the numbers of those already accepted or rejected.
 * Returns the numbers of those that are in the document already, and how many are `lost`: their
 * text is gone, or taking it out would take out text of the user's, too.
 */
export function markSuggestions(tr: Transaction, suggested: PMNode, base: PMNode, settled: ReadonlySet<number>): { there: number[]; lost: number } {
  const all: Change[] = [];
  compare(contentNodes(suggested).map(withAddresses), positions(base, 0).filter(({ node }) => isContent(node)), base.content.size, base.type.name, all);
  all.forEach((change, number) => void (change.number = number));

  // Turn `base` into the document, block by block, and see where that takes each change.
  const edits: Change[] = [];
  compare(tr.doc.children, positions(base, 0), base.content.size, base.type.name, edits, (a, b) => a.eq(b));
  const now = new Transform(base);
  const mine = new Set<PMNode>();
  for (const { from, to, old } of edits.reverse()) {
    const node = base.slice(from, to).content;
    if (old.length === 1 && node.childCount === 1 && related(node.firstChild!, old[0]!, true)) now.replaceWith(from, to, old);
    // Not that block edited, but the user's own in its place: a suggestion for it must not replace theirs.
    else {
      now.insert(to, old).delete(from, to);
      for (const block of old) mine.add(block);
    }
  }
  const hasMine = ({ from, to }: Change) => {
    let found = false;
    now.doc.nodesBetween(from, to, (block, at) => ((found ||= at >= from && mine.has(block)), !found && !block.isTextblock));
    return found;
  };

  let lost = 0;
  const there: number[] = [];
  const changes: Change[] = [];
  for (const change of all) {
    if (settled.has(change.number!)) continue;
    const placed = follow(change, now, false);
    if (placed ? isThere(now.doc, placed) && !isThere(base, change) : !change.old.length) there.push(change.number!);
    else if (!placed || hasMine(placed)) lost += 1;
    else changes.push(placed);
  }
  act(tr, { changes, kind: "suggested" });
  return { there, lost };
}

/** Take the clashes or suggestions away, and show what waited behind them. */
export const clearChanges = (tr: Transaction, state: EditorState) => act(tr, { changes: waiting(state).flatMap((change) => follow(change, tr) ?? []), kind: "outside" });
/** Take all marks away, also of what waited. */
export const clearAll = (tr: Transaction) => act(tr, { changes: [], kind: "outside" });

// ---- One step to undo

/** The document, and what waited in it. */
interface Moment {
  doc: PMNode;
  changes: readonly Change[];
}
/** What came from outside at once, from the document before it to the one after. */
interface Arrival {
  before: Moment;
  after: Moment;
  at: number;
}
const arrivals = new WeakMap<Plugin, Arrival[]>();
const arrivalsOf = (state: EditorState) => arrivals.get(pluginKey.get(state)!)!;
const moment = (state: EditorState): Moment => ({ doc: state.doc, changes: waiting(state) });
/** As many as the history has steps. */
const MAX_ARRIVALS = 100;
/** A program that writes on and on would fill the history: what it writes within this time is one step. */
const TOGETHER_MS = 3000;

/** The step that what comes from outside now belongs to, if it isn't a new one. */
export function stepGoingOn(state: EditorState): Arrival | null {
  const last = arrivalsOf(state).at(-1);
  return last?.after.doc === state.doc && Date.now() - last.at < TOGETHER_MS ? last : null;
}

/** Dispatch what came from outside as a step of its own, for ⌘Z. */
export function bringIn(view: EditorView, tr: Transaction) {
  const { state } = view;
  const all = arrivalsOf(state);
  const last = stepGoingOn(state);
  // To the history, a transaction that follows from another belongs to its step.
  if (last) tr.setMeta("appendedTransaction", state.tr);
  else closeHistory(tr);
  view.dispatch(tr.setTime(1)); // long ago, so what the user types next is never part of it
  if (last) [last.after, last.at] = [moment(view.state), Date.now()];
  else all.push({ before: moment(state), after: moment(view.state), at: Date.now() });
  if (all.length > MAX_ARRIVALS) all.shift();
}

/** Whether `tr` undoes, or does again, what came from outside. `to`: the document this leads to. */
export function crossing(tr: Transaction, state: EditorState): { undone: boolean; to: Moment } | null {
  if (!tr.docChanged || !isHistoryTransaction(tr)) return null;
  for (const { before, after } of [...arrivalsOf(state)].reverse()) {
    if (before.doc.eq(tr.doc) && after.doc.eq(tr.before)) return { undone: true, to: before };
    if (after.doc.eq(tr.doc) && before.doc.eq(tr.before)) return { undone: false, to: after };
  }
  return null;
}

// ---- Keeping track

/** Where a change is after an edit. Null when the edit took its edges away: it is the user's own text now. */
function follow(change: Change, tr: Transform, wider = true): Change | null {
  const at = (from: number, to: number): Change | null => {
    const [$from, $to] = [tr.doc.resolve(from), tr.doc.resolve(to)];
    return $from.sameParent($to) && $from.parent.type.name === change.parent && (to > from || change.old.length) ? { ...change, from, to } : null;
  };
  const by = movedBy(tr, change.from, change.to);
  if (by !== null) return at(change.from + by, change.to + by);
  const from = tr.mapping.map(change.from, 1);
  const to = change.to === change.from ? from : tr.mapping.map(change.to, -1);
  if (from > to) return null;
  // Blocks the user adds right beside it stay outside; a list or quote put around it goes in.
  return at(from, to) ?? (wider ? at(tr.mapping.map(change.from, -1), tr.mapping.map(change.to, 1)) : null);
}

/**
 * After one large replacement, such as an undo makes, a mark can end up on text that isn't its change
 * any more. Then it goes: that loses nothing, and a wrong one would put text back that is there already.
 */
function followLoosely(change: Change, tr: Transaction): Change | null {
  const [from, to] = [tr.mapping.mapResult(change.from, 1), tr.mapping.mapResult(change.to, -1)];
  const next = (from.deletedAcross || to.deletedAcross) && movedBy(tr, change.from, change.to) === null ? null : follow(change, tr);
  return next && !isThere(tr.doc, next) ? next : null;
}

/** Typing inside one paragraph: the marks only move. */
export function isTyping(tr: Transaction): boolean {
  const step = tr.steps[0];
  if (tr.steps.length !== 1 || !(step instanceof ReplaceStep) || step.slice.openStart || step.slice.openEnd) return false;
  const $from = tr.before.resolve(step.from);
  return $from.parent.inlineContent && $from.sameParent(tr.before.resolve(step.to));
}

/** The class of the blocks in the document. */
const IN_DOCUMENT: Record<Kind, string> = { outside: "bbmd-new", clash: "bbmd-mine", suggested: "bbmd-old" };
/** What the other version is called, and what it is called when there is none. */
const TITLES: Record<Kind, [string, string]> = { outside: ["Removed", "Added"], clash: ["Theirs", "Removed by them"], suggested: ["Suggested", "Suggested: remove this"] };

function draw(changes: readonly Change[], kind: Kind, current: number | null, doc: PMNode): DecorationSet {
  const marks: Decoration[] = [];
  for (const change of changes) {
    const now = change.id === current;
    // Old above new, both ways.
    marks.push(Decoration.widget(kind === "outside" ? change.from : change.to, (view) => widget(view, change, kind, now), { side: -1, key: `${change.id}${now}`, stopEvent: () => true, ignoreSelection: true }));
    for (let at = change.from; at < change.to; ) {
      const node = doc.nodeAt(at)!;
      marks.push(Decoration.node(at, at + node.nodeSize, { class: `${IN_DOCUMENT[kind]}${now ? " bbmd-now" : ""}` }));
      at += node.nodeSize;
    }
  }
  return DecorationSet.create(doc, marks);
}

function widget(view: EditorView, change: Change, kind: Kind, now: boolean): HTMLElement {
  const box = document.createElement("div");
  box.className = now ? "bbmd-change bbmd-now" : "bbmd-change";
  box.setAttribute("contenteditable", "false");
  box.dataset.change = String(change.id);
  if (change.old.length) {
    const other = document.createElement("div");
    other.className = kind === "outside" ? "bbmd-other bbmd-old" : "bbmd-other bbmd-new";
    // Only to look at: no link, checkbox or text in it can be used.
    other.setAttribute("inert", "");
    other.append(DOMSerializer.fromSchema(view.state.schema).serializeFragment(Fragment.from(change.old)));
    box.append(other);
    box.setAttribute("aria-label", `${TITLES[kind][0]}: ${other.textContent!.trim().slice(0, 200)}`);
  } else box.setAttribute("aria-label", TITLES[kind][1]);
  box.setAttribute("role", "group");
  const buttons = document.createElement("div");
  buttons.className = "bbmd-change-buttons";
  buttons.dataset.kind = kind;
  if (kind === "clash") {
    const label = document.createElement("span");
    label.textContent = !change.old.length ? "They removed this" : change.to > change.from ? "Theirs" : "You removed this";
    buttons.append(label);
  }
  for (const { label: text, title, run } of CHOICES[kind]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.title = title;
    button.addEventListener("mousedown", (event) => event.preventDefault()); // the caret stays where it is
    button.addEventListener("click", () => run(view, [change.id]));
    buttons.append(button);
  }
  box.append(buttons);
  return box;
}

interface Options {
  /** The document as its sources read after an undo, when that differs. */
  readAgain(doc: PMNode): PMNode | null;
  /** The user accepted or rejected these suggestions, or settled these clashes. */
  onSettled(numbers: number[], accepted: boolean, kind: Kind): void;
}
const optionsOf = new WeakMap<Plugin, Options>();

/** Put `next` in the place of `old`, which is at `at`: only the part that differs, so the caret and the marks stay where they were. */
export function replaceDifference(tr: Transform, at: number, old: PMNode, next: PMNode): boolean {
  const start = old.content.findDiffStart(next.content);
  const end = old.content.findDiffEnd(next.content);
  if (start === null || !end) return false;
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  tr.replace(at + start, at + end.a + overlap, next.slice(start, end.b + overlap));
  return true;
}

export const OutsideChanges = Extension.create<Options>({
  name: "bbmdOutsideChanges",
  addOptions: () => ({ readAgain: () => null, onSettled: () => {} }),
  addProseMirrorPlugins() {
    const plugin = new Plugin<State>({
      key: pluginKey,
      state: {
        init: () => NONE,
        apply(tr, state, _before, now) {
          const action = actionOf(tr);
          if (!action && (!tr.docChanged || !(state.changes.length || state.aside.length || isHistoryTransaction(tr)))) return state;
          let { changes, kind, aside, current } = state;
          const loosely = isBroad(tr);
          const followed = (all: readonly Change[]) => all.map((change) => (loosely ? followLoosely : follow)(change, tr)).filter((change) => change !== null).sort((a, b) => a.from - b.from); // a moved block can be before another now
          const crossed = crossing(tr, now);
          if (action && "changes" in action) {
            aside = action.kind !== "clash" ? [] : kind === "clash" ? followed(aside) : kind === "outside" ? followed(changes) : [];
            [changes, kind, current] = [action.changes, action.kind, null];
          }
          else {
            if (action && "done" in action) changes = changes.filter(({ id }) => !action.done.includes(id));
            if (tr.docChanged) [changes, aside] = [followed(changes), followed(aside)];
            // As they were then. Clashes still wait for the user, and suggestions are placed again.
            if (crossed && kind === "clash") aside = crossed.to.changes;
            else if (crossed) [changes, kind, current] = [crossed.to.changes, "outside", null];
            // An undo can bring another block back, too.
            if (action && "done" in action) changes = changes.filter((change) => change.to === change.from || !isThere(tr.doc, change));
            if (action && "go" in action) current = action.go;
          }
          if (!changes.length) return aside.length ? { ...NONE, kind, aside } : NONE;
          return { changes, kind, aside, current, marks: !action && !crossed && isTyping(tr) ? state.marks.map(tr.mapping, tr.doc) : draw(changes, kind, current, tr.doc) };
        },
      },
      props: { decorations: (state) => pluginKey.getState(state)?.marks },
    });
    optionsOf.set(plugin, this.options);
    arrivals.set(plugin, []);
    return [plugin];
  },
});

// ---- What the user can do with them

const ids = (view: EditorView) => outsideChanges(view.state).map(({ id }) => id);

const options = (view: EditorView) => optionsOf.get(pluginKey.get(view.state)!)!;

function finish(view: EditorView, tr: Transaction, which: readonly number[], accepted: boolean) {
  const numbers = outsideChanges(view.state).flatMap(({ id, number }) => (number !== undefined && which.includes(id) ? [number] : []));
  const kind = kindOf(view.state);
  view.dispatch(act(tr, { done: which }));
  if (numbers.length) options(view).onSettled(numbers, accepted, kind);
}

/** Leave the document as it is: keep what was changed, keep mine in a clash, or reject what is suggested. */
export function keepChanges(view: EditorView, which: readonly number[] = ids(view)) {
  finish(view, view.state.tr, which, false);
}

/** Put the other version in: undo what was changed, use theirs in a clash, or accept what is suggested. */
export function undoChanges(view: EditorView, which: readonly number[] = ids(view)) {
  const tr = closeHistory(view.state.tr); // one ⌘Z brings back just this
  for (const change of [...outsideChanges(view.state)].reverse()) if (which.includes(change.id)) putBack(tr, change);
  readBlocksAgain(tr, options(view).readAgain(tr.doc));
  finish(view, tr, which, true);
}

/** Where `again`, the document as its sources read now, differs: take that. */
export function readBlocksAgain(tr: Transaction, again: PMNode | null) {
  if (again) {
    // Block by block, from the end. Empty lines are only in the editor.
    const [now, next] = [positions(tr.doc, 0), positions(again, 0)].map((blocks) => blocks.filter(({ node }) => isContent(node))) as [Placed[], Placed[]];
    if (now.length === next.length) {
      for (let i = now.length - 1; i >= 0; i -= 1) {
        const [{ node, at }, other] = [now[i]!, next[i]!.node];
        if (looksSame(node, other)) continue;
        if (node.sameMarkup(other)) replaceDifference(tr, at + 1, node, other);
        else tr.replaceWith(at, at + node.nodeSize, other);
      }
    }
  }
}

export const CHOICES = {
  outside: [
    { label: "Keep", all: "Keep all", title: "Keep this change", run: keepChanges },
    { label: "Undo", all: "Undo all", title: "Put back what was here before", run: undoChanges },
  ],
  clash: [
    { label: "Keep mine", all: "Keep all mine", title: "Keep what you wrote", run: keepChanges },
    { label: "Use theirs", all: "Use all theirs", title: "Put the other version in place of yours", run: undoChanges },
  ],
  suggested: [
    { label: "Accept", all: "Accept all", title: "Put this in the document", run: undoChanges },
    { label: "Reject", all: "Reject all", title: "Leave the document as it is", run: keepChanges },
  ],
} as const satisfies Record<Kind, unknown>;

/** Drop the marks of the suggestions with these numbers: they were settled in another panel. */
export function dropSettled(view: EditorView, settled: ReadonlySet<number>) {
  if (kindOf(view.state) !== "suggested") return;
  const done = outsideChanges(view.state).filter(({ number }) => number !== undefined && settled.has(number)).map(({ id }) => id);
  if (done.length) view.dispatch(act(view.state.tr, { done }));
}

/** Show the change at `index`, without moving the caret. */
export function goToChange(view: EditorView, index: number) {
  const change = outsideChanges(view.state)[index];
  if (!change) return;
  view.dispatch(act(view.state.tr, { go: change.id }));
  view.dom.querySelector(`[data-change="${change.id}"]`)?.scrollIntoView({ block: "center" });
}
