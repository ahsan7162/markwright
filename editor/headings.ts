// The `#name` a link uses for each heading, as GitHub makes them.
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Token } from "marked";
import { splitFile } from "../fidelity/text";
import { createMarked } from "./marked";

export interface Heading {
  id: string;
  /** Empty for a place that only has a name, such as `<a id="x">`. */
  text: string;
}

const slug = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replaceAll(" ", "-");

class Names {
  readonly found: Heading[] = [];
  private readonly seen = new Map<string, number>();
  add(text: string) {
    const id = slug(text);
    const before = this.seen.get(id) ?? 0;
    this.seen.set(id, before + 1);
    this.found.push({ id: before ? `${id}-${before}` : id, text: text.trim() });
    const own = /\{#([^\s}]+)\}\s*$/.exec(text)?.[1]; // how other sites name a heading
    if (own) this.found.push({ id: own, text: "" });
  }
  html(source: string) {
    for (const [, , id] of source.matchAll(/\s(?:id|name)\s*=\s*(["'])(.*?)\1/gi)) this.found.push({ id: id!, text: "" });
    for (const [, , inner] of source.matchAll(/<h([1-6])\b[^>]*>(.*?)<\/h\1>/gis)) this.add(inner!.replace(/<[^>]*>/g, "").replace(/\s+/g, " "));
  }
}

export const plain = (token: Token): string =>
  "tokens" in token && token.tokens ? token.tokens.map(plain).join("") : token.type === "html" || token.type === "image" ? "" : ("text" in token ? String(token.text) : "").replace(/&#?\w+;/g, "");

const markdown = createMarked();

export function headingsIn(text: string): Heading[] {
  const names = new Names();
  markdown.walkTokens(new markdown.Lexer().lex(splitFile(text).body), (token) => {
    if (token.type === "heading") names.add(plain(token));
    else if (token.type === "html") names.html(token.raw);
  });
  return names.found;
}

/** Those of the open document. `heading` gets its position. */
export function headingsOf(doc: PMNode): (Heading & { at?: number })[] {
  const names = new Names();
  const places = new Map<Heading, number>();
  doc.descendants((node, at) => {
    if (node.type.name === "heading") {
      const from = names.found.length;
      names.add(node.textContent);
      places.set(names.found[from]!, at);
    } else if (typeof node.attrs.raw === "string") names.html(node.attrs.raw);
  });
  return names.found.map((heading) => ({ ...heading, at: places.get(heading) }));
}

/** The name `href` asks for after its `#`. Null: none, or one that every page has. */
export function nameIn(href: string): string | null {
  const at = href.indexOf("#");
  if (at < 0) return null;
  let name = href.slice(at + 1);
  try {
    name = decodeURIComponent(name);
  } catch {
    // as it is, then
  }
  name = name.replace(/^user-content-/, "").toLowerCase();
  return !name || name === "top" || name.startsWith(":~:") ? null : name;
}

export const hasName = (headings: readonly Heading[], name: string) => headings.some(({ id }) => id.toLowerCase() === name);
