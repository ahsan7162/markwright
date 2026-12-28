// Joins what the user and another program changed in a text at the same time, line by line.
import { changedLines } from "../../opener/changes";
import type { Writer } from "../../opener/document-session";

/** Null: both changed the same lines, or lines beside each other. */
export function mergeLines(base: string, mine: string, theirs: string): string | null {
  const lines = [base, mine, theirs].map((text) => text.split("\n")) as [string[], string[], string[]];
  const [a, b] = [changedLines(base, mine), changedLines(base, theirs)];
  const out: string[] = [];
  let at = 0;
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    const [one, other] = [a[i], b[j]];
    const mineFirst = !other || (one !== undefined && one.a <= other.a);
    const [first, second] = mineFirst ? [one!, other] : [other!, one];
    const text = lines[mineFirst ? 1 : 2].slice(first.b, first.bEnd);
    if (second && second.a <= first.aEnd) {
      const same = lines[mineFirst ? 2 : 1].slice(second.b, second.bEnd);
      if (first.a !== second.a || first.aEnd !== second.aEnd || text.join("\n") !== same.join("\n")) return null;
      [i, j] = [i + 1, j + 1]; // both did the same
    } else if (mineFirst) i += 1;
    else j += 1;
    out.push(...lines[0].slice(at, first.a), ...text);
    at = first.aEnd;
  }
  return [...out, ...lines[0].slice(at)].join("\n");
}

/** For an editor's `writer`: `apply` shows the merged text. */
export const merging = (getText: () => string, apply: (text: string) => void): NonNullable<Writer["merge"]> => (base, theirs) => {
  const merged = mergeLines(base, getText(), theirs);
  if (merged === null) return "can't";
  apply(merged);
  return "merged";
};
