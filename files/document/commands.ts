// What the toolbar, the keys and the menus do to the document.
import type { Mark, Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { canSplit } from "@tiptap/pm/transform";
import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, CellSelection, isInTable, selectedRect, TableMap } from "@tiptap/pm/tables";
import { closeHistory } from "@tiptap/pm/history";
import type { EditorView } from "@tiptap/pm/view";
import { merged, PARA, RUN, type ParaProps, type RunProps } from "./props";
import type { ListKind } from "./numbering";
import { structureKey, structureOf } from "./structure";
import type { WordFile } from "./word-file";

export interface Doc {
  view: EditorView;
  file: WordFile;
}
const go = ({ view }: Doc, tr: Transaction) => {
  view.dispatch(tr.scrollIntoView());
  view.focus();
};
const runOf = (marks: readonly Mark[] | null | undefined) => marks?.find(({ type }) => type.name === "run") ?? null;
const same = (props: object, empty: object) => Object.keys(empty).every((key) => (props as Record<string, unknown>)[key] === null);

/** The paragraphs in the selection. */
export function paragraphsIn(state: EditorState): { pos: number; node: PMNode }[] {
  const found = new Map<number, PMNode>();
  for (const { $from, $to } of state.selection.ranges) state.doc.nodesBetween($from.pos, Math.max($to.pos, $from.pos + (state.selection.empty ? 0 : 1)), (node, pos) => void (node.type.name === "paragraph" && found.set(pos, node)));
  if (!found.size) {
    const { $from } = state.selection;
    if ($from.parent.type.name === "paragraph") found.set($from.before(), $from.parent);
  }
  return [...found].map(([pos, node]) => ({ pos, node }));
}
/** The texts and pieces in the selection, as far as they are in it. */
function eachInline(state: EditorState, does: (node: PMNode, from: number, to: number, parent: PMNode) => void) {
  for (const { $from, $to } of state.selection.ranges) {
    state.doc.nodesBetween($from.pos, $to.pos, (node, pos, parent) => {
      if (node.isInline) does(node, Math.max(pos, $from.pos), Math.min(pos + node.nodeSize, $to.pos), parent!);
    });
  }
}

/** Formatting for the selected text, or for what is typed next. */
export function setRun(doc: Doc, change: Partial<RunProps> | ((run: RunProps) => Partial<RunProps>)) {
  const { state } = doc.view;
  const type = state.schema.marks.run!;
  const next = (old: Mark | null) => {
    const attrs = { rpr: null, ...RUN, ...old?.attrs };
    const now = { ...attrs, ...(typeof change === "function" ? change(attrs) : change) };
    return now.rpr === null && same(now, RUN) ? null : type.create(now);
  };
  const { tr } = state;
  if (state.selection.empty) {
    const marks = state.storedMarks ?? state.selection.$from.marks();
    const mark = next(runOf(marks));
    tr.setStoredMarks([...type.removeFromSet(marks), ...(mark ? [mark] : [])]);
  } else {
    eachInline(state, (node, from, to) => {
      const old = runOf(node.marks);
      const mark = next(old);
      if (mark) tr.addMark(from, to, mark);
      else if (old) tr.removeMark(from, to, type);
    });
  }
  go(doc, tr);
}

export function setParagraphs(doc: Doc, change: (para: ParaProps, node: PMNode) => Partial<ParaProps> | null) {
  const { tr } = doc.view.state;
  for (const { pos, node } of paragraphsIn(doc.view.state)) {
    const now = change(node.attrs as ParaProps, node);
    if (now) tr.setNodeMarkup(pos, null, { ...node.attrs, ...now });
  }
  // The caret keeps its formatting.
  go(doc, tr.setStoredMarks(doc.view.state.storedMarks));
}

/** What the text and the paragraph at the selection look like: the style with all that is set over it. */
export interface Shown {
  /** Null in either: more than one. */
  run: { [K in keyof RunProps]: RunProps[K] };
  style: string | null;
  styles: number;
  para: ParaProps;
  list: { num: string; lvl: number; kind: ListKind } | null;
  table: boolean;
  link: Mark | null;
  empty: boolean;
}
/** So many texts are looked at to say what they have in common. */
const MOST = 400;
export function shownAt(file: WordFile, state: EditorState): Shown {
  const { selection } = state;
  const looks = new Map<string | null, RunProps>();
  const base = (style: string | null) => {
    let look = looks.get(style);
    if (!look) looks.set(style, (look = file.styles.look(style).run));
    return look;
  };
  let run: RunProps | null = null;
  const also = (parent: PMNode, mark: Mark | null) => {
    const own = mark?.attrs as RunProps | undefined;
    const one = own ? merged(base(parent.attrs.style), file.styles.char(own.style), own) : base(parent.attrs.style);
    if (!run) run = { ...one };
    else for (const key in run) if (run[key as keyof RunProps] !== one[key as keyof RunProps]) (run as unknown as Record<string, unknown>)[key] = null;
  };
  const { $from } = selection;
  if (selection.empty) {
    if ($from.parent.isTextblock) also($from.parent, runOf(state.storedMarks ?? $from.marks()));
  } else {
    let seen = 0;
    eachInline(state, (node, _from, _to, parent) => {
      if (node.type.name === "marker" || (seen += 1) > MOST) return;
      also(parent, runOf(node.marks));
    });
  }
  const all = paragraphsIn(state);
  const first = all[0]?.node.attrs as ParaProps | undefined;
  const list = first ? file.numbering.of(first.style, first.num, first.lvl) : null;
  const level = list && first!.num !== null ? file.numbering.level(list.num, list.lvl) : null;
  const look = file.styles.look(first?.style ?? null).para;
  const para = merged(look, level ? { left: level.left, first: level.first } : {}, first ?? {});
  const link = $from.marks().find(({ type }) => type.name === "link") ?? $from.nodeAfter?.marks.find(({ type }) => type.name === "link") ?? null;
  return {
    run: run ?? base(null),
    style: first?.style ?? file.styles.normal?.id ?? null,
    styles: new Set(all.map(({ node }) => node.attrs.style ?? file.styles.normal?.id ?? null)).size,
    para,
    list: list && { ...list, kind: file.numbering.kind(list.num, list.lvl) },
    table: isInTable(state),
    link,
    empty: selection.empty,
  };
}

/** The style of the paragraphs. A font, a size or a colour all of a paragraph has gives way to it. */
export function setStyle(doc: Doc, id: string) {
  const { state } = doc.view;
  const style = id === doc.file.styles.normal?.id ? null : id;
  const { tr } = state;
  for (const { pos, node } of paragraphsIn(state)) {
    const ownList = style !== null && doc.file.styles.look(style).para.num !== null;
    tr.setNodeMarkup(pos, null, { ...node.attrs, style, ...(ownList ? { num: null, lvl: null, left: null, first: null } : {}) });
    const texts: { node: PMNode; at: number }[] = [];
    node.forEach((child, at) => void (child.isText && texts.push({ node: child, at: pos + 1 + at })));
    const whole = (["font", "size", "color"] as const).filter((key) => texts.length && texts.every((one) => runOf(one.node.marks)?.attrs[key] != null));
    if (!whole.length) continue;
    for (const one of texts) {
      const attrs = { ...runOf(one.node.marks)!.attrs, ...Object.fromEntries(whole.map((key) => [key, null])) };
      tr.addMark(one.at, one.at + one.node.nodeSize, state.schema.marks.run!.create(attrs));
    }
  }
  go(doc, tr);
}

export function clearFormatting(doc: Doc) {
  const { state } = doc.view;
  const { tr } = state;
  if (state.selection.empty) tr.setStoredMarks([]);
  for (const { $from, $to } of state.selection.ranges) tr.removeMark($from.pos, $to.pos, state.schema.marks.run!);
  for (const { pos, node } of paragraphsIn(state)) tr.setNodeMarkup(pos, null, { ...node.attrs, ...PARA, style: node.attrs.style, num: node.attrs.num, lvl: node.attrs.lvl, mark: node.attrs.mark, was: node.attrs.was, brk: node.attrs.brk, rtl: node.attrs.rtl });
  go(doc, tr);
}

export type Case = "upper" | "lower" | "title" | "sentence";
export function changeCase(doc: Doc, how: Case) {
  const { state } = doc.view;
  const { tr } = state;
  let starts = true;
  const parts: { from: number; to: number; text: string; marks: readonly Mark[] }[] = [];
  let within: PMNode | null = null;
  let letterBefore = false;
  eachInline(state, (node, from, to, parent) => {
    if (parent !== within) [starts, letterBefore, within] = [true, false, parent];
    if (!node.isText) return void (letterBefore = false);
    const at = from - (state.doc.resolve(from).pos - state.doc.resolve(from).textOffset);
    const text = node.text!.slice(at, at + to - from);
    let out = "";
    for (const letter of text) {
      const isLetter = /\p{L}/u.test(letter);
      if (how === "upper") out += letter.toUpperCase();
      else if (how === "lower") out += letter.toLowerCase();
      else if (how === "title") out += letterBefore ? letter.toLowerCase() : letter.toUpperCase();
      else {
        out += starts && isLetter ? letter.toUpperCase() : letter.toLowerCase();
        if (isLetter) starts = false;
        else if (/[.!?]/.test(letter)) starts = true;
      }
      letterBefore = isLetter || (letterBefore && /[’'\p{M}\p{N}]/u.test(letter));
    }
    if (out !== text) parts.push({ from, to, text: out, marks: node.marks });
  });
  const { anchor, head } = state.selection;
  for (const { from, to, text, marks } of parts.reverse()) tr.replaceWith(from, to, state.schema.text(text, marks));
  if (state.selection instanceof TextSelection) tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(anchor, anchor < head ? -1 : 1), tr.mapping.map(head, anchor < head ? 1 : -1)));
  go(doc, tr);
}

// Looks, to give them to other text.

export interface Copied {
  run: RunProps | null;
  para: ParaProps;
}
export function copyLook(doc: Doc): Copied {
  const { state } = doc.view;
  const { $from } = state.selection;
  const mark = (state.selection.empty ? $from.marks() : ($from.nodeAfter?.marks ?? $from.marks())).find(({ type }) => type.name === "run");
  const only = <T extends object>(from: object, keys: T): T => Object.fromEntries(Object.keys(keys).filter((key) => key !== "was" && key !== "mark").map((key) => [key, (from as Record<string, unknown>)[key]])) as T;
  return { run: mark ? only<RunProps>(mark.attrs, RUN) : null, para: only<ParaProps>($from.parent.isTextblock ? $from.parent.attrs : PARA, PARA) };
}
/** Gives the text the formatting that was copied. */
export function brush(doc: Doc, { run, para }: Copied) {
  setRun(doc, run ?? { ...PARA_RUN });
  const { view } = doc;
  const { from, to } = view.state.selection;
  const { tr } = view.state;
  view.state.doc.nodesBetween(from, to, (node, pos) => {
    // A part of a paragraph only takes the look of the text.
    if (node.type.name === "paragraph" && from <= pos + 1 && to >= pos + node.nodeSize - 1) tr.setNodeMarkup(pos, null, { ...node.attrs, ...para, mark: node.attrs.mark, was: node.attrs.was, brk: node.attrs.brk });
  });
  if (tr.docChanged) view.dispatch(tr);
}
const PARA_RUN = { font: null, size: null, b: null, i: null, u: null, strike: null, v: null, color: null, hl: null, caps: null, small: null, style: null } satisfies Partial<RunProps>;

/** ⇧F3 as in Word: small, large, and each word with a capital, for what is selected or the word at the caret. */
export function cycleCase(doc: Doc) {
  const { state } = doc.view;
  const { selection } = state;
  if (!selection.empty) return changeCase(doc, nextCase(state.doc.textBetween(selection.from, selection.to, " ")));
  const { $from } = selection;
  if (!$from.parent.isTextblock) return;
  const text = $from.parent.textBetween(0, $from.parent.content.size, "\ufffc", "\ufffc");
  const before = /[\p{L}\p{M}\p{N}’']*$/u.exec(text.slice(0, $from.parentOffset))![0].length;
  const after = /^[\p{L}\p{M}\p{N}’']*/u.exec(text.slice($from.parentOffset))![0].length;
  if (!before && !after) return;
  doc.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, $from.pos - before, $from.pos + after)));
  changeCase(doc, nextCase(text.slice($from.parentOffset - before, $from.parentOffset + after)));
  doc.view.dispatch(doc.view.state.tr.setSelection(TextSelection.create(doc.view.state.doc, Math.min($from.pos, doc.view.state.selection.to))));
}
const nextCase = (text: string): Case => (text === text.toLowerCase() ? "upper" : text === text.toUpperCase() ? "title" : "lower");

/** Moves the paragraphs, or the table, over what is before or after them. */
export function moveBlocks(doc: Doc, by: 1 | -1) {
  const { state } = doc.view;
  if (state.selection instanceof CellSelection) return;
  const range = state.selection.$from.blockRange(state.selection.$to);
  const other = range?.parent.maybeChild(by < 0 ? range.startIndex - 1 : range.endIndex);
  if (!range || !other || ["header", "footer"].includes(other.type.name)) return;
  const size = other.nodeSize;
  // What moves in the text is the other one, so the selection stays where it is.
  go(doc, by < 0 ? state.tr.delete(range.start - size, range.start).insert(range.end - size, other) : state.tr.delete(range.end, range.end + size).insert(range.start, other));
}

// Lists.

/** A list of this kind right above or below, to go on with. */
function beside(doc: Doc, kind: ListKind): string | null {
  const { state } = doc.view;
  const all = paragraphsIn(state);
  for (const [pos, side] of [[all[0]!.pos, -1], [all.at(-1)!.pos + all.at(-1)!.node.nodeSize, 1]] as const) {
    const $pos = state.doc.resolve(pos);
    const node = side < 0 ? $pos.nodeBefore : $pos.nodeAfter;
    if (node?.type.name !== "paragraph") continue;
    const list = doc.file.numbering.of(node.attrs.style, node.attrs.num, node.attrs.lvl);
    if (list && doc.file.numbering.kind(list.num, list.lvl) === kind && doc.file.numbering.level(list.num, 1)) return list.num;
  }
  return null;
}
const outOfList = (file: WordFile, para: ParaProps): Partial<ParaProps> => ({ num: file.styles.look(para.style).para.num === null ? null : "0", lvl: null });
export function toggleList(doc: Doc, kind: ListKind) {
  const { numbering } = doc.file;
  const all = paragraphsIn(doc.view.state);
  if (!all.length) return;
  const listOf = (para: ParaProps) => numbering.of(para.style, para.num, para.lvl);
  const on = all.every(({ node }) => {
    const list = listOf(node.attrs as ParaProps);
    return list && numbering.kind(list.num, list.lvl) === kind;
  });
  if (on) return setParagraphs(doc, (para) => outOfList(doc.file, para));
  const num = beside(doc, kind) ?? numbering.make(kind);
  setParagraphs(doc, (para) => ({ num, lvl: listOf(para)?.lvl ?? 0, left: null, first: null }));
}
export function restartList(doc: Doc) {
  const { state } = doc.view;
  const first = paragraphsIn(state)[0];
  const list = first && doc.file.numbering.of(first.node.attrs.style, first.node.attrs.num, first.node.attrs.lvl);
  if (!list) return;
  const num = doc.file.numbering.restart(list.num, list.lvl);
  const { tr } = state;
  // It and the rest of its list below.
  let done = false;
  state.doc.nodesBetween(first.pos, state.doc.content.size, (node, pos) => {
    if (done || pos < first.pos) return !done;
    if (node.type.name !== "paragraph") return true;
    const own = doc.file.numbering.of(node.attrs.style, node.attrs.num, node.attrs.lvl);
    if (own?.num === list.num) tr.setNodeMarkup(pos, null, { ...node.attrs, num, lvl: own.lvl });
    else if (own) done = true;
    return false;
  });
  go(doc, tr);
}
/** Further in or out: a level of a list, or half an inch. */
export function indent(doc: Doc, by: 1 | -1) {
  const { numbering, styles } = doc.file;
  setParagraphs(doc, (para) => {
    const list = numbering.of(para.style, para.num, para.lvl);
    if (list) {
      const lvl = Math.min(8, Math.max(0, list.lvl + by));
      if (lvl === list.lvl) return null;
      // A list with one level only moves.
      if (!numbering.level(list.num, lvl)) return { left: Math.max(0, (para.left ?? numbering.level(list.num, list.lvl)?.left ?? 0) + 18 * by) };
      return { num: list.num, lvl, left: null, first: null };
    }
    return { left: Math.max(0, (para.left ?? styles.look(para.style).para.left ?? 0) + 36 * by) };
  });
}

// Keys.

/** A new paragraph. The style may say which one comes after it. */
export function enter(doc: Doc): boolean {
  const { view, file } = doc;
  const { state } = view;
  const { selection } = state;
  if (selection instanceof CellSelection) return false;
  const { $from, $to } = selection;
  if (selection instanceof NodeSelection && selection.node.isBlock) {
    const { tr } = state;
    tr.insert(selection.to, state.schema.nodes.paragraph!.create());
    go(doc, tr.setSelection(TextSelection.create(tr.doc, selection.to + 1)));
    return true;
  }
  if ($from.parent.type.name !== "paragraph") return false;
  const para = $from.parent.attrs as ParaProps;
  const list = file.numbering.of(para.style, para.num, para.lvl);
  const check = $from.parent.firstChild?.type.name === "check";
  const text = $from.parent.textContent.trim();
  if (selection.empty && !text && (check || list) && $from.parent.childCount <= (check ? 2 : 0)) {
    const { tr } = state;
    if (check) go(doc, tr.delete($from.start(), $from.end()));
    else if (list!.lvl > 0 && file.numbering.level(list!.num, list!.lvl - 1)) indent(doc, -1);
    else setParagraphs(doc, (one) => outOfList(file, one));
    return true;
  }
  const { tr } = state;
  if (!selection.empty) tr.deleteSelection();
  const $at = tr.selection.$from;
  const marks = state.storedMarks ?? ($to.parentOffset ? $from.marks() : null);
  const atEnd = $at.parentOffset === $at.parent.content.size;
  const next = atEnd ? (file.styles.all.get(para.style ?? file.styles.normal?.id ?? "")?.next ?? para.style) : para.style;
  const style = next === file.styles.normal?.id ? null : next;
  // The part before the caret keeps the place in the file. With nothing before it, the text below does.
  const above = $at.parentOffset === 0 && !atEnd;
  const fresh = { ...$at.parent.attrs, src: null, pre: null, brk: null, mark: null, was: null };
  const attrs = above ? $at.parent.attrs : { ...fresh, ...(style !== para.style ? { ...PARA, base: null, style } : {}) };
  if (!canSplit(tr.doc, $at.pos, 1, [{ type: $at.parent.type, attrs }])) return false;
  tr.split($at.pos, 1, [{ type: $at.parent.type, attrs }]);
  if (above) tr.setNodeMarkup($at.before(), null, { ...fresh, brk: para.brk });
  if (above && para.brk) tr.setNodeMarkup(tr.mapping.slice(tr.mapping.maps.length - 1).map($at.pos + 1), null, { ...attrs, brk: null });
  if (check && !above) {
    const at = tr.selection.from;
    tr.insert(at, [state.schema.nodes.check!.create(), state.schema.text(" ")]);
  } else if (marks && style === para.style) tr.setStoredMarks(marks.filter(({ type }) => type.name === "run"));
  go(doc, tr);
  return true;
}

/** At the start of an item, it is no item any more; at the start of an indented paragraph, the indent goes. */
export function backspace(doc: Doc): boolean {
  const { state } = doc.view;
  const { selection } = state;
  if (!selection.empty || !(selection instanceof TextSelection)) return false;
  const { $from } = selection;
  // The end of a bookmark or a comment can't be seen: it is what stands before it that goes.
  let at = $from.pos;
  while (at > $from.start() && state.doc.resolve(at).nodeBefore?.type.name === "marker") at -= 1;
  if (at > $from.start()) {
    if (at === $from.pos) return false;
    const before = state.doc.resolve(at).nodeBefore!;
    const size = before.isText ? (Array.from(segments(before.text!)).at(-1)?.length ?? 1) : 1;
    go(doc, state.tr.delete(at - size, at));
    return true;
  }
  const para = $from.parent.attrs as ParaProps;
  if (doc.file.numbering.of(para.style, para.num, para.lvl)) {
    setParagraphs(doc, (one) => outOfList(doc.file, one));
    return true;
  }
  if ((para.first ?? 0) > 0 || (para.left ?? 0) > 0) {
    setParagraphs(doc, (one) => ((one.first ?? 0) > 0 ? { first: null } : { left: one.left! > 36 ? one.left! - 36 : null }));
    return true;
  }
  if (at === $from.pos) return false;
  doc.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, at)));
  return false;
}
const segments = (text: string): string[] => (typeof Intl.Segmenter === "undefined" ? Array.from(text) : Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text.slice(-40)), ({ segment }) => segment));

/** All of the text, or of the header or cell the caret is in. */
export function selectAll(doc: Doc) {
  const { state } = doc.view;
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if (!["header", "footer"].includes($from.node(depth).type.name)) continue;
    return doc.view.dispatch(state.tr.setSelection(TextSelection.between(state.doc.resolve($from.start(depth)), state.doc.resolve($from.end(depth)))));
  }
  const { first, last } = bodyOf(state.doc);
  doc.view.dispatch(state.tr.setSelection(TextSelection.between(state.doc.resolve(first), state.doc.resolve(last))));
}
/** Where the text starts and ends, without header and footer. */
export function bodyOf(doc: PMNode): { first: number; last: number } {
  const first = doc.firstChild!.type.name === "header" ? doc.firstChild!.nodeSize : 0;
  const last = doc.content.size - (doc.lastChild!.type.name === "footer" ? doc.lastChild!.nodeSize : 0);
  return { first, last };
}

// What can be put in.

function insertInline(doc: Doc, nodes: PMNode[], select = false) {
  const { state } = doc.view;
  const { tr } = state;
  const run = runOf(state.storedMarks ?? state.selection.$from.marks());
  tr.replaceWith(state.selection.from, state.selection.to, run ? nodes.map((node) => node.mark(run.addToSet(node.marks))) : nodes);
  if (select) tr.setSelection(NodeSelection.create(tr.doc, tr.mapping.map(state.selection.from, -1)));
  go(doc, tr);
}
export const insertText = (doc: Doc, text: string) => insertInline(doc, [doc.view.state.schema.text(text)]);
export const insertBreak = (doc: Doc, name: "br" | "pageBreak") => insertInline(doc, [doc.view.state.schema.nodes[name]!.create()]);
/** A block below the paragraph the caret is in, or in its place when it is empty. */
function insertBlock(doc: Doc, block: PMNode, caret: "in" | "below") {
  const { state } = doc.view;
  const { $from } = state.selection;
  const { tr } = state;
  const parent = $from.parent;
  const empty = parent.isTextblock && !parent.content.size;
  const at = parent.isTextblock ? (empty ? $from.before() : $from.after()) : state.selection.to;
  if (empty) tr.delete($from.before(), $from.after());
  tr.insert(at, block);
  const end = at + block.nodeSize;
  if (tr.doc.resolve(end).nodeAfter?.type.name !== "paragraph") tr.insert(end, state.schema.nodes.paragraph!.create());
  tr.setSelection(Selection.near(tr.doc.resolve(caret === "in" ? at + 1 : end + 1)));
  go(doc, tr);
}
export const insertLine = (doc: Doc) => insertBlock(doc, doc.view.state.schema.nodes.paragraph!.create({ ...PARA, border: "bottom:single:6:auto:1" }), "below");
/** The width of the text, in pixels. */
export const textWidth = ({ page }: WordFile) => Math.round(((page.width - page.left - page.right) * 96) / 72);

export function insertTable(doc: Doc, rows: number, columns: number) {
  const { nodes } = doc.view.state.schema;
  const width = Math.floor(textWidth(doc.file) / columns);
  const row = () => nodes.tableRow!.create(null, Array.from({ length: columns }, () => nodes.tableCell!.create({ colwidth: [width] }, nodes.paragraph!.create())));
  insertBlock(doc, nodes.table!.create({ border: "all", look: "fr fc hb" }, Array.from({ length: rows }, row)), "in");
}
/** It adds a row or a column with the look of the one beside it. */
export function grow(doc: Doc, what: "above" | "below" | "left" | "right") {
  const { view } = doc;
  const command = { above: addRowBefore, below: addRowAfter, left: addColumnBefore, right: addColumnAfter }[what];
  const before = selectedRect(view.state);
  const isRow = what === "above" || what === "below";
  command(view.state, (tr) => {
    const table = tr.doc.nodeAt(before.tableStart - 1)!;
    const map = TableMap.get(table);
    const at = what === "above" ? before.top : what === "below" ? before.bottom : what === "left" ? before.left : before.right;
    const from = what === "above" || what === "left" ? at + 1 : at - 1;
    for (let other = 0; other < (isRow ? map.width : map.height); other += 1) {
      const place = (line: number) => map.map[isRow ? line * map.width + other : other * map.width + line];
      const [to, source] = [place(at)!, place(from)];
      const cell = table.nodeAt(to)!;
      if (cell.attrs.base !== null || source === undefined || source === to) continue;
      const like = table.nodeAt(source)!.attrs;
      tr.setNodeMarkup(before.tableStart + to, null, { ...cell.attrs, base: like.base, fill: like.fill, valign: like.valign, border: like.border, colwidth: isRow && cell.attrs.colspan === like.colspan ? like.colwidth : cell.attrs.colwidth });
    }
    if (!isRow) shareColumns(tr, before.tableStart - 1, textWidth(doc.file));
    view.dispatch(tr.scrollIntoView());
  });
  view.focus();
}
/** A new column takes its room from the others, when the table would be wider than the page. */
function shareColumns(tr: Transaction, pos: number, most: number) {
  const table = tr.doc.nodeAt(pos)!;
  const map = TableMap.get(table);
  const widths: number[] = Array(map.width).fill(0);
  map.map.forEach((at, i) => {
    const column = i % map.width;
    widths[column] ||= (table.nodeAt(at)!.attrs.colwidth as number[] | null)?.[column - map.colCount(at)] ?? 0;
  });
  const known = widths.filter(Boolean);
  if (!known.length) return;
  const usual = known.reduce((sum, width) => sum + width, 0) / known.length;
  const full = widths.map((width) => width || usual);
  const total = full.reduce((sum, width) => sum + width, 0);
  const share = Math.min(1, Math.max(most, known.reduce((sum, width) => sum + width, 0)) / total);
  for (const at of new Set(map.map)) {
    const { attrs } = table.nodeAt(at)!;
    const column = map.colCount(at);
    tr.setNodeMarkup(pos + 1 + at, null, { ...attrs, colwidth: full.slice(column, column + attrs.colspan).map((width) => Math.round(width * share)) });
  }
}
/** The cells that are selected, or the one the caret is in. */
export function setCells(doc: Doc, change: Record<string, unknown>) {
  const { state } = doc.view;
  const { tr } = state;
  const rect = selectedRect(state);
  for (const at of rect.map.cellsInRect(rect)) tr.setNodeMarkup(rect.tableStart + at, null, { ...rect.table.nodeAt(at)!.attrs, ...change });
  go(doc, tr);
}
export function setTable(doc: Doc, change: Record<string, unknown>) {
  const { state } = doc.view;
  const rect = selectedRect(state);
  const { tr } = state;
  if ("border" in change) for (const at of new Set(rect.map.map)) if (rect.table.nodeAt(at)!.attrs.border) tr.setNodeMarkup(rect.tableStart + at, null, { ...rect.table.nodeAt(at)!.attrs, border: null });
  go(doc, tr.setNodeMarkup(rect.tableStart - 1, null, { ...rect.table.attrs, ...change }));
}
export function toggleHead(doc: Doc) {
  const { state } = doc.view;
  const { table, tableStart } = selectedRect(state);
  const row = table.firstChild!;
  go(doc, state.tr.setNodeMarkup(tableStart, null, { ...row.attrs, head: !row.attrs.head }));
}

/** The width and height of a picture, from its first bytes. */
export function sizeOf(bytes: Uint8Array, type: string): { w: number; h: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  try {
    if (type === "image/png") return { w: view.getUint32(16), h: view.getUint32(20) };
    if (type === "image/gif") return { w: view.getUint16(6, true), h: view.getUint16(8, true) };
    for (let at = 2; at < bytes.length; at += 2 + view.getUint16(at + 2)) {
      const kind = view.getUint8(at + 1);
      if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) return { w: view.getUint16(at + 7), h: view.getUint16(at + 5) };
    }
  } catch {
    // too short
  }
  return null;
}

const LARGEST = 20 * 1024 * 1024;
/** Pictures from a file, the clipboard or a drop. Returns what is wrong with those that can't be used. */
export async function insertImages(doc: Doc, files: readonly File[], at?: number): Promise<string | null> {
  const made: PMNode[] = [];
  let problem: string | null = null;
  for (const one of files) {
    if (!/^image\/(?:png|jpeg|gif)$/.test(one.type)) {
      problem = "Word shows PNG, JPEG and GIF pictures. This one has another type.";
      continue;
    }
    if (one.size > LARGEST) {
      problem = "This picture is larger than 20 MB.";
      continue;
    }
    const bytes = new Uint8Array(await one.arrayBuffer());
    const size = sizeOf(bytes, one.type);
    if (!size?.w || !size.h) {
      problem = "This picture is damaged.";
      continue;
    }
    const scale = Math.min(1, textWidth(doc.file) / size.w);
    const path = `new-${doc.file.pictures.size + 1}.${one.type.split("/")[1]}`;
    doc.file.pictures.set(path, { bytes, type: one.type });
    made.push(doc.view.state.schema.nodes.image!.create({ path, w: Math.max(1, Math.round(size.w * scale)), h: Math.max(1, Math.round(size.h * scale)), alt: "" }));
  }
  if (!made.length || doc.view.isDestroyed) return problem;
  if (at === undefined) insertInline(doc, made, made.length === 1);
  else {
    const { tr } = doc.view.state;
    const $at = tr.doc.resolve(Math.min(at, tr.doc.content.size));
    if ($at.parent.inlineContent) tr.insert(at, made);
    else tr.insert(at, doc.view.state.schema.nodes.paragraph!.create(null, made));
    go(doc, tr);
  }
  return problem;
}

// Links.

/** Where the link at the selection starts and ends. */
export function linkRange(state: EditorState): { from: number; to: number; mark: Mark } | null {
  const { $from } = state.selection;
  const parent = $from.parent;
  if (!parent.inlineContent) return null;
  const at = $from.start();
  const pieces: { from: number; to: number; mark: Mark }[] = [];
  parent.forEach((node, offset) => {
    const mark = node.marks.find(({ type }) => type.name === "link");
    if (!mark) return;
    const last = pieces.at(-1);
    if (last && last.to === at + offset && last.mark.eq(mark)) last.to += node.nodeSize;
    else pieces.push({ from: at + offset, to: at + offset + node.nodeSize, mark });
  });
  return pieces.find(({ from, to }) => from <= $from.pos && to >= $from.pos && !(to === $from.pos && !state.selection.empty)) ?? null;
}
/** Only addresses that a click may open. */
export const isSafe = (href: string) => /^(?:https?:\/\/|mailto:)/i.test(href);
export function addressOf(text: string): string | null {
  const address = text.trim();
  if (isSafe(address) || address.startsWith("#")) return address;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return `mailto:${address}`;
  if (/^[\w-]+(?:\.[\w-]+)+(?:[/?#:]\S*)?$/.test(address)) return `https://${address}`;
  return null;
}
const linkLook = ({ styles }: WordFile): Partial<RunProps> => {
  const style = [...styles.all.values()].find(({ name, type }) => type === "character" && name === "Hyperlink");
  return style ? { style: style.id } : { color: "#0563c1", u: "single" };
};
/** Makes a link of the address right before `pos`, once it is typed. It is a step of its own to take back. */
export function linkTyped(doc: Doc, pos: number) {
  const { state } = doc.view;
  const $pos = state.doc.resolve(pos);
  const word = /(?:^|[\s(“"\ufffc])((?:https?:\/\/|www\.)[^\s\ufffc]+|[^\s@\ufffc(“"]+@[^\s@\ufffc]+\.[a-z]{2,})$/i.exec($pos.parent.textBetween(0, $pos.parentOffset, "\ufffc", "\ufffc"))?.[1];
  // A full stop after it is the sentence's.
  const text = word?.replace(/[.,;:!?”"'’)\]]+$/, "");
  const href = text && addressOf(text);
  if (!href) return;
  const from = pos - word!.length;
  const to = from + text.length;
  const { link, run } = state.schema.marks;
  if (state.doc.rangeHasMark(from, to, link!)) return;
  const own = runOf(state.doc.nodeAt(from)!.marks)?.attrs;
  const { storedMarks } = state;
  doc.view.dispatch(closeHistory(state.tr.addMark(from, to, link!.create({ href })).addMark(from, to, run!.create({ rpr: null, ...RUN, ...own, ...linkLook(doc.file) })).setStoredMarks(storedMarks)));
}
export function setLink(doc: Doc, href: string, text: string) {
  const { state } = doc.view;
  const { schema } = state;
  const old = linkRange(state);
  const { from, to } = old ?? state.selection;
  const { tr } = state;
  const mark = schema.marks.link!.create(href.startsWith("#") ? { anchor: href.slice(1) } : { href });
  const shown = state.doc.textBetween(from, to);
  let end = to;
  if (text !== shown || from === to) {
    const marks = (old ? state.doc.nodeAt(from)!.marks : (state.storedMarks ?? state.doc.resolve(from).marks())).filter(({ type }) => type.name !== "link");
    tr.replaceWith(from, to, schema.text(text || href, marks));
    end = from + (text || href).length;
  } else if (old) tr.removeMark(from, to, old.mark);
  tr.addMark(from, end, mark);
  if (!old) {
    const run = runOf(tr.doc.nodeAt(from)!.marks)?.attrs;
    tr.addMark(from, end, schema.marks.run!.create({ rpr: null, ...RUN, ...run, ...linkLook(doc.file) }));
  }
  go(doc, tr.setSelection(TextSelection.create(tr.doc, end)));
}
export function removeLink(doc: Doc) {
  const { state } = doc.view;
  const link = linkRange(state);
  if (!link) return;
  const { tr } = state;
  tr.removeMark(link.from, link.to, state.schema.marks.link!);
  state.doc.nodesBetween(link.from, link.to, (node, pos) => {
    const run = node.isInline ? runOf(node.marks) : null;
    if (!run) return;
    // Only what makes it look like one.
    const style = doc.file.styles.all.get(run.attrs.style)?.name === "Hyperlink";
    const attrs = { ...run.attrs, ...(style ? { style: null } : {}), ...(run.attrs.u === "single" ? { u: null, color: null } : {}) };
    tr.addMark(Math.max(pos, link.from), Math.min(pos + node.nodeSize, link.to), state.schema.marks.run!.create(attrs));
  });
  go(doc, tr);
}

// Comments and notes.

export function addComment(doc: Doc, text: string) {
  const { state } = doc.view;
  const { from, to } = state.selection;
  const { marker } = state.schema.nodes;
  const id = doc.file.fresh();
  const more = { id, text, when: `${new Date().toISOString().slice(0, 19)}Z` };
  const { tr } = state;
  tr.insert(to, [marker!.create({ kind: "end", id }), marker!.create({ kind: "ref", ...more })]);
  tr.insert(from, marker!.create({ kind: "start", id }));
  go(doc, tr.setSelection(TextSelection.create(tr.doc, to + 1)).setMeta(structureKey, id));
}
/** With the answers to it. */
export function deleteComment(doc: Doc, id: string) {
  const ids = new Set([id, ...[...doc.file.comments.values()].filter(({ parent }) => parent === id).map((one) => one.id)]);
  const { tr, doc: now } = doc.view.state;
  const at: number[] = [];
  now.descendants((node, pos) => void (node.type.name === "marker" && ["start", "end", "ref"].includes(node.attrs.kind) && ids.has(node.attrs.id) && at.push(pos)));
  for (const pos of at.reverse()) tr.delete(pos, pos + 1);
  go(doc, tr);
}
export function insertNote(doc: Doc, text: string) {
  const { state } = doc.view;
  const { schema } = state;
  const style = [...doc.file.styles.all.values()].find(({ name, type }) => type === "character" && /^footnote reference$/i.test(name));
  const run = schema.marks.run!.create({ rpr: null, ...RUN, ...(style ? { style: style.id } : { v: "superscript" }) });
  go(doc, state.tr.insert(state.selection.to, schema.nodes.note!.create({ id: doc.file.fresh(), text }, null, [run])));
}
export function setNote(doc: Doc, pos: number, text: string) {
  const node = doc.view.state.doc.nodeAt(pos);
  if (node?.type.name === "note") go(doc, doc.view.state.tr.setNodeMarkup(pos, null, { ...node.attrs, text }, node.marks));
}
export const notesOf = (state: EditorState) => structureOf(state).notes;

/** A box to tick before each paragraph of the selection, or none any more. */
export function toggleChecks(doc: Doc) {
  const { state } = doc.view;
  const { schema } = state;
  const all = paragraphsIn(state);
  const has = ({ node }: { node: PMNode }) => node.firstChild?.type.name === "check";
  const { tr } = state;
  if (all.every(has)) for (const { pos, node } of [...all].reverse()) tr.delete(pos + 1, pos + 2 + (node.maybeChild(1)?.text?.startsWith(" ") ? 1 : 0));
  else for (const one of [...all].reverse()) if (!has(one)) tr.insert(one.pos + 1, [schema.nodes.check!.create(), schema.text(" ")]);
  go(doc, tr);
}

export function toggleEdge(doc: Doc, name: "header" | "footer") {
  const { state } = doc.view;
  const { schema } = state;
  const { first, last } = bodyOf(state.doc);
  const { tr } = state;
  const there = name === "header" ? first > 0 : last < state.doc.content.size;
  const at = name === "header" ? 0 : last;
  if (!there) tr.insert(at, schema.nodes[name]!.create({ label: name === "header" ? "Header" : "Footer" }, schema.nodes.paragraph!.create()));
  go(doc, tr.setSelection(Selection.near(tr.doc.resolve(at + 1))));
}

// Tracked changes.

export interface Change {
  from: number;
  to: number;
  kind: "ins" | "del" | "format";
  who: string;
  text: string;
}
/** Each change, in order. Those beside each other by one author are one. */
export function changesIn(doc: PMNode): Change[] {
  const changes: Change[] = [];
  const add = (from: number, to: number, kind: Change["kind"], who: string, text: string) => {
    const last = changes.at(-1);
    if (last && last.kind === kind && last.who === who && from - last.to <= 1) [last.to, last.text] = [to, last.text + text];
    else changes.push({ from, to, kind, who, text });
  };
  doc.descendants((node, pos) => {
    if (node.type.name === "paragraph") {
      if (node.attrs.was) add(pos, pos + 1, "format", node.attrs.was, "");
      return true;
    }
    if (!node.isInline) return true;
    let marked = false;
    for (const mark of node.marks) {
      if (mark.type.name === "ins" || mark.type.name === "del") {
        add(pos, pos + node.nodeSize, mark.type.name, mark.attrs.who, node.isText ? node.text! : "");
        marked = true;
      } else if (mark.type.name === "run" && mark.attrs.was && !marked) add(pos, pos + node.nodeSize, "format", mark.attrs.was, node.isText ? node.text! : "");
    }
    return true;
  });
  return changes;
}
/** Takes the changes between two places in, or takes them back. All of them without places. */
export function settleChanges(doc: Doc, accept: boolean, range?: { from: number; to: number }) {
  const { state } = doc.view;
  const { tr, schema } = state;
  const { from, to } = range ?? { from: 0, to: state.doc.content.size };
  const { ins, del, run: runType } = schema.marks;
  const gone: { from: number; to: number }[] = [];
  /** Paragraphs whose end goes: they join the one below. */
  const joins: number[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    const start = Math.max(pos, from);
    const end = Math.min(pos + node.nodeSize, to);
    if (node.type.name === "paragraph") {
      const { mark, was } = node.attrs;
      const whole = !range || (from <= pos + 1 && to >= pos + node.nodeSize - 1);
      const next: Record<string, unknown> = {};
      if (was && (!range || from <= pos)) {
        if (accept) next.was = null;
        else Object.assign(next, doc.file.paraBefore(node.attrs.base));
      }
      if (mark && whole) {
        next.mark = null;
        if ((mark === "ins") !== accept) joins.push(pos);
      }
      if (Object.keys(next).length) tr.setNodeMarkup(pos, null, { ...node.attrs, ...next });
      return true;
    }
    if (!node.isInline) return true;
    const change = node.marks.find(({ type }) => type === ins || type === del);
    if (change) {
      if ((change.type === ins) === accept) tr.removeMark(start, end, change.type);
      else gone.push({ from: start, to: end });
    } else if (node.type.name === "marker" && node.attrs.kind === "move" && !range) gone.push({ from: pos, to: pos + 1 });
    const run = runOf(node.marks);
    if (run?.attrs.was) {
      const attrs = accept ? { ...run.attrs, was: null } : doc.file.runBefore(run.attrs.rpr);
      if (attrs.rpr === null && same(attrs, RUN)) tr.removeMark(start, end, runType);
      else tr.addMark(start, end, runType!.create(attrs));
    }
    return true;
  });
  const cuts: { from: number; to: number }[] = gone;
  for (const pos of joins) {
    const node = state.doc.nodeAt(pos)!;
    const end = pos + node.nodeSize;
    const below = state.doc.resolve(end).nodeAfter;
    const empties = node.content.size === 0 || cuts.reduce((sum, cut) => sum + (cut.from > pos && cut.to < end ? cut.to - cut.from : 0), 0) === node.content.size;
    // Nothing of it is left: it goes, and the one below stays as it is.
    if (empties && (below || state.doc.resolve(pos).nodeBefore?.type.name === "paragraph")) {
      for (let i = cuts.length - 1; i >= 0; i -= 1) if (cuts[i]!.from > pos && cuts[i]!.to < end) cuts.splice(i, 1);
      cuts.push({ from: pos, to: end });
    } else if (below?.type.name === "paragraph") cuts.push({ from: end - 1, to: end + 1 });
  }
  for (const cut of cuts.sort((a, b) => b.from - a.from)) tr.delete(cut.from, cut.to);
  go(doc, tr);
}
