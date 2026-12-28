// Footnotes and reference links, as a reader sees them: `[^note]` as a small number with its note on
// hover, `[text][name]` as the link it is. Each stays its source text in the document (nodes/raw-text.ts),
// so this only looks at them.
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import type { ReplaceStep } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { definitionLabel, referenceLabel } from "./marked";
import { isTyping } from "./outside-changes";
import { definitionOf, noteText } from "./shown-text";

interface Piece {
  kind: "reference" | "definition" | "footnote";
  raw: string;
  label: string;
  /** From the start of its top-level block. */
  offset: number;
  size: number;
}
export interface Place {
  raw: string;
  at: number;
}
interface State {
  /** What each name stands for. The first one with a name counts. */
  defined: Map<string, Place>;
  /** How often each name is used. */
  used: Map<string, number>;
  marks: DecorationSet;
}

const known = new WeakMap<PMNode, Piece[]>();
function piecesOf(block: PMNode): Piece[] {
  let pieces = known.get(block);
  if (!pieces) {
    const found: Piece[] = [];
    const visit = (node: PMNode, offset: number) => {
      const { kind, raw } = node.attrs as Piece;
      const label = kind === "reference" ? referenceLabel(raw) : kind === "definition" || kind === "footnote" ? definitionLabel(raw) : null;
      if (label !== null) found.push({ kind, raw, label, offset, size: node.nodeSize });
    };
    visit(block, 0);
    block.descendants((node, at) => visit(node, at + 1));
    known.set(block, (pieces = found));
  }
  return pieces;
}

const MAX_HINT = 600;

function read(doc: PMNode): State {
  const defined: State["defined"] = new Map();
  const used: State["used"] = new Map();
  const all: (Piece & { at: number })[] = [];
  doc.forEach((block, start) => {
    for (const piece of piecesOf(block)) all.push({ ...piece, at: start + piece.offset });
  });
  for (const { kind, label, raw, at } of all) {
    if (kind === "reference") used.set(label, (used.get(label) ?? 0) + 1);
    else if (!defined.has(label)) defined.set(label, { raw, at });
  }
  // As on GitHub: numbered in the order they are used.
  const numbers = new Map<string, number>();
  for (const { kind, label } of all) if (kind === "reference" && label.startsWith("^") && !numbers.has(label)) numbers.set(label, numbers.size + 1);
  const marks = all.flatMap(({ kind, label, at, size }) => {
    const attrs: Record<string, string> = {};
    const number = label.startsWith("^") ? numbers.get(label) : undefined;
    if (number) attrs["data-number"] = String(number);
    if (kind === "reference") {
      const raw = defined.get(label)?.raw;
      attrs.title = !raw ? "Nothing in this file says where this goes." : label.startsWith("^") ? noteText(raw).slice(0, MAX_HINT) : (definitionOf(raw)?.href ?? "");
      if (!raw) attrs.class = "bbmd-broken-link";
    }
    return Object.keys(attrs).length ? [Decoration.node(at, at + size, attrs)] : [];
  });
  return { defined, used, marks: DecorationSet.create(doc, marks) };
}

const pluginKey = new PluginKey<State>("bbmdReferences");
export const definedAs = (state: EditorState, label: string): Place | undefined => pluginKey.getState(state)?.defined.get(label);
export const timesUsed = (state: EditorState, label: string): number => pluginKey.getState(state)?.used.get(label) ?? 0;
/** A number no footnote here has. */
export function freeNumber(state: EditorState): number {
  const { defined, used } = pluginKey.getState(state) ?? read(state.doc);
  let number = 1;
  while (defined.has(`^${number}`) || used.has(`^${number}`)) number += 1;
  return number;
}

export const References = Extension.create({
  name: "bbmdReferences",
  addProseMirrorPlugins: () => [
    new Plugin<State>({
      key: pluginKey,
      state: {
        init: (_, { doc }) => read(doc),
        apply(tr, state, { doc: before }) {
          if (!tr.docChanged) return state;
          if (isTyping(tr)) {
            const at = tr.doc.resolve((tr.steps[0] as ReplaceStep).from).index(0);
            // It can take a piece out, too.
            if (![before, tr.doc].some((doc) => piecesOf(doc.child(at)).length)) return { ...state, defined: moved(state.defined, tr.mapping), marks: state.marks.map(tr.mapping, tr.doc) };
          }
          return read(tr.doc);
        },
      },
      props: { decorations: (state) => pluginKey.getState(state)?.marks },
    }),
  ],
});

function moved(places: State["defined"], mapping: { map(at: number): number }): State["defined"] {
  return places.size ? new Map(Array.from(places, ([label, { raw, at }]) => [label, { raw, at: mapping.map(at) }])) : places;
}
