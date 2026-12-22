// @tiptap/extension-table's tokenizer `start` is asked at every paragraph where a
// table could begin, and splits the whole rest of the file into lines to read the
// first two. Its tokenizer also splits the whole rest of the file to cut a table's
// raw text. Both make parsing grow with the square of the file size. This reads
// only the lines it needs and returns exactly what the original returns.
import { Table } from "@tiptap/extension-table";
import type { MarkdownTokenizer } from "@tiptap/core";

const SEPARATOR = /^[ \t|:]*-[ \t|:-]*$/;

/** The first `count` lines of `src` joined back, like `src.split("\n").slice(0, count).join("\n")`. */
export function leadingLines(src: string, count: number): string {
  if (count <= 0) return "";
  let at = -1;
  for (let line = 0; line < count; line += 1) {
    at = src.indexOf("\n", at + 1);
    if (at < 0) return src;
  }
  return src.slice(0, at);
}

/** The original `start`: 0 when the first two lines are a table header and separator, else -1. */
export function tableStart(src: string): number {
  const firstEnd = src.indexOf("\n");
  if (firstEnd < 0) return -1;
  const secondEnd = src.indexOf("\n", firstEnd + 1);
  const sep = src.slice(firstEnd + 1, secondEnd < 0 ? undefined : secondEnd);
  if (!SEPARATOR.test(sep) || !sep.includes("|")) return -1;
  return src.slice(0, firstEnd).includes("|") ? 0 : -1;
}

const original = Table.config.markdownTokenizer as MarkdownTokenizer;

export const LinearTable = Table.extend({
  markdownTokenizer: {
    ...original,
    start: tableStart,
    tokenize(src, tokens, helper) {
      // The original reads only up to the first blank line (its "candidate"), except to
      // cut `raw` from the whole source. Give it just the candidate, then cut `raw` from
      // the source by the same line count. The table token's raw is a prefix of the
      // candidate, so the count never exceeds the candidate's lines.
      const blank = src.indexOf("\n\n");
      const candidate = blank >= 0 ? src.slice(0, blank) : src;
      const token = original.tokenize(candidate, tokens, helper) as { raw?: string } | undefined;
      if (!token?.raw || candidate === src) return token as ReturnType<MarkdownTokenizer["tokenize"]>;
      return { ...token, raw: leadingLines(src, token.raw.split("\n").length) } as ReturnType<MarkdownTokenizer["tokenize"]>;
    },
  },
});
