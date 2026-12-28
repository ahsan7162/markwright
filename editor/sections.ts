// A heading with all below it, up to the next one of its level or a higher one: to fold it, and to move it.
// Folding is only on screen. It opens again when anything in it is changed, found or gone to.
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { isMove, movedBy } from "./blocks";
import { actionOf, currentChange, outsideChanges } from "./outside-changes";
import { levelOf } from "./progress";

export interface Section {
  at: number;
  level: number;
  text: string;
  /** Where its heading ends, and all of it. */
  start: number;
  end: number;
}

const known = new WeakMap<PMNode, Section[]>();
export function sectionsOf(doc: PMNode): Section[] {
  let sections = known.get(doc);
  if (!sections) {
    known.set(doc, (sections = []));
    let open: Section[] = [];
    doc.forEach((node, at) => {
      const level = levelOf(node);
      if (level === null) return;
      for (const above of open) if (above.level >= level) above.end = at;
      const section = { at, level, text: node.type.name === "heading" ? node.textContent.trim() : "", start: at + node.nodeSize, end: doc.content.size };
      open = [...open.filter((above) => above.level < level), section];
      if (node.type.name === "heading") sections!.push(section);
    });
  }
  return sections;
}

interface State {
  /** Where the folded headings start. */
  folded: ReadonlySet<number>;
  marks: DecorationSet;
}
const pluginKey = new PluginKey<State>("bbmdFold");

function draw(doc: PMNode, folded: ReadonlySet<number>): State {
  const marks: Decoration[] = [];
  const there = new Set<number>();
  let hiddenTo = 0;
  for (const { at, start, end } of folded.size ? sectionsOf(doc) : []) {
    if (!folded.has(at) || start === end) continue;
    there.add(at);
    marks.push(Decoration.node(at, start, { class: "bbmd-folded" }));
    doc.nodesBetween(Math.max(start, hiddenTo), Math.max(end, hiddenTo), (node, pos) => {
      if (pos >= Math.max(start, hiddenTo)) marks.push(Decoration.node(pos, pos + node.nodeSize, { class: "bbmd-hidden" }));
      return false;
    });
    hiddenTo = Math.max(hiddenTo, end);
  }
  return { folded: there, marks: DecorationSet.create(doc, marks) };
}

/** Null: the block at `at` isn't a heading with something below it. */
export function isFolded(state: EditorState, at: number): boolean | null {
  const section = sectionsOf(state.doc).find((one) => one.at === at);
  return section && section.start < section.end ? (pluginKey.getState(state)?.folded.has(at) ?? null) : null;
}

export function toggleFold(view: EditorView, at: number) {
  const { state } = view;
  const folded = new Set(pluginKey.getState(state)!.folded);
  const section = sectionsOf(state.doc).find((one) => one.at === at)!;
  const tr = state.tr;
  if (!folded.delete(at)) {
    folded.add(at);
    // The caret can't stay where it isn't seen.
    if (state.selection.to > section.start && state.selection.from < section.end) tr.setSelection(TextSelection.create(tr.doc, section.start - 1));
  }
  view.dispatch(tr.setMeta(pluginKey, folded));
}

/** The parts of the new document that `tr` changed. */
function changed(tr: Transaction): [number, number][] {
  return tr.steps.flatMap((step, index) => {
    const parts: [number, number][] = [];
    const later = tr.mapping.slice(index + 1);
    step.getMap().forEach((_from, _to, from, to) => void parts.push([later.map(from, -1), later.map(to, 1)]));
    return parts;
  });
}

export const Folding = Extension.create({
  name: "bbmdFold",
  addProseMirrorPlugins: () => [
    new Plugin<State>({
      key: pluginKey,
      state: {
        init: () => ({ folded: new Set(), marks: DecorationSet.empty }),
        apply(tr, state, { doc: before }, now) {
          const set = tr.getMeta(pluginKey) as Set<number> | undefined;
          if (set) return draw(tr.doc, set);
          if (!state.folded.size || (!tr.docChanged && !tr.selectionSet && !actionOf(tr))) return state;
          const folded = new Set<number>();
          for (const at of state.folded) {
            // One that was moved without what is below it has something else below it now.
            const by = movedBy(tr, at, sectionsOf(before).find((one) => one.at === at)!.end);
            const { pos, deletedAfter } = tr.mapping.mapResult(at);
            if (by !== null) folded.add(at + by);
            else if (!deletedAfter) folded.add(pos);
          }
          const { from, to } = tr.selection;
          const seen: [number, number][] = [...(isMove(tr) ? [] : changed(tr)), ...(tr.selectionSet && from === 0 && to >= tr.doc.content.size - 1 ? [] : [[from, from], [to, to]] as [number, number][])];
          const change = outsideChanges(now)[currentChange(now)];
          if (change) seen.push([change.from, change.to]);
          for (const { at, start, end } of sectionsOf(tr.doc)) if (folded.has(at) && seen.some(([a, b]) => b > start && a < end)) folded.delete(at);
          return !tr.docChanged && folded.size === state.folded.size ? state : draw(tr.doc, folded);
        },
      },
      props: { decorations: (state) => pluginKey.getState(state)?.marks },
    }),
  ],
});
