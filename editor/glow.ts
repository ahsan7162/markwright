// A short glow on what just changed: what an agent wrote, what was restored, a row that was added, or where
// ⌘Z went when that was off the screen. Only on screen, and gone after a moment (editor.css has the fade).
import { Extension, type Editor } from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { HAS_ITEMS } from "../fidelity/merge";
import { scrollerOf } from "./hold-caret";
import { look } from "./outside-changes";

const pluginKey = new PluginKey<DecorationSet>("bbmdGlow");

/** Longer than each fade in editor.css. Left there, it would play again each time the page is shown. */
export const GLOW_MS = 2000;

export function addGlow(tr: Transaction, marks: Decoration[]) {
  const others = tr.getMeta(pluginKey) as Decoration[] | undefined;
  if (marks.length) tr.setMeta(pluginKey, [...(others ?? []), ...marks]);
}

const glowing = (at: number, node: PMNode) => Decoration.node(at, at + node.nodeSize, { class: "bbmd-glow" });
const hasParts = (node: PMNode) => HAS_ITEMS.has(node.type.name) || node.type.name === "table";
/** A tick has a highlight of its own (progress.ts). */
const lookOf = (node: PMNode) => look(node).replace(/"checked":\w+/g, "");

/** Glow on the blocks, items and rows that `before` doesn't have. */
export function glowChanged(tr: Transaction, before: PMNode) {
  const now = new Set(tr.doc.children);
  const old = new Set(before.children);
  const seen = new Set<string>();
  const collect = (node: PMNode) => {
    seen.add(lookOf(node));
    if (hasParts(node)) node.forEach(collect);
  };
  before.forEach((block) => void (now.has(block) || collect(block)));
  const marks: Decoration[] = [];
  const mark = (node: PMNode, at: number) => {
    if (old.has(node) || seen.has(lookOf(node))) return;
    if (hasParts(node) && node.children.some((part) => seen.has(lookOf(part)))) node.forEach((part, offset) => mark(part, at + 1 + offset));
    else if (node.content.size || node.isAtom) marks.push(glowing(at, node));
  };
  tr.doc.forEach(mark);
  addGlow(tr, marks);
}

/** Do this, and glow on what it adds. */
export function glowAdded(editor: Editor, run: () => unknown) {
  const { doc } = editor.state;
  run();
  if (editor.isDestroyed || editor.state.doc === doc) return;
  const { tr } = editor.state;
  glowChanged(tr, doc);
  if (tr.getMeta(pluginKey)) editor.view.dispatch(tr);
}

function offScreen(view: EditorView): boolean {
  const { top, bottom } = view.coordsAtPos(view.state.selection.head);
  const box = scrollerOf(view.dom)?.getBoundingClientRect();
  return bottom < (box?.top ?? 0) || top > (box?.bottom ?? innerHeight);
}

export const Glow = Extension.create({
  name: "bbmdGlow",
  addProseMirrorPlugins() {
    let stepped = false; // ⌘Z or ⇧⌘Z, not scrolled to yet
    return [
      new Plugin<DecorationSet>({
        key: pluginKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, marks) {
            if (tr.docChanged) stepped = isHistoryTransaction(tr);
            const action = tr.getMeta(pluginKey) as Decoration[] | "over" | undefined;
            if (action === "over") return DecorationSet.empty;
            if (marks !== DecorationSet.empty && tr.docChanged) marks = marks.map(tr.mapping, tr.doc);
            return action ? marks.add(tr.doc, action) : marks;
          },
        },
        props: {
          decorations: (state) => pluginKey.getState(state),
          handleScrollToSelection(view) {
            if (!stepped) return false;
            stepped = false;
            if (offScreen(view))
              queueMicrotask(() => {
                if (view.isDestroyed) return;
                const { $head } = view.state.selection;
                if (!$head.depth) return;
                const { tr } = view.state;
                addGlow(tr, [glowing($head.before(1), $head.node(1))]);
                view.dispatch(tr);
              });
            return false;
          },
        },
        view() {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const later = (view: EditorView) => {
            clearTimeout(timer);
            timer = setTimeout(() => (view.composing ? later(view) : view.dispatch(view.state.tr.setMeta(pluginKey, "over"))), GLOW_MS);
          };
          return {
            update(view, before) {
              const [now, then] = [view.state, before].map((state) => pluginKey.getState(state)!);
              if (now !== then && now !== DecorationSet.empty) later(view);
            },
            destroy: () => clearTimeout(timer),
          };
        },
      }),
    ];
  },
});
