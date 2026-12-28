// What a reader sees of a piece that is kept as its source text (nodes/raw-text.ts). The proof worker has this, too, so
// nothing of the editor comes in here.
import type { Token } from "marked";
import { createMarked, referenceText } from "./marked";
import type { RawKind } from "./nodes/raw-text";

/** `[name]: address "title"` in its parts. */
const DEFINITION = /^( {0,3}\[(?:\\[\s\S]|[^[\]\\])+\]:\s*)(<[^<>\n]*>|\S+)([\s\S]*)$/;
export function definitionOf(raw: string): { before: string; href: string; after: string } | null {
  const match = DEFINITION.exec(raw);
  return match && { before: match[1]!, href: match[2]!.replace(/^<([\s\S]*)>$/, "$1"), after: match[3]! };
}

/** The text of a footnote, without its mark and what sets its lines in. */
export const noteText = (raw: string) => raw.replace(/^ {0,3}\[\^[^\]]+\]:[ \t]*/, "").replace(/\n(?: {4}|\t)/g, "\n");

let marked: ReturnType<typeof createMarked> | null = null;
/** The words of Markdown in a line. */
function words(markdown: string): string {
  if (!/[*_`~!<\\&[\]]/.test(markdown)) return markdown;
  const text = (token: Token): string => ("tokens" in token && token.tokens ? token.tokens.map(text).join("") : token.type === "html" || !("text" in token) ? "" : String(token.text));
  const images = markdown.replace(/!\[([^\]]*)\](?:\[[^\]]*\]|\([^)]*\))?/g, (_, name: string) => `▣ ${name || "image"}`);
  return new (marked ??= createMarked()).Lexer().inlineTokens(images).map(text).join("");
}

export function shownText(kind: RawKind, raw: string): string {
  if (kind === "footnote") return noteText(raw);
  if (kind !== "reference") return raw;
  const inner = referenceText(raw) ?? raw;
  if (raw.startsWith("[^")) return inner.slice(1);
  return raw.startsWith("!") ? `▣ ${words(inner) || "image"}` : words(inner) || inner;
}
