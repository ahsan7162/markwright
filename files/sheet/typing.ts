// What a formula has at the caret, while it is typed. Positions count from the "=".
import { hintOf, type Hint } from "./hints";
import { FUNCTIONS } from "./formula";
import { parseRange, tokenize, type Range, type Token } from "./refs";

export const isFormula = (text: string) => text.startsWith("=") && text.length > 0;
const piecesOf = (text: string): Token[] => (isFormula(text) ? tokenize(text.slice(1)).map((token) => ({ ...token, at: token.at + 1 })) : []);

export interface Part {
  range: Range;
  sheet: string | null;
  from: number;
  to: number;
}
/** The cells a formula names, in order. */
export const partsOf = (text: string): Part[] =>
  piecesOf(text).flatMap((token) => {
    if (token.kind !== "ref") return [];
    const range = parseRange(token.text.slice(token.text.lastIndexOf("!") + 1));
    return range ? [{ range, sheet: token.sheet ?? null, from: token.at, to: token.at + token.text.length }] : [];
  });

/** Where a cell that is clicked goes: a reference at the caret is replaced. Null: a click ends the typing. */
export function placeFor(text: string, caret: number): { from: number; to: number } | null {
  if (!isFormula(text) || caret < 1) return null;
  const before = piecesOf(text).filter(({ at, kind }) => at < caret && kind !== "space");
  const last = before[before.length - 1];
  if (!last) return { from: caret, to: caret };
  if (last.at + last.text.length > caret) return null;
  return ["op", "(", ",", ";", "{"].includes(last.kind) && last.text !== "%" ? { from: caret, to: caret } : null;
}

/** ⌘T or F4: A1, $A$1, A$1, $A1. */
export function turnFixed(text: string, caret: number): { text: string; caret: number } | null {
  const part = partsOf(text).find(({ from, to }) => caret >= from && caret <= to);
  if (!part) return null;
  const own = text.slice(part.from, part.to);
  const cut = own.lastIndexOf("!") + 1;
  const cells = own.slice(cut);
  const first = /^(\$?)[A-Za-z]+(\$?)\d+/.exec(cells);
  if (!first) return null;
  const [col, row] = first[1] ? (first[2] ? ["", "$"] : ["", ""]) : first[2] ? ["$", ""] : ["$", "$"];
  const now = own.slice(0, cut) + cells.replace(/\$?([A-Za-z]+)\$?(\d+)/g, (_, letters: string, digits: string) => `${col}${letters}${row}${digits}`);
  return { text: text.slice(0, part.from) + now + text.slice(part.to), caret: part.from + now.length };
}

export interface Offer {
  /** What is there of the name. */
  from: number;
  names: { name: string; does: string; isFunction: boolean }[];
}
export function offersAt(text: string, caret: number, others: readonly string[]): Offer | null {
  if (!isFormula(text)) return null;
  const word = /(?:^|[^\w.$'!\]"])([A-Za-z_][\w.]*)$/.exec(text.slice(0, caret))?.[1];
  if (!word || /[\w.(]/.test(text[caret] ?? "") || (text.slice(0, caret).match(/"/g)?.length ?? 0) % 2) return null;
  const upper = word.toUpperCase();
  const names = [
    ...others.filter((name) => name.toUpperCase().startsWith(upper)).map((name) => ({ name, does: "A name in this file", isFunction: false })),
    ...Object.keys(FUNCTIONS).filter((name) => name.startsWith(upper)).sort((a, b) => Number(hintOf(b) !== undefined) - Number(hintOf(a) !== undefined) || a.length - b.length || (a < b ? -1 : 1)).map((name) => ({ name, does: hintOf(name)?.does ?? "", isFunction: true })),
  ].slice(0, 8);
  return names.length && !(names.length === 1 && names[0]!.name.toUpperCase() === upper && !names[0]!.isFunction) ? { from: caret - word.length, names } : null;
}
/** The function the caret is in, and which of its values. */
export function callAt(text: string, caret: number): { hint: Hint; at: number } | null {
  const open: { name: string; at: number }[] = [];
  let before = "";
  for (const token of piecesOf(text)) {
    if (token.at >= caret) break;
    if (token.kind === "(") open.push({ name: before, at: 0 });
    else if (token.kind === ")") open.pop();
    else if (token.kind === "," && open.length) open[open.length - 1]!.at += 1;
    before = token.kind === "function" || token.kind === "name" ? token.text.replace(/\($/, "") : "";
  }
  const call = open[open.length - 1];
  const hint = call && hintOf(call.name.toUpperCase());
  return hint && hint.takes ? { hint, at: call.at } : null;
}
