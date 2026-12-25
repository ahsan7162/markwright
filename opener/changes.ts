// What changed between two versions of a file, line by line: for the note after a save, and
// as a patch for bb's diff viewer.
import { matchNodes } from "../fidelity/document";

const CONTEXT = 3;

/** Lines [a, aEnd) of the old text became lines [b, bEnd) of the new one. */
interface Change {
  a: number;
  aEnd: number;
  b: number;
  bEnd: number;
}

/** Equal lines are the same object, which is what matchNodes looks for first. */
function toLines(texts: readonly string[], known: Map<string, Parameters<typeof matchNodes>[0][number]>) {
  return texts.map((text) => {
    let line = known.get(text);
    if (!line) known.set(text, (line = { eq: (other) => other === line, toJSON: () => text }));
    return line;
  });
}

/** The changes between two lists of lines that differ at both ends. `at`: the lines above them. */
function changesIn(a: readonly string[], b: readonly string[], at: number): Change[] {
  const known = new Map();
  const matched = matchNodes(toLines(a, known), toLines(b, known));
  const changes: Change[] = [];
  let [i, j] = [0, 0];
  const upTo = (nextA: number, nextB: number) => {
    if (nextA > i || nextB > j) changes.push({ a: at + i, aEnd: at + nextA, b: at + j, bEnd: at + nextB });
  };
  matched.forEach((line, to) => {
    if (line < 0) return;
    upTo(line, to);
    [i, j] = [line + 1, to + 1];
  });
  upTo(a.length, b.length);
  return changes;
}

/** Only the lines from the first change to the last are cut out, as a file can have a great many. */
function changedPart(before: string, after: string): { a: string[]; b: string[]; at: number } {
  const most = Math.min(before.length, after.length);
  let start = 0;
  while (start < most && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
  start = start === 0 ? 0 : before.lastIndexOf("\n", start - 1) + 1;
  let end = 0;
  while (end < most - start && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) end += 1;
  // Back to the end of a line, which both have there.
  const line = end > 0 ? before.indexOf("\n", before.length - end) : -1;
  end = line < 0 ? 0 : before.length - line;
  let at = 0;
  for (let i = before.indexOf("\n"); i >= 0 && i < start; i = before.indexOf("\n", i + 1)) at += 1;
  return { a: before.slice(start, before.length - end).split("\n"), b: after.slice(start, after.length - end).split("\n"), at };
}

/** From the top. The last line has no line end, so it may be an empty one. */
export function changedLines(before: string, after: string): Change[] {
  if (before === after) return [];
  const { a, b, at } = changedPart(before, after);
  return changesIn(a, b, at);
}

/** A patch with 3 lines around each change. */
export function patchOf(before: string, after: string, path: string): string {
  // The end of the last line isn't an empty line below it.
  if (before.endsWith("\n") && after.endsWith("\n")) [before, after] = [before.slice(0, -1), after.slice(0, -1)];
  const [a, b] = [before.split("\n"), after.split("\n")];
  const changes = changedLines(before, after);
  const hunks: Change[][] = [];
  for (const change of changes) {
    const last = hunks[hunks.length - 1];
    if (last && change.a - last[last.length - 1]!.aEnd <= 2 * CONTEXT) last.push(change);
    else hunks.push([change]);
  }
  let out = `--- a/${path}\n+++ b/${path}\n`;
  for (const hunk of hunks) {
    const [first, last] = [hunk[0]!, hunk[hunk.length - 1]!];
    const above = Math.min(CONTEXT, first.a);
    const below = Math.min(CONTEXT, a.length - last.aEnd);
    const [from, to] = [first.a - above, last.aEnd + below];
    out += `@@ -${from + 1},${to - from} +${first.b - above + 1},${last.bEnd + below - first.b + above} @@\n`;
    let at = from;
    for (const change of hunk) {
      for (const line of a.slice(at, change.a)) out += ` ${line}\n`;
      for (const line of a.slice(change.a, change.aEnd)) out += `-${line}\n`;
      for (const line of b.slice(change.b, change.bEnd)) out += `+${line}\n`;
      at = change.aEnd;
    }
    for (const line of a.slice(at, to)) out += ` ${line}\n`;
  }
  return out;
}

const SNIPPET = 60;
const isText = (line: string) => line.trim() !== "";

/** A line, or the piece of a long one around where it differs from `other`. */
function snippet(line: string, other: string): string {
  let at = 0;
  while (at < line.length && line[at] === other[at]) at += 1;
  const from = line.length <= SNIPPET ? 0 : Math.max(0, Math.min(at - SNIPPET / 3, line.length - SNIPPET));
  const text = line.slice(from, from + SNIPPET).trim();
  return `${from > 0 ? "…" : ""}${text}${from + SNIPPET < line.length ? "…" : ""}`;
}

/** What changed, in a few words, and the first change as it was and as it is. */
export function describeChange(before: string, after: string): { summary: string; example: string } | null {
  if (before === after) return null;
  const { a, b } = changedPart(before, after);
  const count = { changed: 0, added: 0, removed: 0 };
  let example = "";
  for (const change of changesIn(a, b, 0)) {
    const [old, now] = [a.slice(change.a, change.aEnd).filter(isText), b.slice(change.b, change.bEnd).filter(isText)];
    const changed = Math.min(old.length, now.length);
    count.changed += changed;
    count.added += now.length - changed;
    count.removed += old.length - changed;
    if (!example) example = [old[0] && `− ${snippet(old[0], now[0] ?? "")}`, now[0] && `+ ${snippet(now[0], old[0] ?? "")}`].filter(Boolean).join("\n");
  }
  const parts = Object.entries(count).filter(([, lines]) => lines > 0);
  const summary = parts.map(([what, lines], i) => (i === 0 ? `${lines} ${lines === 1 ? "line" : "lines"} ${what}` : `${lines} ${what}`)).join(", ");
  return { summary: summary || "only spacing changed", example };
}
