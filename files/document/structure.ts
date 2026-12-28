// What follows from the document as a whole: the numbers of its lists and notes, its headings, and the texts its
// comments are on. Typing changes none of these, so it only moves them along.
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { AddMarkStep, RemoveMarkStep, ReplaceStep } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { numeral } from "./numbering";
import type { WordFile } from "./word-file";

export interface PlacedComment {
  id: string;
  from: number;
  to: number;
  /** Of a new one. */
  text: string | null;
  when: string | null;
}
export interface PlacedNote {
  pos: number;
  id: string;
  end: boolean;
  number: string;
  text: string;
  /** Its text can be edited. */
  simple: boolean;
}
export interface Heading {
  pos: number;
  level: number;
  text: string;
}
interface Structure {
  comments: PlacedComment[];
  notes: PlacedNote[];
  marks: DecorationSet;
  active: string | null;
}
export const structureKey = new PluginKey<Structure>("bbmdDocStructure");

const special = (node: PMNode) => node.type.name === "marker" || node.type.name === "note";
/** Letters and formatting in one paragraph, with no note and no end of a comment in it. */
function isTyping(tr: Transaction): boolean {
  return tr.steps.every((step, i) => {
    if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) return true;
    if (!(step instanceof ReplaceStep)) return false;
    const doc = tr.docs[i]!;
    const $from = doc.resolve(step.from);
    const { slice } = step;
    if (!$from.parent.inlineContent || step.to > $from.end() || slice.openStart || slice.openEnd || slice.content.firstChild?.isBlock) return false;
    let found = false;
    const look = (node: PMNode) => void (found ||= special(node));
    if (step.to > step.from) doc.nodesBetween(step.from, step.to, look);
    slice.content.forEach(look);
    return !found;
  });
}

function build(file: WordFile, doc: PMNode, active: string | null): Structure {
  const decorations: Decoration[] = [];
  const open = new Map<string, number>();
  const comments: PlacedComment[] = [];
  const notes: PlacedNote[] = [];
  const count = file.numbering.counter();
  const numbers = { foot: 0, end: 0 };
  let bodyEnd = doc.content.size;
  doc.descendants((node, pos) => {
    const { attrs } = node;
    switch (node.type.name) {
      case "footer": bodyEnd = pos; break;
      case "paragraph": {
        const more: Record<string, string> = {};
        const list = file.numbering.of(attrs.style, attrs.num, attrs.lvl);
        if (list) more["data-label"] = count(list.num, list.lvl);
        const level = file.styles.level(attrs.style);
        if (level !== null) Object.assign(more, { role: "heading", "aria-level": String(level + 1) });
        if (list || level !== null) decorations.push(Decoration.node(pos, pos + node.nodeSize, more));
        break;
      }
      case "marker":
        if (attrs.kind === "start") open.set(attrs.id, pos + 1);
        else if (attrs.kind === "ref") {
          const from = open.get(attrs.id);
          const comment = comments.find(({ id }) => id === attrs.id);
          if (comment) Object.assign(comment, { text: attrs.text, when: attrs.when });
          else comments.push({ id: attrs.id, from: from ?? pos, to: pos, text: attrs.text, when: attrs.when });
        } else if (attrs.kind === "end" && open.has(attrs.id)) comments.push({ id: attrs.id, from: open.get(attrs.id)!, to: pos, text: null, when: null });
        break;
      case "note": {
        const kind = attrs.end ? "end" : "foot";
        const known = file.notes[kind].get(attrs.id);
        numbers[kind] += 1;
        const number = attrs.end ? numeral(numbers.end, "lowerRoman") : String(numbers.foot);
        const text = attrs.text ?? known?.text ?? "";
        notes.push({ pos, id: attrs.id, end: attrs.end, number, text, simple: known?.simple ?? true });
        decorations.push(Decoration.node(pos, pos + 1, { "data-n": number, title: text }));
      }
    }
    return true;
  });
  for (const { id, from, to } of comments) if (to > from) decorations.push(Decoration.inline(from, to, { class: id === active ? "bbmd-doc-commented bbmd-doc-commented-now" : "bbmd-doc-commented", "data-comment": id }));
  if (notes.length) decorations.push(Decoration.widget(bodyEnd, () => notesList(notes), { side: -1, key: JSON.stringify(notes.map(({ number, text }) => [number, text])), ignoreSelection: true }));
  return { comments, notes, active, marks: DecorationSet.create(doc, decorations) };
}
function notesList(notes: readonly PlacedNote[]): HTMLElement {
  const list = document.createElement("div");
  list.className = "bbmd-doc-notes";
  list.contentEditable = "false";
  notes.forEach(({ number, text }, index) => {
    const line = document.createElement("div");
    line.dataset.note = String(index);
    const sign = document.createElement("sup");
    sign.textContent = number;
    line.append(sign, ` ${text}`);
    list.append(line);
  });
  return list;
}

export const structure = (file: WordFile) => new Plugin<Structure>({
  key: structureKey,
  state: {
    init: (_, state) => build(file, state.doc, null),
    apply(tr, now) {
      const active = tr.getMeta(structureKey) as string | null | undefined;
      if (active !== undefined && active !== now.active) return build(file, tr.doc, active);
      if (!tr.docChanged) return now;
      if (!isTyping(tr)) return build(file, tr.doc, now.active);
      return { ...now, marks: now.marks.map(tr.mapping, tr.doc), comments: now.comments.map((one) => ({ ...one, from: tr.mapping.map(one.from), to: tr.mapping.map(one.to, -1) })), notes: now.notes.map((one) => ({ ...one, pos: tr.mapping.map(one.pos) })) };
    },
  },
  props: { decorations: (state) => structureKey.getState(state)!.marks },
});
export const structureOf = (state: EditorState) => structureKey.getState(state)!;

/** Kept for each block, so that a look after an edit reads only that block again. */
const known = new WeakMap<PMNode, { heading: string | null; words: number; letters: number }>();
const WORD = /[\p{L}\p{N}]+(?:['’.,-][\p{L}\p{N}]+)*/gu;
export const wordsIn = (text: string) => text.match(WORD)?.length ?? 0;
export function overview(file: WordFile, doc: PMNode): { headings: Heading[]; words: number; letters: number } {
  const headings: Heading[] = [];
  let [words, letters] = [0, 0];
  doc.forEach((node, pos) => {
    if (node.type.name === "header" || node.type.name === "footer") return;
    let one = known.get(node);
    if (!one) {
      const text = node.isAtom ? "" : node.textBetween(0, node.content.size, "\n", (leaf) => (leaf.type.name === "br" ? "\n" : ""));
      known.set(node, (one = { heading: node.isTextblock ? text.trim() : null, words: wordsIn(text), letters: text.replace(/\n/g, "").length }));
    }
    words += one.words;
    letters += one.letters;
    const level = one.heading ? file.styles.level(node.attrs.style) : null;
    if (level !== null) headings.push({ pos, level, text: one.heading! });
  });
  return { headings, words, letters };
}
/** The heading a place is under. */
function headingAbove(file: WordFile, doc: PMNode, pos: number): string {
  for (let index = doc.resolve(pos).index(0); index >= 0; index -= 1) {
    const node = doc.maybeChild(index);
    if (node?.isTextblock && node.textContent.trim() && file.styles.level(node.attrs.style) !== null) return node.textContent.trim();
  }
  return "";
}

/**
 * Where a selection is, as an agent finds it: `paragraph 12, under “Costs”`, or `table 2, row 3, column 1`. Counted from 1,
 * as python-docx does: `paragraphs` are those of the page itself, without the ones in tables, headers and content controls.
 */
export function placeOf(file: WordFile, doc: PMNode, from: number, to: number): string {
  const [start, end] = [doc.resolve(from), doc.resolve(to)];
  const countTo = (index: number, type: string) => {
    let count = 0;
    for (let i = 0; i <= index; i += 1) if (doc.child(i).type.name === type) count += 1;
    return count;
  };
  const above = headingAbove(file, doc, from);
  const under = above ? `under “${above}”` : "";
  if (!start.depth || !end.depth) return under;
  const [first, last] = [start.node(1), end.node(1)];
  let place = "";
  if (first === last && first.type.name === "table" && start.depth >= 3) {
    // The column as Word counts it: a wide cell covers some.
    let column = 1;
    start.node(2).forEach((cell, _, i) => void (i < start.index(2) && (column += Number(cell.attrs.colspan) || 1)));
    place = `table ${countTo(start.index(0), "table")}, row ${start.index(1) + 1}, column ${column}`;
  } else if (first.type.name === "paragraph" && last.type.name === "paragraph") {
    // Up to the start of a paragraph is not in it.
    const [a, b] = [countTo(start.index(0), "paragraph"), countTo(end.index(0), "paragraph") - (to > from && end.parentOffset === 0 && start.index(0) !== end.index(0) ? 1 : 0)];
    place = a === b ? `paragraph ${a}` : `paragraphs ${a}-${b}`;
  } else if (first.type.name === "header" || first.type.name === "footer") return `the ${first.type.name}`;
  return [place, under].filter(Boolean).join(", ");
}
/** Where such a place starts. */
export function findPlace(doc: PMNode, place: string): number | null {
  const [, type, number, row] = /^(paragraph|table)s? (\d+)(?:[^,]*, row (\d+))?/.exec(place) ?? [];
  let left = Number(number);
  let found: number | null = null;
  doc.forEach((node, at) => {
    if (found !== null || node.type.name !== type || (left -= 1) > 0) return;
    found = at;
    if (row) for (let i = 0, next = at + 1; i < Number(row) && i < node.childCount; next += node.child(i).nodeSize, i += 1) found = next;
  });
  return found;
}
