// What stands out in a log: levels, times, addresses and what is in quotes. And where its errors are.
import type { Part, Syntax } from "../../opener/source-lines";

/** In small letters a level is only one where it is written as one: `level=error`, `[error]`, or first in the line. */
const level = (large: string, small: string) => String.raw`\b(?:${large})\b|\blevel"?\s?[=:]\s?"?(?:${small})\b|(?<=[\[<(])(?:${small})(?=[\]>)])|^(?:${small})(?=[:\s\[])`;
const ERROR = level("ERROR|FATAL|CRITICAL|SEVERE|PANIC|Exception|Traceback", "error|fatal|critical|panic");
const WARNING = level("WARN|WARNING", "warn|warning");
const PARTS = new RegExp(String.raw`(?<error>${ERROR})|(?<code>${WARNING})|(?<link>\b(?:INFO|NOTICE)\b|https?:\/\/[^\s"'<>)]+)|(?<meta>\b(?:DEBUG|TRACE|VERBOSE)\b)|(?<sign>^\s*\[?\d{4}-\d\d-\d\d[T ][\d:.,]+(?:Z|[+-]\d\d:?\d\d)?\]?|\b\d\d:\d\d:\d\d(?:[.,]\d+)?\b)|(?<tag>"(?:[^"\\]|\\.)*")`, "g");

export const log: Syntax = {
  stateAfter: () => "",
  partsOf(line) {
    const parts: Part[] = [];
    let at = 0;
    for (const match of line.matchAll(PARTS)) {
      if (match.index > at) parts.push([line.slice(at, match.index), ""]);
      parts.push([match[0], Object.entries(match.groups!).find(([, part]) => part !== undefined)![0] as Part[1]]);
      at = match.index + match[0].length;
    }
    if (at < line.length) parts.push([line.slice(at), ""]);
    return parts;
  },
};

/** Where they are, one for each line. */
export function levelsIn(text: string): { errors: number[]; warnings: number[] } {
  const places = (source: string) => {
    const rule = new RegExp(source, "gm");
    const found: number[] = [];
    for (let match = rule.exec(text); match; match = rule.exec(text)) {
      found.push(match.index);
      const end = text.indexOf("\n", match.index);
      if (end < 0) break;
      rule.lastIndex = end;
    }
    return found;
  };
  return { errors: places(ERROR), warnings: places(WARNING) };
}

export interface Tick {
  /** How far down it is, from 0 to 1. */
  top: number;
  error: boolean;
}
/** Errors and warnings on a line as long as the whole text. Where many are close together one stands for them, an error first. */
export function ticksOf(text: string, { errors, warnings }: { errors: readonly number[]; warnings: readonly number[] }, most = 220): Tick[] {
  if (!errors.length && !warnings.length) return [];
  const all = [...warnings.map((at) => ({ at, error: false })), ...errors.map((at) => ({ at, error: true }))].sort((a, b) => a.at - b.at);
  const lines: number[] = [];
  let line = 0;
  let next = 0;
  for (let end = text.indexOf("\n"); ; end = text.indexOf("\n", end + 1)) {
    while (next < all.length && (end < 0 || all[next]!.at <= end)) lines[next++] = line;
    if (end < 0) break;
    line += 1;
  }
  const slots = new Map<number, boolean>();
  for (const [i, { error }] of all.entries()) {
    const slot = Math.floor((lines[i]! / (line + 1)) * most);
    slots.set(slot, error || slots.get(slot) === true);
  }
  return [...slots].map(([slot, error]) => ({ top: slot / most, error }));
}
