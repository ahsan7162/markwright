// What differs from the last commit: a line beside each such block, and the way back to what was there. Only on screen.
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { isContent } from "../fidelity/document";
import { hunksOf, looksSame } from "./outside-changes";

export interface CommitChange {
  /** Where the changed blocks are now. The same place twice: they are gone. */
  from: number;
  to: number;
  /** Which blocks of the commit were there, by number. */
  old: [from: number, to: number];
}
interface State {
  changes: CommitChange[];
  marks: DecorationSet;
}
const NONE: State = { changes: [], marks: DecorationSet.empty };
const pluginKey = new PluginKey<State>("bbmdCommitted");

export const CommitMarks = Extension.create({
  name: "bbmdCommitted",
  addProseMirrorPlugins: () => [
    new Plugin<State>({
      key: pluginKey,
      state: {
        init: () => NONE,
        apply(tr, state) {
          const next = tr.getMeta(pluginKey) as State | undefined;
          if (next || !tr.docChanged || state === NONE) return next ?? state;
          return { changes: state.changes.map(({ from, to, old }) => ({ from: tr.mapping.map(from), to: tr.mapping.map(to, from === to ? 1 : -1), old })), marks: state.marks.map(tr.mapping, tr.doc) };
        },
      },
      props: { decorations: (state) => pluginKey.getState(state)?.marks },
    }),
  ],
});

/** Compare with the blocks of the last commit. Null: there is none to compare with. */
export function markCommitted(view: EditorView, committed: readonly PMNode[] | null) {
  const { state } = view;
  if (!committed) return void (pluginKey.getState(state) !== NONE && view.dispatch(state.tr.setMeta(pluginKey, NONE)));
  const blocks: { node: PMNode; at: number }[] = [];
  state.doc.forEach((node, at) => void (isContent(node) && blocks.push({ node, at })));
  const marks: Decoration[] = [];
  const mark = ({ node, at }: (typeof blocks)[number], kind: string) => marks.push(Decoration.node(at, at + node.nodeSize, { class: `bbmd-git-${kind}` }));
  const changes = hunksOf(committed, blocks.map(({ node }) => node), looksSame).map(({ i, iEnd, j, jEnd }): CommitChange => {
    for (let n = j; n < jEnd; n += 1) mark(blocks[n]!, i === iEnd ? "new" : "changed");
    const before = blocks[j - 1];
    const from = blocks[j]?.at ?? (before ? before.at + before.node.nodeSize : 0);
    if (j < jEnd) return { from, to: blocks[jEnd - 1]!.at + blocks[jEnd - 1]!.node.nodeSize, old: [i, iEnd] };
    if (before ?? blocks[0]) mark(before ?? blocks[0]!, before ? "gone" : "gone-above");
    return { from, to: from, old: [i, iEnd] };
  });
  view.dispatch(state.tr.setMeta(pluginKey, changes.length ? { changes, marks: DecorationSet.create(state.doc, marks) } : NONE));
}

/** The change that the top-level block at `at` has, or that is right below it. */
export function commitChangeAt(state: EditorState, at: number): CommitChange | null {
  const changes = pluginKey.getState(state)?.changes ?? [];
  if (!changes.length || at > state.doc.content.size) return null;
  const $at = state.doc.resolve(at);
  const start = $at.depth ? $at.before(1) : at;
  const end = start + (state.doc.nodeAt(start)?.nodeSize ?? 0);
  return changes.find(({ from, to }) => from < to && from < end && to > start) ?? changes.find(({ from, to }) => from === to && (from === end || (start === 0 && from === 0))) ?? null;
}

/** Put back what was there in the last commit. */
export function putBack(tr: Transaction, { from, to, old }: CommitChange, committed: readonly PMNode[]): Transaction {
  const nodes = committed.slice(...old);
  // Nothing was there, and a document has at least one block.
  if (!nodes.length && from === 0 && to === tr.doc.content.size) return tr.replaceWith(from, to, tr.doc.type.schema.nodes.paragraph!.create());
  return nodes.length ? tr.replaceWith(from, to, nodes) : tr.delete(from, to);
}
