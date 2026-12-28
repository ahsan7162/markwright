// Changes to a JSON text that leave all else in it as it is: each is a few pieces cut out of the text and put in.
// Comments, commas at the end, key order, repeated keys, long numbers and escapes stay, as nothing is written anew.
import { createScanner, SyntaxKind, type Node } from "jsonc-parser";
import type { Doc } from "./doc";

/** A part of the old text that is in the new piece, too. So what was open or selected in it still is. */
interface Copy {
  from: number;
  length: number;
  /** In the new piece. */
  at: number;
}
export interface Splice {
  at: number;
  remove: number;
  insert: string;
  copies?: Copy[];
}
export interface Edit {
  /** From the start of the text to its end, none over another. */
  splices: Splice[];
  /** The offset of the value to select, in the new text. */
  select?: number;
}

export function applyEdit(text: string, { splices }: Edit): string {
  let out = "";
  let at = 0;
  for (const { at: from, remove, insert } of splices) {
    out += text.slice(at, from) + insert;
    at = from + remove;
  }
  return out + text.slice(at);
}

/** Without a link to the text it was cut out of, which would stay in memory for as long as this. */
const cutOut = (text: string, from: number, length: number) => ` ${text.slice(from, from + length)}`.slice(1);

/** What takes `edit` back in the text it made. */
export function inverse(text: string, { splices }: Edit): Edit {
  let shift = 0;
  const back: Splice[] = splices.map(({ at, remove, insert }) => {
    const splice = { at: at + shift, remove: insert.length, insert: cutOut(text, at, remove), copies: [] as Copy[] };
    shift += insert.length - remove;
    return splice;
  });
  splices.forEach(({ copies }, i) => {
    for (const { from, length, at } of copies ?? []) {
      const home = splices.findIndex((other) => from >= other.at && from + length <= other.at + other.remove);
      if (home >= 0) back[home]!.copies!.push({ from: back[i]!.at + at, length, at: from - splices[home]!.at });
    }
  });
  return { splices: back };
}

/** The one piece that differs. */
export function between(old: string, now: string): Edit {
  if (old === now) return { splices: [] };
  const most = Math.min(old.length, now.length);
  let start = 0;
  while (start < most && old.charCodeAt(start) === now.charCodeAt(start)) start += 1;
  let end = 0;
  while (end < most - start && old.charCodeAt(old.length - 1 - end) === now.charCodeAt(now.length - 1 - end)) end += 1;
  return { splices: [{ at: start, remove: old.length - start - end, insert: cutOut(now, start, now.length - start - end) }] };
}

/** Where a place in the old text is in the new one. Null: it is gone. */
export function movedBy({ splices }: Edit): (offset: number) => number | null {
  const starts: number[] = [];
  let shift = 0;
  const copies: { from: number; end: number; to: number }[] = [];
  for (const { at, remove, insert, copies: own } of splices) {
    starts.push(at + shift);
    for (const copy of own ?? []) copies.push({ from: copy.from, end: copy.from + copy.length, to: at + shift + copy.at });
    shift += insert.length - remove;
  }
  copies.sort((a, b) => a.from - b.from);
  return (offset) => {
    let [low, high] = [0, splices.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (splices[middle]!.at <= offset) low = middle + 1;
      else high = middle;
    }
    const before = splices[low - 1];
    if (!before) return offset;
    if (offset >= before.at + before.remove) return offset - before.at - before.remove + starts[low - 1]! + before.insert.length;
    [low, high] = [0, copies.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (copies[middle]!.from <= offset) low = middle + 1;
      else high = middle;
    }
    const copy = copies[low - 1];
    return copy && offset < copy.end ? copy.to + offset - copy.from : null;
  };
}

// How the file is written

export interface Style {
  /** One step to the right. */
  unit: string;
  eol: string;
  /** Between a key and its value. */
  colon: string;
  /** All in one line. */
  minified: boolean;
}

const styles = new WeakMap<Doc, Style>();
export function styleOf(doc: Doc): Style {
  const known = styles.get(doc);
  if (known) return known;
  const { text, root } = doc;
  const minified = !!doc.lines || !!root?.children?.length && !/[\r\n]/.test(text.trim());
  const style: Style = { unit: "  ", eol: /\r\n|\n/.exec(text)?.[0] ?? "\n", colon: minified ? ":" : ": ", minified };
  let [unit, colon] = [false, false];
  const queue = root ? [root] : [];
  for (let i = 0; i < queue.length && i < 500 && !(unit && colon); i += 1) {
    const node = queue[i]!;
    const first = node.children?.[0];
    if (!first) continue;
    if (node.type !== "property") {
      const [own, outer] = [ownIndent(text, first), indentAt(text, node.offset)];
      if (!unit && own !== null && own.length > outer.length && own.startsWith(outer)) {
        style.unit = own.slice(outer.length);
        unit = true;
      }
    } else if (!colon && node.children![1]) {
      const gap = text.slice(first.offset + first.length, node.children![1]!.offset);
      if (/^[ \t]*:[ \t]*$/.test(gap)) {
        style.colon = gap;
        colon = true;
      }
    }
    queue.push(...node.children!.slice(0, 50));
  }
  styles.set(doc, style);
  return style;
}

/** The spaces at the start of the line `at` is in. */
function indentAt(text: string, at: number): string {
  let start = at;
  while (start > 0 && text[start - 1] !== "\n" && text[start - 1] !== "\r") start -= 1;
  let end = start;
  while (text[end] === " " || text[end] === "\t") end += 1;
  return text.slice(start, end);
}

/** The spaces before a value that is the first on its line. Null: it isn't. */
function ownIndent(text: string, { offset }: Node): string | null {
  let start = offset;
  while (text[start - 1] === " " || text[start - 1] === "\t") start -= 1;
  return start > 0 && (text[start - 1] === "\n" || text[start - 1] === "\r") ? text.slice(start, offset) : null;
}

/**
 * Writes JSON anew: each value on a line of its own, or all in one line. Numbers, strings and comments stay as they are
 * written. `base`: the spaces before the line it goes on.
 */
export function layout(source: string, { unit, eol, colon, minified }: Style, base = ""): string {
  const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = source.slice(bom.length);
  const scanner = createScanner(text, false);
  const out: string[] = [];
  let depth = 0;
  /** A new line comes before what is next. */
  let line = false;
  let broken = false;
  let [opened, comment] = [false, false];
  const newLine = () => out.push(eol, base, unit.repeat(depth));
  for (let token = scanner.scan(); token !== SyntaxKind.EOF; token = scanner.scan()) {
    if (token === SyntaxKind.Trivia) continue;
    if (token === SyntaxKind.LineBreakTrivia) {
      broken = true;
      continue;
    }
    const at = scanner.getTokenOffset();
    const word = text.slice(at, at + scanner.getTokenLength());
    if (token === SyntaxKind.LineCommentTrivia || token === SyntaxKind.BlockCommentTrivia) {
      if (minified) {
        out.push(word);
        if (token === SyntaxKind.LineCommentTrivia) out.push(eol);
        continue;
      }
      if (!out.length) out.push(word);
      else if (broken || (comment && line)) {
        newLine();
        out.push(word);
        line = true;
      } else out.push(" ", word);
      line ||= token === SyntaxKind.LineCommentTrivia;
      [comment, broken, opened] = [true, false, false];
      continue;
    }
    if (comment && broken) line = true;
    const closes = token === SyntaxKind.CloseBraceToken || token === SyntaxKind.CloseBracketToken;
    if (closes) depth -= 1;
    if (!minified && (closes ? !opened : line)) newLine();
    [line, comment, broken, opened] = [false, false, false, false];
    out.push(token === SyntaxKind.ColonToken ? colon : word);
    if (token === SyntaxKind.OpenBraceToken || token === SyntaxKind.OpenBracketToken) {
      depth += 1;
      [line, opened] = [true, true];
    } else if (token === SyntaxKind.CommaToken) line = true;
  }
  return bom + out.join("") + (broken && !minified ? eol : "");
}

// The pieces of a list or an object

class Out {
  private readonly parts: string[] = [];
  readonly copies: Copy[] = [];
  length = 0;
  add(text: string) {
    this.parts.push(text);
    this.length += text.length;
  }
  copy(text: string, from: number, to: number) {
    if (to <= from) return;
    this.copies.push({ from, length: to - from, at: this.length });
    this.add(text.slice(from, to));
  }
  get text() {
    return this.parts.join("");
  }
}

/** What belongs to one value of a list, or one key of an object: comments above it, its comma, and a comment after it. */
interface Slot {
  start: number;
  item: Node;
  /** -1: it has none. */
  comma: number;
  end: number;
}

const endOf = (node: Node) => node.offset + node.length;

/** After spaces, line ends and comments. */
function afterTrivia(text: string, at: number): number {
  for (;;) {
    const letter = text[at];
    if (letter === " " || letter === "\t" || letter === "\n" || letter === "\r") at += 1;
    else if (letter === "/" && text[at + 1] === "/") while (at < text.length && text[at] !== "\n" && text[at] !== "\r") at += 1;
    else if (letter === "/" && text[at + 1] === "*") {
      const end = text.indexOf("*/", at + 2);
      at = end < 0 ? text.length : end + 2;
    } else return at;
  }
}

/** The end of the comments after `at`, when nothing but them is left on the line. Else `at`. */
function restOfLine(text: string, at: number): number {
  let end = at;
  for (let i = at; ; ) {
    const letter = text[i];
    if (letter === " " || letter === "\t") i += 1;
    else if (letter === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i += 1;
      return i;
    } else if (letter === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2) + 2;
      end = i;
    } else return letter === undefined || "\n\r]}".includes(letter) ? end : at;
  }
}

function slotsOf(text: string, parent: Node): Slot[] {
  let start = restOfLine(text, parent.offset + 1);
  return (parent.children ?? []).map((item) => {
    const next = afterTrivia(text, endOf(item));
    const comma = text[next] === "," ? next : -1;
    const slot = { start, item, comma, end: restOfLine(text, comma < 0 ? endOf(item) : comma + 1) };
    start = slot.end;
    return slot;
  });
}

/** Whether a comment that goes on to the end of its line is right before `at`, which is where a slot starts. */
const isAfterComment = (text: string, at: number) => /\/\/[^\r\n]*$/.test(text.slice(Math.max(text.lastIndexOf("\n", at - 1) + 1, 0), at)) && restOfLine(text, at) === at && /^(?:[\r\n]|$)/.test(text.slice(at, at + 1));
const isBlank = (text: string, from: number, to: number) => !text.slice(from, to).trim();
type Write = (out: Out, item: Node) => void;

/** Writes the slots `order[from]` to `order[to]`, each where the slot of that place was. */
function writeSlots(doc: Doc, out: Out, slots: Slot[], order: readonly number[], from: number, to: number, write: Write) {
  const { text } = doc;
  const { eol } = styleOf(doc);
  const comma = slots[slots.length - 1]!.comma >= 0;
  /** A comment that goes on to the end of its line is before this. */
  let open = isAfterComment(text, slots[from]!.start);
  for (let k = from; k < to; k += 1) {
    const own = slots[order[k]!]!;
    const place = slots[Math.min(k, slots.length - 1)]!;
    const above = isBlank(text, own.start, own.item.offset) && isBlank(text, place.start, place.item.offset) ? place : own;
    if (open && !/^[ \t]*[\r\n]/.test(text.slice(above.start, above.item.offset))) out.add(eol + indentAt(text, own.item.offset));
    if (above === own) out.copy(text, own.start, own.item.offset);
    else out.add(text.slice(place.start, place.item.offset));
    write(out, own.item);
    if (own.comma >= 0) out.copy(text, endOf(own.item), own.comma);
    if (comma || k < order.length - 1) out.add(",");
    const after = own.comma < 0 ? endOf(own.item) : own.comma + 1;
    out.copy(text, after, own.end);
    open = /\/\/[^\r\n]*$/.test(text.slice(after, own.end));
  }
  const last = slots[to - 1 + slots.length - order.length]!;
  if (open && !/^[ \t]*[\r\n]/.test(text.slice(last.end, last.end + 200))) out.add(eol);
}

/** Puts what is in `parent` in another order: `order` has the old places. What isn't in it is deleted. */
export function rearrange(doc: Doc, parent: Node, order: readonly number[]): Edit {
  const { text } = doc;
  const slots = slotsOf(text, parent);
  const [old, now] = [slots.length, order.length];
  /** What is needed when `end` comes to follow `at`: nothing may end up in a comment. */
  const lineAt = (at: number, end: number) => (isAfterComment(text, at) && !/^[ \t]*[\r\n]/.test(text.slice(end, end + 200)) ? styleOf(doc).eol + indentAt(text, parent.offset) : "");
  if (!now) {
    if (!old) return { splices: [] };
    const [from, to] = [slots[0]!.start, slots[old - 1]!.end];
    const all = from === parent.offset + 1 && isBlank(text, to, endOf(parent) - 1);
    return { splices: [{ at: from, remove: (all ? endOf(parent) - 1 : to) - from, insert: lineAt(from, to) }] };
  }
  let from = 0;
  while (from < now && order[from] === from) from += 1;
  let same = 0;
  while (same < now - from && order[now - 1 - same] === old - 1 - same) same += 1;
  const [to, oldTo] = [now - same, old - same];
  if (from === to && from === oldTo) return { splices: [] };
  if (from === to) {
    // Only deleted.
    const [first, next] = [slots[from]!, slots[oldTo]];
    if (next && isBlank(text, first.start, first.item.offset) && isBlank(text, next.start, next.item.offset)) {
      return { splices: [{ at: first.item.offset, remove: next.item.offset - first.item.offset, insert: "" }] };
    }
    const cut = { at: first.start, remove: slots[oldTo - 1]!.end - first.start, insert: lineAt(first.start, slots[oldTo - 1]!.end) };
    const comma = slots[from - 1]?.comma ?? -1;
    return { splices: next || slots[old - 1]!.comma >= 0 ? [cut] : [{ at: comma, remove: 1, insert: "" }, cut] };
  }
  const out = new Out();
  writeSlots(doc, out, slots, order, from, to, (into, item) => into.copy(text, item.offset, endOf(item)));
  const at = slots[from]!.start;
  return { splices: [{ at, remove: slots[oldTo - 1]!.end - at, insert: out.text, copies: out.copies }] };
}

/** Sorts the keys of an object, and of all in it when `deep`. */
export function sortKeys(doc: Doc, node: Node, deep: boolean): Edit {
  const { text } = doc;
  const byKey = new Intl.Collator("en", { numeric: true });
  const write = (out: Out, item: Node) => {
    const value = valueOf(item);
    if (!deep && item !== node) return out.copy(text, item.offset, endOf(item));
    out.copy(text, item.offset, value.offset);
    const slots = value.children?.length ? slotsOf(text, value) : [];
    if (!slots.length) return out.copy(text, value.offset, endOf(value));
    const order = slots.map((_, i) => i);
    if (value.type === "object") order.sort((a, b) => byKey.compare(keyOf(slots[a]!.item)!, keyOf(slots[b]!.item)!));
    out.copy(text, value.offset, slots[0]!.start);
    writeSlots(doc, out, slots, order, 0, order.length, write);
    out.copy(text, slots[slots.length - 1]!.end, endOf(value));
  };
  const out = new Out();
  write(out, node);
  const insert = out.text;
  return { splices: insert === text.slice(node.offset, endOf(node)) ? [] : [{ at: node.offset, remove: node.length, insert, copies: out.copies }] };
}

// What goes in

/** Writes a value with its key, and says where in `out` the value starts. */
type Item = (out: Out, indent: string, inObject: boolean) => number;

/** New JSON, in the style of the file. */
export const fresh = (doc: Doc, source: string, key: string): Item => (out, indent, inObject) => {
  const style = styleOf(doc);
  if (inObject) out.add(JSON.stringify(key) + style.colon);
  const at = out.length;
  out.add(/^\s*[[{]/.test(source) ? layout(source.trim(), style, indent) : source.trim());
  return at;
};

/** A value of the file, for another place in it. `copied`: it stays where it was, too. */
export const existing = (doc: Doc, value: Node, key: string, copied = false): Item => (out, indent, inObject) => {
  const { text } = doc;
  const own = value.parent?.type === "property" ? value.parent : null;
  const from = inObject && own && keyOf(own) === key ? own.offset : value.offset;
  if (inObject && from === value.offset) out.add(JSON.stringify(key) + styleOf(doc).colon);
  const at = out.length + value.offset - from;
  const old = indentAt(text, value.offset);
  const put = copied ? (a: number, b: number) => out.add(text.slice(a, b)) : (a: number, b: number) => out.copy(text, a, b);
  if (old === indent) put(from, endOf(value));
  else {
    // The lines after the first one move to the left or the right.
    let line = from;
    for (let end = text.indexOf("\n", line); end >= 0 && end < endOf(value); end = text.indexOf("\n", line)) {
      put(line, end + 1);
      line = end + 1;
      if (text.startsWith(old, line)) line += old.length;
      out.add(indent);
    }
    put(line, endOf(value));
  }
  return at;
};

/** Puts items into a list or an object, before what is at `index` now. */
export function insertAt(doc: Doc, parent: Node, index: number, items: readonly Item[]): Edit {
  const { text } = doc;
  const { unit, eol, colon, minified } = styleOf(doc);
  const slots = slotsOf(text, parent);
  const inObject = parent.type === "object";
  const beside = slots[index - 1] ?? slots[0];
  const base = indentAt(text, parent.offset);
  /** Null: beside the others, in the same line. */
  const own = beside ? ownIndent(text, beside.item) : minified ? null : base + unit;
  const gap = own === null ? (/\s$/.test(colon) ? " " : "") : eol + own;
  const out = new Out();
  const starts: number[] = [];
  const write = (before: string, after: string) => {
    out.add(before);
    items.forEach((item, i) => {
      if (i) out.add(`,${gap}`);
      starts.push(item(out, own ?? base, inObject));
    });
    out.add(after);
  };
  const splices: Splice[] = [];
  let at: number;
  let remove = 0;
  const before = slots[index - 1];
  if (before) {
    write(before.comma < 0 && (own === null || before.end === endOf(before.item)) ? `,${gap}` : gap, before.comma < 0 ? "" : ",");
    at = own !== null ? before.end : before.comma < 0 ? endOf(before.item) : before.comma + 1;
    if (before.comma < 0 && at > endOf(before.item)) splices.push({ at: endOf(before.item), remove: 0, insert: "," });
  } else if (beside) {
    write(own === null ? "" : gap, own === null ? `,${gap}` : ",");
    at = own === null ? beside.item.offset : beside.start;
  } else {
    const end = endOf(parent) - 1;
    at = parent.offset + 1 + text.slice(parent.offset + 1, end).trimEnd().length;
    if (own === null && at > parent.offset + 1) at = end; // after a comment
    remove = end - at;
    write(own === null ? "" : gap, own === null ? "" : eol + base);
  }
  const shift = splices.length;
  splices.push({ at, remove, insert: out.text, copies: out.copies });
  return { splices, select: at + shift + starts[starts.length - 1]! };
}

/** Moves a value to another list or object. */
export function moveTo(doc: Doc, value: Node, parent: Node, index: number): Edit {
  const item = itemOf(value);
  const from = item.parent!;
  const place = from.children!.indexOf(item);
  const others = from.children!.map((_, i) => i).filter((i) => i !== place);
  if (from === parent) {
    others.splice(index > place ? index - 1 : index, 0, place);
    const edit = rearrange(doc, parent, others);
    return { ...edit, select: movedBy(edit)(value.offset) ?? undefined };
  }
  const own = slotsOf(doc.text, from)[place]!;
  const move = existing(doc, value, freeKey(parent, keyOf(item) ?? "item"));
  const put = insertAt(doc, parent, index, [
    (out, indent, inObject) => {
      // Its comments go with it, all above it.
      for (const [start, end] of [[own.start, item.offset], [endOf(item), own.end]] as const) {
        for (const { 0: comment, index: at } of doc.text.slice(start, end).matchAll(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g)) {
          out.copy(doc.text, start + at, start + at + comment.length);
          out.add(comment.startsWith("//") || ownIndent(doc.text, item) !== null ? styleOf(doc).eol + indent : " ");
        }
      }
      return move(out, indent, inObject);
    },
  ]);
  const splices = [...rearrange(doc, from, others).splices, ...put.splices].sort((a, b) => a.at - b.at || a.remove - b.remove);
  const edit = { splices };
  return { splices, select: movedBy(edit)(value.offset) ?? undefined };
}

/** Several edits of different places as one. */
export const together = (edits: readonly Edit[]): Edit => ({ splices: edits.flatMap(({ splices }) => splices).sort((a, b) => a.at - b.at) });

/** Puts other JSON in place of a value. */
export function setValue(doc: Doc, value: Node, source: string): Edit {
  const { text } = doc;
  const insert = /^\s*[[{]/.test(source) ? layout(source.trim(), styleOf(doc), indentAt(text, value.offset)) : source.trim();
  return { splices: insert === text.slice(value.offset, endOf(value)) ? [] : [{ at: value.offset, remove: value.length, insert }], select: value.offset };
}

export function setKey(doc: Doc, item: Node, key: string): Edit {
  const old = item.children![0]!;
  return { splices: key === old.value ? [] : [{ at: old.offset, remove: old.length, insert: sourceOfString(key, doc.text.slice(old.offset, endOf(old))) }] };
}

// Values and their text

/** A property's value, or the value itself. */
export const valueOf = (item: Node): Node => (item.type === "property" ? item.children![1]! : item);
/** What the list or object around it has: the property, or the value itself. */
export const itemOf = (value: Node): Node => (value.parent?.type === "property" ? value.parent : value);
export const keyOf = (item: Node): string | null => (item.type === "property" ? (item.children![0]!.value as string) : null);
export const isBranch = ({ type }: Node) => type === "object" || type === "array";
export const sourceOf = ({ text }: Doc, node: Node) => text.slice(Math.max(0, node.offset), endOf(node));

/** `base` when no key has this name, else with a number. */
export function freeKey(parent: Node, base: string): string {
  const used = new Set((parent.children ?? []).map(keyOf));
  let key = base;
  for (let i = 2; used.has(key); i += 1) key = `${base} ${i}`;
  return key;
}

/** The value in lines that start at the left, to copy it or to put it in the chat. */
export function copyOf(doc: Doc, value: Node): string {
  if (doc.lines && value === doc.root) return doc.text;
  const out = new Out();
  existing(doc, value, "", true)(out, "", false);
  return out.text;
}

/** JSON for `text`. What it has in common with the string `old` stays as it was written there. */
export function sourceOfString(text: string, old?: string): string {
  if (!old || !old.includes("\\")) return JSON.stringify(text);
  const letters = old.slice(1, -1).match(/\\u[0-9a-fA-F]{4}|\\.|[^\\]/gs) ?? [];
  const plain = letters.map((letter) => (letter[0] === "\\" ? (JSON.parse(`"${letter}"`) as string) : letter));
  let start = 0;
  while (start < plain.length && start < text.length && plain[start] === text[start]) start += 1;
  let end = 0;
  while (end < plain.length - start && end < text.length - start && plain[plain.length - 1 - end] === text[text.length - 1 - end]) end += 1;
  return `"${letters.slice(0, start).join("")}${JSON.stringify(text.slice(start, text.length - end)).slice(1, -1)}${letters.slice(letters.length - end).join("")}"`;
}

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
/** JSON for what was typed over a value: a string stays one, and else it is what it looks like. */
export function sourceOfTyped(doc: Doc, typed: string, value: Node | null): string {
  if (value?.type === "string") return sourceOfString(typed, sourceOf(doc, value));
  const word = typed.trim();
  if (NUMBER.test(word) || /^(?:true|false|null)$/.test(word)) return word;
  if (/^["[{]/.test(word)) {
    try {
      JSON.parse(word);
      return word;
    } catch {
      // text that begins like it
    }
  }
  return JSON.stringify(typed);
}

export type Type = "string" | "number" | "boolean" | "null" | "object" | "array";
/** The same value as another type, as far as that goes. */
export function sourceAs(doc: Doc, value: Node, type: Type): string {
  const source = sourceOf(doc, value);
  if (type === value.type) return source;
  const text = value.type === "string" ? (value.value as string) : source;
  const inner = value.children?.map((item) => sourceOf(doc, valueOf(item))) ?? [];
  switch (type) {
    case "string":
      return JSON.stringify(value.type === "null" ? "" : text);
    case "number":
      return NUMBER.test(text.trim()) ? text.trim() : value.type === "boolean" ? String(Number(value.value)) : "0";
    case "boolean":
      return String(value.type === "string" ? /^(?:true|yes|1)$/i.test(text.trim()) : value.type === "number" ? value.value !== 0 : false);
    case "null":
      return "null";
    case "array":
      return value.type === "object" ? `[${inner.join(",\n")}]` : value.type === "null" ? "[]" : `[${source}]`;
    case "object":
      return value.type === "array" ? `{${inner.map((one, i) => `"${i}": ${one}`).join(",\n")}}` : value.type === "null" ? "{}" : `{"value": ${source}}`;
  }
}
