// The code in an MDX file: tags such as `<Note title="x">`, `{expressions}`, and import and export lines. This only
// finds where each starts and ends. Nothing here runs any of it, and neither does anything else.
import type { Schema } from "@tiptap/pm/model";
import type { Token, TokenizerThis } from "marked";

/** Those of editors for MDX files. */
export const mdxSchemas = new WeakSet<Schema>();

/** The end of the string or template that starts at `at`. A quote that isn't closed on its line is an apostrophe. */
function stringEnd(src: string, at: number): number {
  const quote = src[at]!;
  for (let i = at + 1; i < src.length; i += 1) {
    if (src[i] === "\\") i += 1;
    else if (src[i] === quote) return i + 1;
    else if (src[i] === "\n" && quote !== "`") return at + 1;
    else if (quote === "`" && src.startsWith("${", i)) {
      const end = bracesEnd(src, i + 1);
      if (end < 0) return at + 1;
      i = end - 1;
    }
  }
  return at + 1;
}

/** After the string, comment or single character at `at`. */
function codeStep(src: string, at: number): number {
  const char = src[at]!;
  if (char === '"' || char === "'" || char === "`") return stringEnd(src, at);
  if (char === "/" && (src[at + 1] === "*" || (src[at + 1] === "/" && src[at - 1] !== ":"))) {
    const end = src.indexOf(src[at + 1] === "*" ? "*/" : "\n", at + 2);
    return end < 0 ? src.length : src[at + 1] === "*" ? end + 2 : end;
  }
  return at + 1;
}

/**
 * The end of the `{…}` that starts at `at`. -1: it has none.
 * shortcut: braces in a regular expression count, too. MDX's own reader looks at each save (fidelity/mdx-check.ts).
 */
export function bracesEnd(src: string, at: number): number {
  let depth = 0;
  for (let i = at; i < src.length; ) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}" && (depth -= 1) === 0) return i + 1;
    i = codeStep(src, i);
  }
  return -1;
}

export interface TagSetting {
  name: string;
  /** Null: only its name is there. "code": in braces, or `{...all}`. */
  kind: "text" | "code" | null;
  value: string;
  from: number;
  to: number;
}
export interface Tag {
  /** "" for `<>`. */
  name: string;
  /** `</Note>` */
  closes: boolean;
  /** `<Note />` */
  alone: boolean;
  settings: TagSetting[];
  /** Where another setting can go. */
  settingsEnd: number;
  end: number;
}

const NAME = /[\p{L}_$][\p{L}\p{N}_$-]*(?:[.:][\p{L}_$][\p{L}\p{N}_$-]*)*/uy;
const SPACE = /\s*/y;
function read(pattern: RegExp, src: string, at: number): string {
  pattern.lastIndex = at;
  return pattern.exec(src)?.[0] ?? "";
}

/** The tag that starts at `at`, where a `<` is. */
export function readTag(src: string, at = 0): Tag | null {
  let i = at + 1;
  const closes = src[i] === "/";
  if (closes) i += 1 + read(SPACE, src, i + 1).length;
  const name = read(NAME, src, i);
  i += name.length;
  const settings: TagSetting[] = [];
  let settingsEnd = i;
  for (;;) {
    const space = read(SPACE, src, i).length;
    i += space;
    if (src[i] === ">") return { name, closes, alone: false, settings, settingsEnd, end: i + 1 };
    if (closes || !name) return null;
    if (src.startsWith("/>", i)) return { name, closes, alone: true, settings, settingsEnd, end: i + 2 };
    const from = i;
    if (src[i] === "{") {
      i = bracesEnd(src, i);
      if (i < 0) return null;
      settings.push({ name: "", kind: "code", value: src.slice(from + 1, i - 1), from, to: i });
    } else {
      const setting = space || settings.length ? read(NAME, src, i) : "";
      if (!setting) return null;
      i += setting.length;
      const equals = /\s*=\s*/y;
      const sign = read(equals, src, i);
      if (!sign) settings.push({ name: setting, kind: null, value: "", from, to: i });
      else {
        i += sign.length;
        const code = src[i] === "{";
        const quoted = src[i] === '"' || src[i] === "'";
        const end = code ? bracesEnd(src, i) : quoted ? src.indexOf(src[i]!, i + 1) + 1 : 0;
        if (end <= 0) return null;
        settings.push({ name: setting, kind: code ? "code" : "text", value: src.slice(i + 1, end - 1), from, to: end });
        i = end;
      }
    }
    settingsEnd = i;
  }
}

const BLANK = /[ \t]*/y;
const LINE_END = /[ \t]*(?:\n|$)/y;

/** A line of only tags and expressions, which can go on over more lines. `depth`: of the tags still open after it. */
function readCodeLine(src: string, at: number, depth: string[]): number {
  let i = at + read(BLANK, src, at).length;
  if (src[i] !== "<" && src[i] !== "{") return -1;
  while (src[i] === "<" || src[i] === "{") {
    if (src[i] === "{") i = bracesEnd(src, i);
    else {
      const tag = readTag(src, i);
      if (tag && !tag.closes && !tag.alone) depth.push(tag.name);
      else if (tag?.closes) depth.pop();
      i = tag?.end ?? -1;
    }
    if (i < 0) return -1;
    LINE_END.lastIndex = i;
    const end = LINE_END.exec(src);
    if (end) return i + end[0].length;
    i += read(BLANK, src, i).length;
  }
  return -1;
}

/** Only what is on lines of its own is a block. An element with nothing but tags and code in it is one block. */
function readCode(src: string): string | null {
  const open: string[] = [];
  const first = readCodeLine(src, 0, open);
  if (first < 0) return null;
  let end = first;
  while (open.length) {
    const blank = /(?:[ \t]*\n)*/y;
    const from = end + read(blank, src, end).length;
    end = readCodeLine(src, from, open);
    if (end < 0) return src.slice(0, first);
  }
  return src.slice(0, end);
}

/** `import …` or `export …`: all lines to the first empty one that isn't in the middle of the code. */
function readModule(src: string): string | null {
  if (!/^(?:import|export)[ \t\n{*"']/.test(src)) return null;
  let depth = 0;
  for (let i = 0; i < src.length; ) {
    if (src[i] === "\n" && depth <= 0 && /^[ \t]*(?:\n|$)/.test(src.slice(i + 1, src.indexOf("\n", i + 1) + 1 || undefined))) return src.slice(0, i + 1);
    if ("([{".includes(src[i]!)) depth += 1;
    else if (")]}".includes(src[i]!)) depth -= 1;
    i = codeStep(src, i);
  }
  return depth > 0 ? /^(?:[ \t]*\S[^\n]*(?:\n|$))+/.exec(src)![0] : src;
}

/** Code that is a block of its own, at the start of `src`. `kind`: a tag, or anything else. */
export function readMdxBlock(src: string, top: boolean): { raw: string; kind: "tag" | "code" } | null {
  const code = readCode(src);
  if (code) return { raw: code, kind: /^\s*</.test(code) ? "tag" : "code" };
  const lines = top ? readModule(src) : null;
  return lines ? { raw: lines, kind: "code" } : null;
}

/** A tag, expression or HTML comment in a line, at the start of `src`. */
export function readMdxInline(src: string): string | null {
  const end = src[0] === "{" ? bracesEnd(src, 0) : src[0] === "<" ? (readTag(src)?.end ?? -1) : -1;
  return end > 0 ? src.slice(0, end) : (/^<!--[\s\S]*?-->/.exec(src)?.[0] ?? null);
}

/** Where a tag or code below its first line ends the block `raw`, which goes on in MDX's own reader only up to there. */
export function codeBelow(raw: string, maxIndent = Infinity): number {
  for (const { index, 0: line } of raw.matchAll(/\n[ \t]*(?=[<{])/g)) {
    if (line.length - 1 <= maxIndent && readCode(raw.slice(index + 1))) return index + 1;
  }
  return -1;
}

/** `src` with what is in braces blanked out, so `{a * b}` doesn't end italic text. */
export function maskCode(src: string): string {
  let out = "";
  let from = 0;
  for (let at = src.indexOf("{"); at >= 0; at = src.indexOf("{", from)) {
    const end = bracesEnd(src, at);
    if (end < 0) break;
    out += `${src.slice(from, at)}{${"a".repeat(end - at - 2)}}`;
    from = end;
  }
  return out + src.slice(from);
}

/** For each lexer: what comes after the indented block it just read, read with it. */
const ahead = new WeakMap<object, { raw: string; token: Token }[]>();

/**
 * MDX has no code by indentation, so what is indented by four spaces or more, as in `<Tabs>`, is read as if it weren't.
 * All of it is read at once, and then given out block by block.
 */
export function readIndented(this: TokenizerThis, src: string): Token | undefined {
  const [next, ...rest] = ahead.get(this.lexer) ?? [];
  if (next && src.startsWith(next.raw)) {
    ahead.set(this.lexer, rest);
    return next.token;
  }
  const indent = /^(?: {4}| {0,3}\t)[ \t]*(?=\S)/.exec(src)?.[0];
  if (!indent) return undefined;
  const lines: string[] = [];
  let end = 0;
  for (let at = 0, blank = true; at < src.length; ) {
    const stop = src.indexOf("\n", at) + 1 || src.length;
    const line = src.slice(at, stop);
    blank = !line.trim();
    if (!blank && !line.startsWith(indent)) break;
    lines.push(line);
    at = stop;
    if (!blank) end = lines.length;
  }
  lines.length = end;
  const inner = lines.map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line.trim() ? line : "\n"));
  const tokens: Token[] = [];
  this.lexer.blockTokens(inner.join(""), tokens as never);

  // Back to the text as it is in the file: each token has the indentation of the lines that start in it.
  const source = lines.join("");
  let [line, lineStart, sourceStart, at, from] = [0, 0, 0, 0, 0];
  const found: { raw: string; token: Token }[] = [];
  for (const token of tokens) {
    at += token.raw.length;
    while (line < inner.length && lineStart + inner[line]!.length <= at) {
      lineStart += inner[line]!.length;
      sourceStart += lines[line]!.length;
      line += 1;
    }
    const to = at === lineStart ? sourceStart : sourceStart + indent.length + at - lineStart;
    const raw = source.slice(from, to);
    found.push({ raw, token: { ...token, raw } as Token });
    from = to;
  }
  if (tokens.map(({ raw }) => raw).join("") !== inner.join("") || !found[0]?.raw) return undefined;
  ahead.set(this.lexer, found.slice(1));
  return found[0].token;
}
