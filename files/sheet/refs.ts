// Cell names such as B7, ranges, and the references in a formula. Rows and columns count from 0 here.

export interface Range {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}
export const MAX_ROWS = 1_048_576;
export const MAX_COLS = 16_384;

const letters: string[] = [];
export function colName(col: number): string {
  let name = letters[col];
  if (name) return name;
  name = "";
  for (let left = col + 1; left > 0; left = Math.floor((left - 1) / 26)) name = String.fromCharCode(65 + ((left - 1) % 26)) + name;
  return (letters[col] = name);
}
export function colIndex(name: string): number {
  let col = 0;
  for (let i = 0; i < name.length; i += 1) col = col * 26 + (name.charCodeAt(i) & 31);
  return col - 1;
}
export const cellName = (row: number, col: number) => `${colName(col)}${row + 1}`;
export const rangeName = ({ r1, c1, r2, c2 }: Range) => (r1 === r2 && c1 === c2 ? cellName(r1, c1) : `${cellName(r1, c1)}:${cellName(r2, c2)}`);

/** As people see it: whole rows and columns by their names. */
export function selectionName({ r1, c1, r2, c2 }: Range, rows: number, cols: number): string {
  if (r1 === 0 && r2 >= rows - 1 && !(c1 === 0 && c2 >= cols - 1)) return `${colName(c1)}:${colName(c2)}`;
  if (c1 === 0 && c2 >= cols - 1) return `${r1 + 1}:${r2 + 1}`;
  return rangeName({ r1, c1, r2, c2 });
}

const PART = /^\$?([A-Za-z]{1,3})?\$?(\d{1,7})?$/;
/** `B7`, `$A$1:C3`, `A:C` or `2:5`. Null: it is none of them. */
export function parseRange(text: string): Range | null {
  const [from, to = from, more] = text.trim().split(":");
  const [a, b] = [PART.exec(from!), PART.exec(to!)];
  if (more !== undefined || !a || !b || !from || (!a[1] && !a[2]) || (text.indexOf(":") < 0 && (!a[1] || !a[2]))) return null;
  if (!a[1] !== !b[1] || !a[2] !== !b[2]) return null;
  const [c1, c2] = [a[1] ? colIndex(a[1].toUpperCase()) : 0, b[1] ? colIndex(b[1].toUpperCase()) : MAX_COLS - 1];
  const [r1, r2] = [a[2] ? Number(a[2]) - 1 : 0, b[2] ? Number(b[2]) - 1 : MAX_ROWS - 1];
  if (Math.max(c1, c2) >= MAX_COLS || Math.max(r1, r2) >= MAX_ROWS || Math.min(r1, r2) < 0) return null;
  return { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
}
/** A list with spaces between, as in the file. */
export const parseRanges = (text: string): Range[] => text.split(/\s+/).flatMap((part) => (part ? (parseRange(part) ?? []) : []));
export const rangesText = (ranges: readonly Range[]) => ranges.map(rangeName).join(" ");

export const has = ({ r1, c1, r2, c2 }: Range, row: number, col: number) => row >= r1 && row <= r2 && col >= c1 && col <= c2;
export const meets = (a: Range, b: Range) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2;
export const covers = (a: Range, b: Range) => a.r1 <= b.r1 && a.r2 >= b.r2 && a.c1 <= b.c1 && a.c2 >= b.c2;
export const union = (a: Range, b: Range): Range => ({ r1: Math.min(a.r1, b.r1), c1: Math.min(a.c1, b.c1), r2: Math.max(a.r2, b.r2), c2: Math.max(a.c2, b.c2) });
export const isOne = ({ r1, c1, r2, c2 }: Range) => r1 === r2 && c1 === c2;

export const quoteSheet = (name: string) => (/^[A-Za-z_\u0080-\uffff][\w.\u0080-\uffff]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$|^[Rr]\d*[Cc]?\d*$|^(?:TRUE|FALSE)$/i.test(name) ? name : `'${name.replaceAll("'", "''")}'`);

// ---- The pieces of a formula. ----

export type TokenKind = "ref" | "number" | "text" | "name" | "function" | "error" | "op" | "space" | "(" | ")" | "," | ";" | "{" | "}" | "bad";
export interface Token {
  kind: TokenKind;
  text: string;
  at: number;
  /** Of a reference: the sheet before the "!", without quotes. */
  sheet?: string;
}

const SHEET = String.raw`(?:'(?:[^']|'')+'|[A-Za-z_\u0080-\uffff\[][\w.\[\]\u0080-\uffff]*(?::[A-Za-z_\u0080-\uffff][\w.\u0080-\uffff]*)?)!`;
const CELL = String.raw`\$?[A-Za-z]{1,3}\$?\d{1,7}(?![\w(.])`;
const REF = new RegExp(String.raw`(${SHEET})?(?:${CELL}(?::${CELL})?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![\w(.])|\$?\d{1,7}:\$?\d{1,7}(?![\w(.])|#REF!)`, "y");
const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?/y;
const TEXT = /"(?:[^"]|"")*"/y;
const ERROR = /#(?:NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|SPILL!|CALC!|GETTING_DATA)/iy;
const NAME = /[A-Za-z_\\\u0080-\uffff][\w.\\\u0080-\uffff]*(?:\[(?:[^[\]]|\[[^\]]*\])*\])?/y;
const OP = /<=|>=|<>|[-+*/^&=<>%:@#!]/y;

/** Without the "=". What isn't a formula gives a "bad" piece, and nothing is lost: the texts together are the formula. */
export function tokenize(formula: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  const take = (rule: RegExp) => {
    rule.lastIndex = at;
    return rule.exec(formula);
  };
  while (at < formula.length) {
    const char = formula[at]!;
    let token: Token;
    let match: RegExpExecArray | null;
    if (/\s/.test(char)) {
      match = take(/\s+/y);
      token = { kind: "space", text: match![0], at };
    } else if ((match = take(TEXT))) token = { kind: "text", text: match[0], at };
    else if ((match = take(REF))) {
      const sheet = match[1]?.slice(0, -1);
      token = { kind: "ref", text: match[0], at, sheet: sheet?.startsWith("'") ? sheet.slice(1, -1).replaceAll("''", "'") : sheet };
    } else if ((match = take(ERROR))) token = { kind: "error", text: match[0], at };
    else if ((match = take(NUMBER))) token = { kind: "number", text: match[0], at };
    else if ((match = take(NAME))) token = { kind: formula[at + match[0].length] === "(" ? "function" : "name", text: match[0], at };
    else if ("(),;{}".includes(char)) token = { kind: char as TokenKind, text: char, at };
    else if ((match = take(OP))) token = { kind: "op", text: match[0], at };
    else token = { kind: "bad", text: char, at };
    tokens.push(token);
    at += token.text.length;
  }
  return tokens;
}

const REF_PARTS = /^(\$?)([A-Za-z]{1,3})?(\$?)(\d{1,7})?$/;
interface End {
  colFixed: boolean;
  col: number | null;
  rowFixed: boolean;
  row: number | null;
}
function endOf(text: string): End | null {
  const match = REF_PARTS.exec(text);
  if (!match) return null;
  // In "$5" the sign is the row's.
  const [colFixed, rowFixed] = match[2] ? [match[1] === "$", match[3] === "$"] : [false, match[1] === "$"];
  return { colFixed, col: match[2] ? colIndex(match[2].toUpperCase()) : null, rowFixed, row: match[4] ? Number(match[4]) - 1 : null };
}
const endText = ({ colFixed, col, rowFixed, row }: End) => `${col === null ? "" : `${colFixed ? "$" : ""}${colName(col)}`}${row === null ? "" : `${rowFixed ? "$" : ""}${row + 1}`}`;

/** Changes the references of a formula. `change` gives the new text without its sheet, or null to leave it. */
function eachRef(formula: string, change: (token: Token, ends: End[], prefix: string) => string | null): string {
  let out = "";
  let changed = false;
  for (const token of tokenize(formula)) {
    if (token.kind !== "ref") {
      out += token.text;
      continue;
    }
    const cut = token.text.lastIndexOf("!", token.text.length - 2) + 1;
    const prefix = token.text.slice(0, cut);
    const ends = token.text.slice(cut).split(":").map(endOf);
    const now = ends.every((end) => end !== null) ? change(token, ends as End[], prefix) : null;
    if (now !== null && now !== token.text) changed = true;
    out += now ?? token.text;
  }
  return changed ? out : formula;
}

/** The formula as it is after copying it `rows` down and `cols` to the right: what has no "$" moves along. */
export const moveFormula = (formula: string, rows: number, cols: number): string =>
  rows === 0 && cols === 0
    ? formula
    : eachRef(formula, (_, ends, prefix) => {
        for (const end of ends) {
          if (end.row !== null && !end.rowFixed) end.row += rows;
          if (end.col !== null && !end.colFixed) end.col += cols;
          if ((end.row !== null && (end.row < 0 || end.row >= MAX_ROWS)) || (end.col !== null && (end.col < 0 || end.col >= MAX_COLS))) return `${prefix}#REF!`;
        }
        return prefix + ends.map(endText).join(":");
      });

/** Rows or columns that came into a sheet at `at`, or went out from there. */
export interface Shift {
  sheet: string;
  axis: "row" | "col";
  at: number;
  /** Below 0: so many are deleted. */
  by: number;
}

/** Where rows or columns `from` to `to` are now. Null: all of them are gone. */
export function shiftSpan(from: number, to: number, { at, by }: Shift, most = Infinity): [number, number] | null {
  if (by > 0) return from >= at ? [Math.min(from + by, most), Math.min(to + by, most)] : to >= at ? [from, Math.min(to + by, most)] : [from, to];
  const end = at - by; // the first one after the deleted ones
  if (from >= at && to < end) return null;
  return [from >= end ? from + by : Math.min(from, at), to >= end ? to + by : Math.min(to, at - 1)];
}
export function shiftRange(range: Range, shift: Shift): Range | null {
  const row = shift.axis === "row";
  const span = shiftSpan(row ? range.r1 : range.c1, row ? range.r2 : range.c2, shift, (row ? MAX_ROWS : MAX_COLS) - 1);
  return span && (row ? { ...range, r1: span[0], r2: span[1] } : { ...range, c1: span[0], c2: span[1] });
}

/** The formula of a cell on `own` after rows or columns came or went. */
export function shiftFormula(formula: string, own: string, shift: Shift): string {
  const target = shift.sheet.toLowerCase();
  return eachRef(formula, (token, ends, prefix) => {
    if ((token.sheet ?? own).toLowerCase() !== target) return null;
    const side = shift.axis;
    const [first, last] = [ends[0]!, ends[ends.length - 1]!];
    if (first[side] === null) return null;
    const [low, high] = first[side]! <= last[side]! ? [first, last] : [last, first];
    const span = shiftSpan(low[side]!, high[side]!, shift, (side === "row" ? MAX_ROWS : MAX_COLS) - 1);
    if (!span) return `${prefix}#REF!`;
    [low[side], high[side]] = ends.length === 1 ? [span[0], span[0]] : span;
    return prefix + ends.map(endText).join(":");
  });
}

/** The formula after a sheet got another name. `to` null: it was deleted. */
export const renameSheet = (formula: string, from: string, to: string | null): string => {
  let changed = false;
  const now = tokenize(formula).map((token) => {
    if (token.kind !== "ref" || token.sheet?.toLowerCase() !== from.toLowerCase()) return token.text;
    changed = true;
    return to === null ? "#REF!" : `${quoteSheet(to)}!${token.text.slice(token.text.lastIndexOf("!", token.text.length - 2) + 1)}`;
  });
  return changed ? now.join("") : formula;
};

/** The formula of a cell on `own` after the cells of `from` were moved: what pointed at them still does. */
export function followMove(formula: string, own: string, sheet: string, from: Range, rows: number, cols: number, toSheet = sheet): string {
  return eachRef(formula, (token, ends) => {
    const on = token.sheet ?? own;
    const [first, last] = [ends[0]!, ends[ends.length - 1]!];
    if (on.toLowerCase() !== sheet.toLowerCase() || first.row === null || first.col === null) return null;
    const range = { r1: Math.min(first.row, last.row!), r2: Math.max(first.row, last.row!), c1: Math.min(first.col, last.col!), c2: Math.max(first.col, last.col!) };
    if (!covers(from, range)) return null;
    for (const end of new Set(ends)) [end.row, end.col] = [end.row! + rows, end.col! + cols];
    return `${toSheet.toLowerCase() === own.toLowerCase() && token.sheet === undefined ? "" : `${quoteSheet(toSheet)}!`}${ends.map(endText).join(":")}`;
  });
}
