// Who changed each line of a file last, and when, from the versions the history has of it.
import { changedLines } from "../opener/changes";
import type { VersionKind } from "./store";

export interface Authors {
  /** For each line of the file, which of `changes` made it as it is. -1: it was so in the oldest version. */
  lines: number[];
  /** The latest first. `after`: the time is that of the version before it, as nobody saw this one come. */
  changes: { who: "you" | "outside"; at: number; after: boolean }[];
}

/** `versions`: those the file had, the oldest first. */
export function authorsOf(versions: readonly { kind: VersionKind; at: number; text: string }[], now: string): Authors {
  const plain = (text: string) => (text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text);
  const all = versions.map(({ kind, at, text }) => ({ who: kind === "outside" ? ("outside" as const) : ("you" as const), at, after: false, text: plain(text) }));
  const text = plain(now);
  const newest = all[all.length - 1];
  // Changed while no editor had the file open.
  if (newest && newest.text !== text) all.push({ who: "outside", at: newest.at, after: true, text });

  const lines = new Array<number>(text.split("\n").length).fill(-1);
  const changes: Authors["changes"] = [];
  /** The lines not found yet, and where each is in the version looked at. */
  let left = lines.map((_, line) => ({ line, at: line }));
  for (let i = all.length - 1; i > 0 && left.length; ) {
    const version = all[i]!;
    // Undone, or gone back to: whoever wrote it then still did.
    const first = all.findIndex((other) => other.text === version.text);
    if (first < i) {
      i = first;
      continue;
    }
    const hunks = changedLines(all[i - 1]!.text, version.text);
    let [next, shift, used] = [0, 0, false];
    left = left.filter((one) => {
      for (; next < hunks.length && hunks[next]!.bEnd <= one.at; next += 1) shift = hunks[next]!.aEnd - hunks[next]!.bEnd;
      if (next < hunks.length && hunks[next]!.b <= one.at) {
        lines[one.line] = changes.length;
        used = true;
        return false;
      }
      one.at += shift;
      return true;
    });
    if (used) changes.push({ who: version.who, at: version.at, after: version.after });
    i -= 1;
  }
  return { lines, changes };
}
