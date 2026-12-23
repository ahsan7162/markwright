// @tiptap/extension-table's tokenizer `start` is asked at every paragraph where a
// table could begin, and splits the whole rest of the file into lines to read the
// first two. Its tokenizer also splits the whole rest of the file to cut a table's
// raw text. Both make parsing grow with the square of the file size. This reads
// only the lines it needs and returns exactly what the original returns.
//
// Its writer squeezed two spaces in a cell into one, and started a table with an empty
// line, which cut a table inside a list item off from it. The one here does neither.
import { Table } from "@tiptap/extension-table";
import type { JSONContent, MarkdownRendererHelpers, MarkdownTokenizer } from "@tiptap/core";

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

/** A cell has to stay on one line, so a line break in it is written as `<br>`. */
const BREAK: JSONContent = { type: "rawHtmlInline", attrs: { raw: "<br>" } };
const oneLine = (node: JSONContent): JSONContent =>
  node.type === "hardBreak" ? { ...BREAK, marks: node.marks } : node.text ? { ...node, text: node.text.replace(/\n/g, " ") } : node;

function writeCell(cell: JSONContent, h: MarkdownRendererHelpers): string {
  const content = (cell.content ?? []).flatMap((block, i) => [...(i > 0 ? [BREAK] : []), ...(block.content ?? []).map(oneLine)]);
  const text = content.length > 0 ? h.renderChildren([{ type: "paragraph", content }]).trim() : "";
  return text.replace(/\\.|\|/g, (match) => (match === "|" ? "\\|" : match));
}

function writeTable(table: JSONContent, h: MarkdownRendererHelpers): string {
  const rows = (table.content ?? []).map((row) => (row.content ?? []).map((cell) => ({ cell, text: writeCell(cell, h) })));
  const columns = Array.from({ length: Math.max(0, ...rows.map((row) => row.length)) }, (_, i) => ({
    width: Math.max(3, ...rows.map((row) => row[i]?.text.length ?? 0)),
    align: rows.map((row) => row[i]?.cell.attrs?.align as string | null | undefined).find(Boolean),
  }));
  if (columns.length === 0) return "";
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const write = (row: (typeof rows)[number]) => line(columns.map(({ width }, i) => (row[i]?.text ?? "").padEnd(width)));
  // Every Markdown table has a header row. A table without one gets an empty one.
  const hasHeader = rows[0]!.some(({ cell }) => cell.type === "tableHeader");
  const rule = line(
    columns.map(({ width, align }) => {
      const dashes = "-".repeat(width);
      return align === "left" ? `:${dashes}` : align === "right" ? `${dashes}:` : align === "center" ? `:${dashes}:` : dashes;
    }),
  );
  return [write(hasHeader ? rows[0]! : []), rule, ...rows.slice(hasHeader ? 1 : 0).map(write)].join("\n");
}

const original = Table.config.markdownTokenizer as MarkdownTokenizer;

export const LinearTable = Table.extend({
  renderMarkdown: writeTable,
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
