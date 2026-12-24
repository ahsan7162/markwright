// What another program (an agent, mostly) changed in the open file, block by block: marked in
// the document until the user keeps or undoes it. The marks are the editor's own; the file
// never gets them. Undo is an edit like any other, so ⌘Z and the checked save work as always.
import { Extension } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { DOMSerializer, Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { ReplaceStep, Transform } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { withAddresses } from "../fidelity/addresses";
import { blockKey, contentNodes, isContent, matchNodes, type Matchable } from "../fidelity/document";

/** [from, to) in the document now stands where `old` was. */
interface Change {
  id: number;
  from: number;
  to: number;
  /** The type of the node both ends are in. */
  parent: string;
  old: PMNode[];
}

interface State {
  changes: readonly Change[];
  /** The one the arrows went to. */
  current: number | null;
  marks: DecorationSet;
}

type Action = { changes: Change[] } | { done: readonly number[] } | { go: number };

const NONE: State = { changes: [], current: null, marks: DecorationSet.empty };
const pluginKey = new PluginKey<State>("bbmdOutsideChanges");
const act = (tr: Transaction, action: Action) => tr.setMeta(pluginKey, action);

export const outsideChanges = (state: EditorState): readonly Change[] => pluginKey.getState(state)?.changes ?? [];
export const currentChange = (state: EditorState): number => outsideChanges(state).findIndex(({ id }) => id === pluginKey.getState(state)!.current);

// ---- Finding them

type Compared = Matchable & { node: PMNode };
const compared = (nodes: readonly PMNode[], same: (a: PMNode, b: PMNode) => boolean): Compared[] =>
  nodes.map((node) => ({ node, eq: (other) => same(node, (other as Compared).node), toJSON: () => look(node) }));

const looks = new WeakMap<PMNode, string>();
/** Blocks that differ only in what a reader doesn't see, such as `*` or `-` for a bullet, are the same. */
function look(node: PMNode): string {
  let key = looks.get(node);
  if (key === undefined) looks.set(node, (key = blockKey(node).replace(/"marker":"[^"]*"/g, "")));
  return key;
}
const looksSame = (a: PMNode, b: PMNode) => a === b || a.eq(b) || look(a) === look(b);

const allWords = new WeakMap<PMNode, Set<string>>();
function words(node: PMNode): Set<string> {
  let set = allWords.get(node);
  if (!set) allWords.set(node, (set = new Set(node.textBetween(0, node.content.size, " ").toLowerCase().match(/[\p{L}\p{N}]+/gu))));
  return set;
}
/** Whether `b` may be `a` after an edit: the same kind of block, with half of the words of the shorter one. */
function related(a: PMNode, b: PMNode): boolean {
  if (a.type !== b.type) return false;
  const [few, many] = [words(a), words(b)].sort((one, other) => one.size - other.size) as [Set<string>, Set<string>];
  let shared = 0;
  for (const word of few) if (many.has(word)) shared += 1;
  return shared > 0 && shared * 2 >= few.size;
}
/** Larger runs of new and old blocks aren't paired by their words. */
const MAX_PAIRS = 2500;

/** In these, only the items that changed are marked. Tables, for now, are marked whole. */
const HAS_ITEMS = new Set(["bulletList", "orderedList", "taskList", "listItem", "taskItem", "blockquote"]);
let lastId = 0;

function compare(before: readonly PMNode[], after: readonly Placed[], end: number, parent: string, changes: Change[]) {
  const add = (from: number, to: number, old: PMNode[]) => void changes.push({ id: ++lastId, from, to, parent, old });

  /** One old block that became one new one: its changed items, or all of it. */
  const pair = (old: PMNode, { node, at }: Placed) => {
    if (HAS_ITEMS.has(node.type.name) && look(node.copy(Fragment.empty)) === look(old.copy(Fragment.empty)) && match(old.children, node.children, looksSame).some((from) => from >= 0)) {
      compare(old.children, positions(node, at + 1), at + node.nodeSize - 1, node.type.name, changes);
    } else add(at, at + node.nodeSize, [old]);
  };
  /** Old blocks [i, iEnd) became new blocks [j, jEnd). */
  const run = (i: number, iEnd: number, j: number, jEnd: number) => {
    if (iEnd - i === jEnd - j) for (; i < iEnd; i += 1, j += 1) pair(before[i]!, after[j]!);
    else if (jEnd > j) add(after[j]!.at, after[jEnd - 1]!.at + after[jEnd - 1]!.node.nodeSize, before.slice(i, iEnd));
    else add(after[j]?.at ?? end, after[j]?.at ?? end, before.slice(i, iEnd));
  };
  const nodes = after.map(({ node }) => node);
  between(match(before, nodes, looksSame), before.length, (i, iEnd, j, jEnd) => {
    if ((iEnd - i) * (jEnd - j) > MAX_PAIRS) return run(i, iEnd, j, jEnd);
    const pairs = match(before.slice(i, iEnd), nodes.slice(j, jEnd), related);
    between(pairs, iEnd - i, (a, aEnd, b, bEnd) => run(i + a, i + aEnd, j + b, j + bEnd), (a, b) => pair(before[i + a]!, after[j + b]!));
  });
}

const match = (a: readonly PMNode[], b: readonly PMNode[], same: (a: PMNode, b: PMNode) => boolean) => matchNodes(compared(a, same), compared(b, same));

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

interface Placed {
  node: PMNode;
  at: number;
}

function positions(parent: PMNode, start: number): Placed[] {
  const out: Placed[] = [];
  parent.forEach((node, offset) => void out.push({ node, at: start + offset }));
  return out;
}

/** Put the old blocks of `change` back. */
function putBack(tr: Transform, { from, to, old }: Change) {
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

/** The document without the changes that still wait: what the next ones are compared with. */
export function withoutChanges(state: EditorState): PMNode {
  const tr = new Transform(state.doc);
  for (const change of [...outsideChanges(state)].reverse()) putBack(tr, change);
  return tr.doc;
}

/** Mark what differs between `before` and the document `tr` makes, which is just what the file says. */
export function markChanges(tr: Transaction, before: PMNode) {
  const changes: Change[] = [];
  // As the file has it, so what only the editor holds, such as an empty line, is no change.
  const after = positions(tr.doc, 0).filter(({ node }) => isContent(node));
  compare(contentNodes(before).map(withAddresses), after, tr.doc.content.size, tr.doc.type.name, changes);
  act(tr, { changes });
}

// ---- Keeping track

/** Where a change is after an edit. Null when the edit took its edges away: it is the user's own text now. */
function follow(change: Change, tr: Transaction): Change | null {
  const at = (from: number, to: number): Change | null => {
    const [$from, $to] = [tr.doc.resolve(from), tr.doc.resolve(to)];
    return $from.sameParent($to) && $from.parent.type.name === change.parent && (to > from || change.old.length) ? { ...change, from, to } : null;
  };
  const from = tr.mapping.map(change.from, 1);
  const to = change.to === change.from ? from : tr.mapping.map(change.to, -1);
  if (from > to) return null;
  // Blocks the user adds right beside it stay outside; a list or quote put around it goes in.
  return at(from, to) ?? at(tr.mapping.map(change.from, -1), tr.mapping.map(change.to, 1));
}

/** Typing inside one paragraph: the marks only move. */
function isTyping(tr: Transaction): boolean {
  const step = tr.steps[0];
  if (tr.steps.length !== 1 || !(step instanceof ReplaceStep) || step.slice.openStart || step.slice.openEnd) return false;
  const $from = tr.before.resolve(step.from);
  return $from.parent.inlineContent && $from.sameParent(tr.before.resolve(step.to));
}

function draw(changes: readonly Change[], current: number | null, doc: PMNode): DecorationSet {
  const marks: Decoration[] = [];
  for (const change of changes) {
    const now = change.id === current;
    marks.push(Decoration.widget(change.from, (view) => widget(view, change, now), { side: -1, key: `${change.id}${now}`, stopEvent: () => true, ignoreSelection: true }));
    for (let at = change.from; at < change.to; ) {
      const node = doc.nodeAt(at)!;
      marks.push(Decoration.node(at, at + node.nodeSize, { class: now ? "bbmd-new bbmd-now" : "bbmd-new" }));
      at += node.nodeSize;
    }
  }
  return DecorationSet.create(doc, marks);
}

function widget(view: EditorView, change: Change, now: boolean): HTMLElement {
  const box = document.createElement("div");
  box.className = now ? "bbmd-change bbmd-now" : "bbmd-change";
  box.setAttribute("contenteditable", "false");
  box.dataset.change = String(change.id);
  if (change.old.length) {
    const old = document.createElement("div");
    old.className = "bbmd-old";
    // Only to look at: no link, checkbox or text in it can be used.
    old.setAttribute("inert", "");
    old.append(DOMSerializer.fromSchema(view.state.schema).serializeFragment(Fragment.from(change.old)));
    box.append(old);
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", `Removed: ${old.textContent!.trim().slice(0, 200)}`);
  }
  const buttons = document.createElement("div");
  buttons.className = "bbmd-change-buttons";
  for (const [text, title, run] of [
    ["Keep", "Keep this change", keepChanges],
    ["Undo", "Put back what was here before", undoChanges],
  ] as const) {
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

type ReadAgain = (doc: PMNode) => PMNode | null;
const readers = new WeakMap<Plugin, ReadAgain>();

/** Put `next` in the place of `old`, which is at `at`: only the part that differs, so the caret and the marks stay where they were. */
export function replaceDifference(tr: Transform, at: number, old: PMNode, next: PMNode): boolean {
  const start = old.content.findDiffStart(next.content);
  const end = old.content.findDiffEnd(next.content);
  if (start === null || !end) return false;
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  tr.replace(at + start, at + end.a + overlap, next.slice(start, end.b + overlap));
  return true;
}

/** `readAgain`: the document as its sources read after an undo, when that differs. */
export const OutsideChanges = Extension.create<{ readAgain: ReadAgain }>({
  name: "bbmdOutsideChanges",
  addOptions: () => ({ readAgain: () => null }),
  addProseMirrorPlugins() {
    const plugin = new Plugin<State>({
      key: pluginKey,
      state: {
        init: () => NONE,
        apply(tr, state) {
          const action = tr.getMeta(pluginKey) as Action | undefined;
          if (!action && (!tr.docChanged || !state.changes.length)) return state;
          let { changes, current } = state;
          if (action && "changes" in action) [changes, current] = [action.changes, null];
          else {
            if (action && "done" in action) changes = changes.filter(({ id }) => !action.done.includes(id));
            if (tr.docChanged) changes = changes.map((change) => follow(change, tr)).filter((change) => change !== null);
            // An undo can bring another block back, too.
            if (action && "done" in action) changes = changes.filter(({ from, to, old }) => !(old.length && tr.doc.slice(from, to).content.childCount === old.length && old.every((node, i) => looksSame(node, tr.doc.slice(from, to).content.child(i)))));
            if (action && "go" in action) current = action.go;
          }
          if (!changes.length) return NONE;
          return { changes, current, marks: !action && isTyping(tr) ? state.marks.map(tr.mapping, tr.doc) : draw(changes, current, tr.doc) };
        },
      },
      props: { decorations: (state) => pluginKey.getState(state)?.marks },
    });
    readers.set(plugin, this.options.readAgain);
    return [plugin];
  },
});

// ---- What the user can do with them

const ids = (view: EditorView) => outsideChanges(view.state).map(({ id }) => id);

export function keepChanges(view: EditorView, which: readonly number[] = ids(view)) {
  view.dispatch(act(view.state.tr, { done: which }));
}

export function undoChanges(view: EditorView, which: readonly number[] = ids(view)) {
  const tr = closeHistory(view.state.tr); // one ⌘Z brings back just this
  for (const change of [...outsideChanges(view.state)].reverse()) if (which.includes(change.id)) putBack(tr, change);
  const again = readers.get(pluginKey.get(view.state)!)!(tr.doc);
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
  view.dispatch(act(tr, { done: which }));
}

/** Show the change at `index`, without moving the caret. */
export function goToChange(view: EditorView, index: number) {
  const change = outsideChanges(view.state)[index];
  if (!change) return;
  view.dispatch(act(view.state.tr, { go: change.id }));
  view.dom.querySelector(`[data-change="${change.id}"]`)?.scrollIntoView({ block: "center" });
}
