// Where the user's notes are in the document. A note follows its text while the editor is open. In a
// new editor it is found again by its words and what is around them, or has no place: never a guess.
import { Extension } from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { NewNote, Note } from "../notes/store";
import { isMove, movedBy } from "./blocks";

export interface Place {
  /** Of the note. `WRITING`: the one the user is writing now. */
  id: number;
  from: number;
  to: number;
  title?: string;
}
export const WRITING = 0;
/** Set on a transaction that brings in what another program wrote. */
export const EXTERNAL = "bbmdExternal";
/** Whether it may replace much more than it changes: what came from outside, also when that is undone. */
export const isBroad = (tr: Transaction) => tr.getMeta(EXTERNAL) === true || isHistoryTransaction(tr);

const pluginKey = new PluginKey<{ places: readonly Place[]; marks: DecorationSet }>("bbmdNotes");
const NONE = { places: [], marks: DecorationSet.empty };

export const placesOf = (state: EditorState): readonly Place[] => pluginKey.getState(state)?.places ?? [];
export const setPlaces = (view: EditorView, places: readonly Place[]) => view.dispatch(view.state.tr.setMeta(pluginKey, places));

export const NotePlaces = Extension.create({
  name: "bbmdNotes",
  addProseMirrorPlugins: () => [
    new Plugin({
      key: pluginKey,
      state: {
        init: () => NONE as { places: readonly Place[]; marks: DecorationSet },
        apply(tr, state) {
          const set = tr.getMeta(pluginKey) as readonly Place[] | undefined;
          if (!set && (!tr.docChanged || !state.places.length)) return state;
          const outside = isBroad(tr);
          const places = (set ?? state.places.map((place) => follow(place, tr, outside))).filter(({ from, to }) => from < to);
          if (!places.length) return NONE;
          return { places, marks: set || outside || isMove(tr) ? DecorationSet.create(tr.doc, places.map(({ from, to, title }) => Decoration.inline(from, to, { class: "bbmd-note", ...(title && { title }) }))) : state.marks.map(tr.mapping, tr.doc) };
        },
      },
      props: { decorations: (state) => pluginKey.getState(state)?.marks },
    }),
  ],
});

function follow(place: Place, tr: Transaction, outside: boolean): Place {
  const by = movedBy(tr, place.from, place.to);
  if (by !== null) return { ...place, from: place.from + by, to: place.to + by };
  const next = { ...place, from: tr.mapping.map(place.from, 1), to: tr.mapping.map(place.to, -1) };
  if (!outside) return next;
  const spot = spotOf(tr.before, place.from, place.to);
  const now = next.from < next.to ? spotOf(tr.doc, next.from, next.to)?.words : "";
  if (spot?.words === now) return next;
  // One step from the first difference to the last, so what is between them seems replaced, too.
  const found = spot && findSpot(tr.doc, spot);
  if (found) return { ...place, ...found };
  // Or its text was edited, and most of it is still there.
  // shortcut: with another change further down, a note keeps only the part above the edit; compare block by block if that matters.
  const words = (text = "") => text.match(/[\p{L}\p{N}]+/gu) ?? [];
  const [before, after] = [words(spot?.words), new Set(words(now))];
  return before.filter((word) => after.has(word)).length * 2 > before.length ? next : { ...place, from: 0, to: 0 };
}

// ---- Finding them again

interface Flat {
  /** All text, with a line break before each block, and one character for what isn't text. */
  text: string;
  /** Where each piece is in `text` and in the document. */
  pieces: { at: number; pos: number; size: number }[];
}
const flats = new WeakMap<PMNode, Flat>();
/** The ends of the document, so a note at one of them is known by it. */
const [START, END] = ["\u0002", "\u0003"];

function flatten(doc: PMNode): Flat {
  let flat = flats.get(doc);
  if (flat) return flat;
  flat = { text: START, pieces: [] };
  const { pieces } = flat;
  doc.descendants((node, pos) => {
    if (node.isTextblock) flat!.text += "\n";
    const text = node.isText ? node.text! : node.isLeaf ? "\uFFFC" : "";
    if (!text) return;
    pieces.push({ at: flat!.text.length, pos, size: text.length });
    flat!.text += text;
  });
  flat.text += END;
  flats.set(doc, flat);
  return flat;
}

/** How much of the text around a note is kept: the least, and the most. */
const [AROUND, MOST] = [32, 2048];
const isOnce = (text: string, part: string) => text.indexOf(part) === text.lastIndexOf(part);

/** The words with what is on one side of them, as much as it takes to be nowhere else. Empty when nothing does. */
function side(text: string, part: (length: number) => string, words: string, above: boolean): string {
  for (let length = AROUND; length <= MOST; length *= 2) {
    const around = part(length);
    if (isOnce(text, above ? around + words : words + around)) return around;
  }
  return "";
}

/** What finds this part of the document again. Null when there is nothing in it. */
export function spotOf(doc: PMNode, from: number, to: number): Omit<NewNote, "note"> | null {
  const { text, pieces } = flatten(doc);
  const inside = pieces.filter(({ pos, size }) => pos < to && pos + size > from);
  if (!inside.length) return null;
  const [first, last] = [inside[0]!, inside.at(-1)!];
  const start = first.at + Math.max(0, from - first.pos);
  const end = last.at + Math.min(last.size, to - last.pos);
  const words = text.slice(start, end);
  return { words, once: isOnce(text, words), before: side(text, (length) => text.slice(Math.max(0, start - length), start), words, true), after: side(text, (length) => text.slice(end, end + length), words, false) };
}

/** Text that is only once in the document is still the one only with this many of its characters, and those next to it. */
const TELLING = 10;

function likeness(text: string, at: number, end: number, before: string, after: string): number {
  let [above, below] = [0, 0];
  while (above < before.length && text[at - 1 - above] === before[before.length - 1 - above]) above += 1;
  while (below < after.length && text[end + below] === after[below]) below += 1;
  return end - at + above + below;
}

/** The one place where all of what was above it, or all of what was below it, still is. Or the only place with these words, then and now. */
export function findSpot(doc: PMNode, { words, before, after, once }: Omit<NewNote, "note">): { from: number; to: number } | null {
  const { text, pieces } = flatten(doc);
  const all: number[] = [];
  for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + 1)) all.push(at);
  let sure = all.filter((at) => (before && text.endsWith(before, at)) || (after && text.startsWith(after, at + words.length)));
  if (!sure.length && once && all.length === 1 && likeness(text, all[0]!, all[0]! + words.length, before, after) >= TELLING) sure = all;
  if (sure.length !== 1) return null;
  const [start, end] = [sure[0]!, sure[0]! + words.length];
  const inside = pieces.filter(({ at, size }) => at < end && at + size > start);
  const [first, last] = [inside[0], inside.at(-1)];
  return first && last ? { from: first.pos + start - first.at, to: last.pos + end - last.at } : null;
}

/** Give each open note its place: the one it has, or where it is found. */
export function placeNotes(view: EditorView, notes: readonly Note[]) {
  const now = placesOf(view.state);
  const next = now.filter(({ id }) => id === WRITING);
  for (const note of notes) {
    if (note.state === "done") continue;
    const place = now.find(({ id }) => id === note.id) ?? findSpot(view.state.doc, note);
    if (place) next.push({ id: note.id, from: place.from, to: place.to, title: note.note });
  }
  if (next.length !== now.length || next.some((place, i) => place.id !== now[i]!.id)) setPlaces(view, next);
}
