// "7 of 12 done" under each heading with a checklist, and a short highlight on a box that another program
// (an agent, mostly) ticks. Only on screen. The heading gets attributes, and editor.css draws the bar with
// them: an element more or less makes bb restyle the whole page.
import { Extension } from "@tiptap/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { hunksOf, isTyping, looksSame, type Placed } from "./outside-changes";

interface State {
  bars: DecorationSet;
  ticked: DecorationSet;
}
const pluginKey = new PluginKey<State>("bbmdProgress");

/** As long as the fade in editor.css. */
export const TICKED_MS = 2000;

const counts = new WeakMap<PMNode, { done: number; total: number }>();
function countOf(block: PMNode) {
  let count = counts.get(block);
  if (!count) {
    const found = { done: 0, total: 0 };
    block.descendants((node) => {
      if (node.type.name === "taskItem") {
        found.total += 1;
        if (node.attrs.checked) found.done += 1;
      }
      return !node.isTextblock;
    });
    counts.set(block, (count = found));
  }
  return count;
}

/** A heading that is kept as its source gets no bar, but the section above it ends there. */
const RAW_HEADING = /^\s*(?:(#{1,6})(?!\S)|<h([1-6])\b)/i;
function levelOf(block: PMNode): number | null {
  if (block.type.name === "heading") return block.attrs.level;
  const raw = RAW_HEADING.exec(block.attrs.raw ?? "");
  return raw && (raw[1]?.length ?? Number(raw[2]));
}

/** A bar for each heading with boxes below it, up to the next heading of its level or a higher one. */
function drawBars(doc: PMNode): DecorationSet {
  const sections: { at: number; node: PMNode; done: number; total: number }[] = [];
  let open: { level: number; section: (typeof sections)[number] }[] = [];
  doc.forEach((node, at) => {
    const level = levelOf(node);
    if (level !== null) {
      const section = { at, node, done: 0, total: 0 };
      open = [...open.filter((above) => above.level < level), { level, section }];
      sections.push(section);
      return;
    }
    const { done, total } = countOf(node);
    if (total) for (const { section } of open) [section.done, section.total] = [section.done + done, section.total + total];
  });
  return DecorationSet.create(
    doc,
    sections
      .filter(({ node, total }) => total && node.type.name === "heading")
      .map(({ at, node, done, total }) => Decoration.node(at, at + node.nodeSize, { class: "bbmd-progress", "data-progress": `${done} of ${total} done`, style: `--bbmd-done: ${done / total}` })),
  );
}

/** The checklist items in the blocks that `other` doesn't have, each without what is nested in it. */
function itemsOf(doc: PMNode, other: PMNode): Placed[] {
  const same = new Set(other.children);
  const items: Placed[] = [];
  doc.forEach((block, start) => {
    if (same.has(block) || !countOf(block).total) return;
    block.descendants((node, offset) => {
      if (node.type.name === "taskItem") items.push({ node: node.copy(Fragment.from(node.firstChild)), at: start + 1 + offset });
      return !node.isTextblock;
    });
  });
  return items;
}

/** Highlight the boxes that are open in `before` and ticked in the document `tr` makes. */
export function markTicked(tr: Transaction, before: PMNode) {
  const [old, now] = [itemsOf(before, tr.doc), itemsOf(tr.doc, before)];
  const ticked = hunksOf(old.map(({ node }) => node), now.map(({ node }) => node), looksSame).flatMap(({ i, iEnd, j, jEnd }) => {
    if (iEnd - i !== 1 || jEnd - j !== 1 || old[i]!.node.attrs.checked || !now[j]!.node.attrs.checked) return [];
    const { node, at } = now[j]!;
    return Decoration.node(at + 1, at + 1 + node.firstChild!.nodeSize, { class: "bbmd-ticked" });
  });
  if (ticked.length) tr.setMeta(pluginKey, ticked);
}

export const Progress = Extension.create({
  name: "bbmdProgress",
  addProseMirrorPlugins: () => [
    new Plugin<State>({
      key: pluginKey,
      state: {
        init: (_, { doc }) => ({ bars: drawBars(doc), ticked: DecorationSet.empty }),
        apply(tr, state) {
          const action = tr.getMeta(pluginKey) as Decoration[] | "over" | undefined;
          if (!action && !tr.docChanged) return state;
          const ticked = action === "over" ? DecorationSet.empty : state.ticked.map(tr.mapping, tr.doc);
          return {
            bars: !tr.docChanged ? state.bars : isTyping(tr) ? state.bars.map(tr.mapping, tr.doc) : drawBars(tr.doc),
            ticked: Array.isArray(action) ? ticked.add(tr.doc, action) : ticked,
          };
        },
      },
      props: {
        decorations(state) {
          const { bars, ticked } = pluginKey.getState(state)!;
          return ticked === DecorationSet.empty ? bars : bars.add(state.doc, ticked.find());
        },
      },
      view() {
        let timer: ReturnType<typeof setTimeout> | undefined;
        // Left there, the highlight would play again each time the page is shown.
        const later = (view: EditorView) => {
          clearTimeout(timer);
          timer = setTimeout(() => (view.composing ? later(view) : view.dispatch(view.state.tr.setMeta(pluginKey, "over"))), TICKED_MS);
        };
        return {
          update(view, before) {
            const [now, then] = [view.state, before].map((state) => pluginKey.getState(state)!.ticked);
            if (now !== then && now !== DecorationSet.empty) later(view);
          },
          destroy: () => clearTimeout(timer),
        };
      },
    }),
  ],
});
