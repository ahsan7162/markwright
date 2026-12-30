// marked, set up for one editor.
//
// A reference link, `[text][ref]`, is kept as its source text, and so is each line that says
// where one goes, `[ref]: https://…` (./nodes/raw-text.ts). marked would put the address
// into the link and leave the line out, so a save couldn't write either back as it was.
// Footnotes work the same way: `[^1]` in the text, `[^1]: …` below it.
//
// Math is kept as written, too: `$$` with lines between them as a block, and `$x_1$` inside
// a line as text that Markdown reads nothing in.
import { Lexer, Marked, Tokenizer, type MarkedOptions, type Token, type TokenizerThis, type Tokens } from "marked";
import { codeBelow, maskCode, readIndented, readMdxBlock } from "./mdx";
import type { RawKind } from "./nodes/raw-text";

/** What a parse has to know about the rest of the file, when it isn't given the whole file. */
export interface ParseContext {
  /** Names of references defined elsewhere, as `definitionLabel` and `referenceLabel` give them. */
  labels?: Iterable<string>;
  /** Top-level blocks to keep as their source text (`blockSource`), because the editor can't write them back. */
  sources?: ReadonlySet<string>;
}

interface Scope extends ParseContext {
  /** The first lexer of a parse is the one that reads it. Others only try something out. */
  taken: boolean;
}

const scopes = new WeakMap<object, Scope>();

/** Run `parse`, which parses once with `marked`, as if the text stood in the file `context` describes. */
export function parseIn<T>(marked: object, context: ParseContext, parse: () => T): T {
  scopes.set(marked, { ...context, taken: false });
  try {
    return parse();
  } finally {
    scopes.delete(marked);
  }
}

const labelOf = (written: string) => written.replace(/\s+/g, " ").toLowerCase();

/** The name a `[name]: https://…` line or a `[^name]: …` footnote defines. */
export function definitionLabel(raw: string): string | null {
  const match = /^ {0,3}\[((?:\\[\s\S]|[^[\]\\])+)\]:/.exec(raw);
  return match ? labelOf(match[1]!) : null;
}

/** The address at the start of `text` that Markdown makes a link by itself, without a period or the like after it. */
export function readAddress(text: string): { text: string; href: string } | null {
  const token = Tokenizer.prototype.url.call({ rules: { inline: Lexer.rules.inline.gfm } } as unknown as Tokenizer, text);
  return token ? { text: token.text, href: token.href } : null;
}

/**
 * `<https://a.dev>` or `https://a.dev`, for a link that can be written so. Null when it needs
 * `[text](address)`, or was written that way.
 */
export function writeAddress(text: string, link: Record<string, unknown> | undefined, mdx = false): string | null {
  if (!link || link.written === "[" || link.title) return null;
  if (link.written === "<" && !mdx && /^[^\s<>]+$/.test(text) && link.href === (/^[a-z][a-z0-9+.-]+:/i.test(text) ? text : `mailto:${text}`)) return `<${text}>`;
  const address = readAddress(text);
  return address?.text === text && address.href === link.href ? text : null;
}

const { reflink: REFERENCE, nolink: SHORT_REFERENCE } = Lexer.rules.inline.gfm;

/** The name `[text][name]`, `[name][]` or `[name]` looks up. */
export function referenceLabel(raw: string): string | null {
  const match = REFERENCE.exec(raw) ?? SHORT_REFERENCE.exec(raw);
  return match ? labelOf(match[2] || match[1]!) : null;
}

/** What `[text][name]`, `[name][]` or `[name]` shows. Null: it is none. */
export function referenceText(raw: string): string | null {
  return (REFERENCE.exec(raw) ?? SHORT_REFERENCE.exec(raw))?.[1] ?? null;
}

type RawToken = Tokens.Generic & { kind: RawKind };
const rawToken = (type: "rawTextInline" | "rawTextBlock", kind: RawKind, raw: string): RawToken => ({ type, kind, raw, text: raw });

/** The lines of a quote that start with a `>` themselves. */
const QUOTED_LINES = /^(?: {0,3}>[^\n]*(?:\n|$))+/;

const FOOTNOTE_LABEL = / {0,3}\[\^[^[\]\\\s]+\]:/;
/** A line that starts a block of its own, right below a footnote's text. */
const NEW_BLOCK = / {0,3}(?:#{1,6}[ \t\n]|>|[-+*][ \t\n]|\d{1,9}[.)][ \t]|```|~~~|<[A-Za-z/!?]|\||(?:[-*_][ \t]*){3})/;
/** A footnote: the lines right below its first one, too, and after a blank line what is indented by four spaces. As on GitHub. */
export const FOOTNOTE = new RegExp(
  `^${FOOTNOTE_LABEL.source}[^\\n]*(?:\\n(?:(?!${NEW_BLOCK.source}|${FOOTNOTE_LABEL.source})[ \\t]*[^\\s][^\\n]*|(?:[ \\t]*\\n)*(?: {4}| {0,3}\\t)[ \\t]*[^\\s][^\\n]*))*\\n?`,
);

/** `$$` around whole lines. Blank lines can be in it only when the first `$$` has a line of its own. */
const MATH_BLOCK = /^ {0,3}\$\$(?:[ \t]*\n(?:[^\n]*\n)*?|(?:(?!\$\$)[^\n])+\n(?:(?![ \t]*\n)[^\n]*\n)*?)[^\n]*(?<!\\)\$\$[ \t]*(?:\n|$)/;

/**
 * `$x_1$` or `$$x_1$$` in a line. Only with a character in it that also means something in
 * Markdown: between `$` signs without one, Markdown changes nothing.
 */
const MATH = /(\$\$?)(?![\s$])(?=[^$\n`]*[\\^_{}])(?:\\.|[^$\\\n`])+(?<!\s)\1(?![\w$])/;
const AT_MATH = new RegExp(`^${MATH.source}`);
/** Every formula in a text. A letter or digit right before a `$` makes it no formula: `US$5`. */
export const FORMULAS = new RegExp(`(?<![\\w$])${MATH.source}`, "g");

/** A block kept as its source that also starts right below a paragraph, at the start of `src`. */
const readInterrupting = (src: string) => FOOTNOTE.exec(src) ?? MATH_BLOCK.exec(src);

class MarkwrightTokenizer extends Tokenizer {
  // After a list in a quote, marked also takes a line below it that isn't part of either,
  // such as `<br>` or `1.`, and then its source isn't the file's any more.
  override blockquote(src: string) {
    const token = super.blockquote(src);
    return !token || src.startsWith(token.raw) ? token : super.blockquote(QUOTED_LINES.exec(src)![0]);
  }

  // A footnote or math block right below a paragraph isn't part of it.
  override paragraph(src: string) {
    const token = super.paragraph(src);
    for (const { index } of token?.raw.matchAll(/\n(?= {0,3}(?:\[\^|\$\$))/g) ?? []) {
      if (readInterrupting(src.slice(index + 1))) return super.paragraph(src.slice(0, index + 1));
    }
    return token;
  }

  // Two imports from the home folder, `@~/a.md @~/b.md`, don't strike out what is between them.
  override del(src: string, maskedSrc: string, prevChar?: string) {
    return prevChar === "@" && src.startsWith("~/") ? undefined : super.del(src, maskedSrc, prevChar);
  }

  // Reads the same references as marked's own, and leaves the same ones as text.
  override reflink(src: string, links: Record<string, unknown>) {
    const match = this.rules.inline.reflink.exec(src) ?? this.rules.inline.nolink.exec(src);
    if (!match) return undefined;
    if (links[labelOf(match[2] || match[1]!)]) return rawToken("rawTextInline", "reference", match[0]) as unknown as Tokens.Link;
    const text = match[0].charAt(0);
    return { type: "text" as const, raw: text, text };
  }
}

const HTML_PICTURE = /^(?=[^]*<img[\s/])(?:\s|&\w+;|<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>)+$/i;
/** Text that is only tags with a picture in them, such as `<a href="…"><img …></a>`. */
export const isHtmlPicture = (text: string) => HTML_PICTURE.test(text);

/** To Markdown a line of only tags can be a paragraph. With a picture in it, it is read as a block of HTML, which is shown as it looks. */
class HtmlTokenizer extends MarkwrightTokenizer {
  override paragraph(src: string) {
    const token = super.paragraph(src);
    if (!token || !isHtmlPicture(token.raw)) return token;
    return { type: "html", block: true, pre: false, raw: token.raw, text: token.raw } satisfies Tokens.HTML as unknown as Tokens.Paragraph;
  }
}

/** Markdown as MDX reads it: tags and code on lines of their own end any block, and there is no HTML and no code by indentation. */
class MdxTokenizer extends MarkwrightTokenizer {
  private toCode<T extends Token>(src: string, read: (src: string) => T | undefined, maxIndent?: number): T | undefined {
    const token = read(src);
    const end = token ? codeBelow(token.raw, maxIndent) : -1;
    return end < 0 ? token : read(src.slice(0, end));
  }

  override code() {
    return undefined;
  }
  override html(src: string) {
    return /^ {0,3}<[!?]/.test(src) ? super.html(src) : undefined;
  }
  override paragraph(src: string) {
    return this.toCode(src, (text) => super.paragraph(text));
  }
  override table(src: string) {
    return this.toCode(src, (text) => super.table(text));
  }
  override blockquote(src: string) {
    return this.toCode(src, (text) => super.blockquote(text));
  }
  override list(src: string) {
    // What is indented more is in one of its items.
    return this.toCode(src, (text) => super.list(text), /^ */.exec(src)![0].length + 1);
  }
}

/** Whole lines of only spaces and tabs at the start of a token's source. */
export const LEADING_BLANK_LINES = /^(?:[ \t]*\n)+/;

/** A block's own source: a token's, without the blank lines before and after it. */
export const blockSource = (raw: string) => raw.replace(LEADING_BLANK_LINES, "").replace(/\n+$/, "");

/** Reads a block that is kept as its source text. */
function readBlock(this: TokenizerThis, src: string, tokens: Token[]): Token | undefined {
  if (this.lexer.options.tokenizer instanceof MdxTokenizer) {
    const code = readMdxBlock(src, this.lexer.state.top);
    if (code) return { ...rawToken("rawTextBlock", code.kind, code.raw), text: code.raw.trim() } as RawToken;
    const indented = readIndented.call(this, src);
    if (indented) return indented;
  }
  const math = MATH_BLOCK.exec(src);
  if (math) return rawToken("rawTextBlock", "math", math[0]);
  if (!/^ {0,3}\[/.test(src)) return undefined;
  const { links } = this.lexer.tokens;
  // The first of two with the same name counts. marked drops the second, and its text with it.
  const define = (name: string, href: string, title?: string) => void (links[name] ??= { href, title });
  const footnote = FOOTNOTE.exec(src);
  if (footnote) {
    define(definitionLabel(footnote[0])!, "");
    return rawToken("rawTextBlock", "footnote", footnote[0]);
  }
  const last = tokens[tokens.length - 1]?.type;
  if (last === "paragraph" || last === "text") return undefined; // still that paragraph
  const definition = this.lexer.options.tokenizer?.def(src);
  if (!definition) return undefined;
  define(definition.tag, definition.href, definition.title);
  return rawToken("rawTextBlock", "definition", definition.raw.replace(/\n+$/, "\n")); // blank lines are a token of their own
}

/** Reads math in a line. An "escape" token's text is taken as it is. */
function readMath(this: TokenizerThis, src: string, tokens: Token[]): Tokens.Escape | undefined {
  if (src[0] !== "$" || /[\w$]$/.test(tokens[tokens.length - 1]?.raw ?? "")) return undefined;
  const math = AT_MATH.exec(src)?.[0];
  return math ? { type: "escape", raw: math, text: math } : undefined;
}

const forMdx = new WeakSet<object>();
/** Whether it reads MDX. */
export const readsMdx = (marked: object) => forMdx.has(marked);

export function createMarked({ mdx = false } = {}): Marked {
  const marked = new Marked();
  if (mdx) forMdx.add(marked);
  marked.Lexer = class extends Lexer {
    private readonly sources?: ReadonlySet<string>;

    constructor(options?: MarkedOptions) {
      // A tokenizer works for the lexer made last, so with a shared one the lexers that only
      // try something out would take over the one that reads.
      super({ ...(options ?? marked.defaults), tokenizer: mdx ? new MdxTokenizer() : new HtmlTokenizer() });
      const scope = scopes.get(marked);
      if (!scope || scope.taken) return;
      scope.taken = true;
      for (const label of scope.labels ?? []) this.tokens.links[label] = { href: "", title: undefined };
      if (scope.sources?.size) this.sources = scope.sources;
    }

    override lex(src: string) {
      const tokens = super.lex(src);
      if (this.sources) {
        tokens.forEach((token, i) => {
          if (this.sources!.has(blockSource(token.raw))) tokens[i] = rawToken("rawTextBlock", "source", token.raw.replace(LEADING_BLANK_LINES, ""));
        });
      }
      return tokens;
    }
  } as typeof marked.Lexer;
  marked.use({
    extensions: [
      { name: "rawTextBlock", level: "block", tokenizer: readBlock },
      { name: "math", level: "inline", start: (src) => src.indexOf("$"), tokenizer: readMath },
    ],
    // `*` and `_` inside a formula don't end bold or italic that starts before it.
    hooks: { emStrongMask: (src) => (mdx ? maskCode(src) : src).replace(FORMULAS, (math) => `$${"a".repeat(math.length - 2)}$`) },
  });
  return marked;
}
