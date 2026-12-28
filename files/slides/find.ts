// Find and replace over all slides and their notes.
import type { Deck } from "./deck";
import { notesOf, notesShape } from "./ops";
import { sceneOf } from "./scene";
import { nodesOf, shownOf, walk } from "./shapes";
import { cellsOf, isCovered, rowsOf, tableOf } from "./table";
import { bodyOf, inlinesOf, paragraphsOf, textOfInline } from "./text";
import { at, clean, kids } from "./xml";

/** A text on a slide. */
export interface TextPlace {
  slide: string;
  /** The part it is in: the slide or its notes. */
  part: string;
  /** Of its shape. Null for the notes. */
  key: string | null;
  /** Of a table, such as `1,2`. */
  cell: string | null;
  body: Element;
}
export interface Found extends TextPlace {
  paragraph: number;
  from: number;
  to: number;
}
export function placesWithText(deck: Deck, slide: { id: string; path: string }): TextPlace[] {
  const out: TextPlace[] = [];
  for (const node of walk(nodesOf(sceneOf(deck, slide.path)))) {
    if (node.kind === "locked" || node.parent?.kind === "locked") continue;
    const table = node.kind === "table" ? tableOf(shownOf(node)) : null;
    if (table) rowsOf(table).forEach((row, y) => cellsOf(row).forEach((cell, x) => {
      const body = at(cell, "txBody");
      if (body && !isCovered(cell)) out.push({ slide: slide.id, part: slide.path, key: node.key, cell: `${y},${x}`, body });
    }));
    const body = bodyOf(shownOf(node));
    if (body) out.push({ slide: slide.id, part: slide.path, key: node.key, cell: null, body });
  }
  const notes = notesOf(deck, slide.path);
  const body = notes && bodyOf(notesShape(deck, notes) ?? deck.xml(notes).documentElement);
  if (body) out.push({ slide: slide.id, part: notes, key: null, cell: null, body });
  return out;
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A slide is only read again after it changed. */
export function findAll(deck: Deck, text: string, matchCase: boolean): Found[] {
  if (!text) return [];
  const pattern = new RegExp(escaped(text), matchCase ? "gu" : "giu");
  const out: Found[] = [];
  for (const slide of deck.slides()) {
    const notes = notesOf(deck, slide.path);
    const lines = deck.memo("lines", slide.path, () => ({ of: notes ? deck.revision(notes) : 0, list: read(deck, slide) }));
    if (lines.of !== (notes ? deck.revision(notes) : 0)) Object.assign(lines, { of: deck.revision(notes!), list: read(deck, slide) });
    for (const { place, paragraph, line } of lines.list) for (const match of line.matchAll(pattern)) out.push({ ...place, paragraph, from: match.index, to: match.index + match[0].length });
  }
  return out;
}
const read = (deck: Deck, slide: { id: string; path: string }) => placesWithText(deck, slide).flatMap((place) => paragraphsOf(place.body).map((p, paragraph) => ({ place, paragraph, line: inlinesOf(p).map(textOfInline).join("") })));

/** The new text has the look of the start of the old one. Call it in `deck.edit`, the last match of a text first. */
export function replaceIn(p: Element, from: number, to: number, text: string) {
  let at_ = 0;
  let written = false;
  for (const el of inlinesOf(p)) {
    const own = textOfInline(el);
    const [start, end] = [Math.max(0, from - at_), Math.min(own.length, to - at_)];
    at_ += own.length;
    if (start >= end) continue;
    if (el.localName === "br") {
      el.remove();
      continue;
    }
    const t = at(el, "t")!;
    t.textContent = clean(own.slice(0, start) + (written ? "" : text) + own.slice(end));
    written = true;
    if (!t.textContent && el.localName === "r" && kids(p).filter(({ localName }) => localName === "r").length > 1) el.remove();
  }
}

/** On the screen, in an element that shows the paragraphs of the text. */
export function rangeOf(shown: Element, { paragraph, from, to }: Found): Range | null {
  const p = shown.querySelectorAll(".bbmd-slide-p")[paragraph];
  if (!p) return null;
  const range = document.createRange();
  const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let at_ = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.nodeType === 3 ? node.nodeValue!.length : (node as Element).tagName === "BR" ? 1 : 0;
    if (!length) continue;
    if (node.nodeType === 3) {
      if (!started && from < at_ + length) {
        range.setStart(node, Math.max(0, from - at_));
        started = true;
      }
      if (started && to <= at_ + length) {
        range.setEnd(node, Math.max(0, to - at_));
        return range;
      }
    }
    at_ += length;
  }
  return null;
}
