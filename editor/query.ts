// What the user looks for with Find, the same in every editor.
import { useEffect, useRef, type RefObject } from "react";

export interface Query {
  text: string;
  matchCase: boolean;
  /** Not a part of a longer word. */
  word?: boolean;
  /** `text` is a regular expression. */
  pattern?: boolean;
}

/** Null: nothing to look for. It throws where the pattern can't be read. `loose`: a space also finds a line break. */
export function ruleOf({ text, matchCase, word, pattern }: Query, loose = false): RegExp | null {
  if (!text) return null;
  let source = text;
  if (!pattern) {
    source = text.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
    if (loose) source = source.replace(/\s+/g, "\\s+");
  }
  return new RegExp(word ? `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])` : source, matchCase ? "gmu" : "gimu");
}

/** What comes in place of a match. In a pattern, `$1` is the first part in brackets. */
export function insteadOf(query: Query, match: string, words: string): string {
  if (!query.pattern || !words.includes("$")) return words;
  const rule = ruleOf({ ...query, word: false })!;
  return match.replace(new RegExp(rule.source, rule.flags.replace("g", "")), words);
}

/** What is selected on the page, when that is something to look for. */
export function selectedWords(near: HTMLElement): string {
  const active = document.activeElement;
  const words = active instanceof HTMLTextAreaElement ? active.value.slice(active.selectionStart, active.selectionEnd) : (document.getSelection()?.toString() ?? "");
  const place = active instanceof HTMLTextAreaElement ? active : document.getSelection()?.anchorNode;
  return place && near.closest(".bbmd-app")?.contains(place) && words.trim() && words.length <= 200 && !words.includes("\n") ? words : "";
}

/** ⌘G and F3 for the next match, with ⇧ for the one before. */
export const nextKey = (event: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): 1 | -1 | 0 =>
  event.key === "F3" || ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "g") ? (event.shiftKey ? -1 : 1) : 0;

/** They work in all of the editor while the bar is open, unless the editor uses them itself. */
export function useNextKeys(bar: RefObject<HTMLElement | null>, open: boolean, go: (by: 1 | -1) => void) {
  const latest = useRef(go);
  latest.current = go;
  useEffect(() => {
    if (!open) return;
    const app = bar.current?.closest(".bbmd-app");
    const onKey = (event: KeyboardEvent) => {
      const by = nextKey(event);
      if (!by || event.defaultPrevented || !app?.contains(event.target as Node)) return;
      event.preventDefault();
      latest.current(by);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [bar, open]);
}
