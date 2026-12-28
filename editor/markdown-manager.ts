// @tiptap/markdown keeps marks (bold, links, …) only on text. An image, a line break or
// raw HTML inside a link or bold text lost them when a file was read, so editing a line
// with a linked badge, `[![build](b.svg)](https://ci.dev)`, saved it without its link.
// This keeps the marks on every inline node, and writes them back.
//
// It also wrote every `&` and `<` of an edited block as `&amp;` and `&lt;`, and turned
// `&nbsp;` into `&amp;nbsp;`. Entities are kept as they are now (./nodes/raw-text.ts), and
// text gets a backslash where Markdown would take it for something else.
import type { JSONContent, MarkdownToken } from "@tiptap/core";
import { Markdown, type MarkdownManager } from "@tiptap/markdown";
import { FORMULAS, readsMdx, writeAddress } from "./marked";

type Mark = NonNullable<JSONContent["marks"]>[number];

/** The manager's own methods this wraps. They are private in its types only. */
interface ManagerInternals {
  codeTypes: Set<string>;
  encodeTextForMarkdown(text: string, node: JSONContent, parentNode?: JSONContent): string;
  isEmptyOutput(markdown: string): boolean;
  applyMarkToContent(markType: string, content: JSONContent[], attrs?: Mark["attrs"]): JSONContent[];
  parseInlineTokens(tokens: MarkdownToken[]): JSONContent[];
  parseListToken(token: MarkdownToken): JSONContent | JSONContent[] | null;
  parseTokenWithHandlers(token: MarkdownToken): JSONContent | JSONContent[] | null;
  renderNodesWithMarkBoundaries(nodes: JSONContent[], parentNode?: JSONContent, separator?: string, level?: number): string;
}

/**
 * What Markdown can read as the start of something. Escaping too much is fine: an escape
 * that isn't needed is dropped again before saving (removeNeedlessEscapes).
 */
const SPECIAL = /[\\`*_[\]~]|(?<![\w=])=(?==(?![\s=]))|<(?=[A-Za-z/!?])|&(?=#?[A-Za-z0-9]+;)/g;

/** In MDX, `<` starts a tag except before a space, and `{` starts code. */
const SPECIAL_IN_MDX = /[\\`*_[\]~{]|(?<![\w=])=(?==(?![\s=]))|<(?!\s|$)|&(?=#?[A-Za-z0-9]+;)/g;

const hasMark = (node: JSONContent | undefined, mark: Mark) =>
  node?.marks?.some((other) => other.type === mark.type && JSON.stringify(other.attrs ?? null) === JSON.stringify(mark.attrs ?? null)) ?? false;

const hasMarkOfType = (node: JSONContent, type: string) => node.marks?.some((mark) => mark.type === type) ?? false;

/** The marks that are HTML tags (./small-marks.ts), as they are written around each other. */
const TAGS = ["mark", "sup", "sub", "kbd"];
const TAG = new RegExp(`^<(/?(?:${TAGS.join("|")}))>$`);
/** "kbd" for a `<kbd>`, "/kbd" for a `</kbd>`. One with a mark is inside bold or a link, and its other half may not be. */
const tagOf = (node: JSONContent | undefined) => (node?.type === "rawHtmlInline" && !node.marks?.length ? TAG.exec(node.attrs?.raw)?.[1] : undefined);

/** Whether `<tag>` around `nodes` is written so again. A space at its edge would go outside, and a mark on all of it may, too. */
function staysAround(tag: string, nodes: JSONContent[]): boolean {
  const blank = (node: JSONContent, edge: RegExp) => node.type === "hardBreak" || (!hasMarkOfType(node, "code") && edge.test(node.text ?? ""));
  if (!nodes.length || blank(nodes[0]!, /^\s/) || blank(nodes.at(-1)!, /\s$/) || nodes.some((node) => hasMarkOfType(node, tag))) return false;
  const outside = ({ type }: Mark) => (tag === "kbd" ? type !== "code" : TAGS.slice(0, TAGS.indexOf(tag)).includes(type));
  return !nodes[0]!.marks?.some((mark) => outside(mark) && nodes.every((node) => hasMark(node, mark)));
}

/** Pairs of tags as marks. Others stay tags, and so do two keys side by side: as marks they would be one key. */
function pairTags(nodes: JSONContent[], apply: (tag: string, content: JSONContent[]) => JSONContent[]): JSONContent[] {
  const out: JSONContent[] = [];
  for (let at = 0; at < nodes.length; at += 1) {
    const tag = tagOf(nodes[at]);
    let end = at + 1;
    while (tag && end < nodes.length && ![tag, `/${tag}`].includes(tagOf(nodes[end])!)) end += 1;
    if (tag && tagOf(nodes[end]) === `/${tag}` && tagOf(nodes[at - 1]) !== `/${tag}` && tagOf(nodes[end + 1]) !== tag) {
      const content = pairTags(nodes.slice(at + 1, end), apply);
      if (staysAround(tag, content)) {
        out.push(...apply(tag, content));
        at = end;
        continue;
      }
    }
    out.push(nodes[at]!);
  }
  return out;
}

/**
 * A heading written above a row of `===` or `---`: one that was before, and one with several
 * lines, as there's room for only one after `#`.
 */
export const isUnderlined = (node: JSONContent) =>
  node.type === "heading" &&
  Number(node.attrs?.level ?? 1) <= 2 &&
  ((/^[-=]/.test(node.attrs?.written ?? "") && (node.content?.some((child) => child.type !== "text" || child.text?.trim()) ?? false)) ||
    (node.content?.some((child) => child.type === "hardBreak" || child.text?.includes("\n")) ?? false));

/** `[text][name]` or `[name]`: what stands right beside it can change what it means. */
const isReference = (node: JSONContent) => node.type === "rawTextInline" && node.attrs?.kind === "reference";

const startsLine = (nodes: JSONContent[], at: number) => at === 0 || nodes[at - 1]!.type === "hardBreak";

/** What may have to change at the start of a line: spaces, and anything that could start another kind of block. */
const LINE_START = "[ \\t]|[-+#>=|:]|\\d{1,9}[.)]|\\$\\$";
const AT_LINE_START = new RegExp(`^(?:${LINE_START})`);
const AFTER_NEWLINE = new RegExp(`\\n(?=${LINE_START})(?=[ \\t]*\\S)`, "g");

/** A line of text, changed where Markdown would take it for a list, a heading, a quote, a rule, a table or math. */
function plainLine(line: string): string {
  if (/^(?:[-+](?=[ \t]|$)|#{1,6}(?=[ \t]|$)|>|=+[ \t]*$|\$\$)/.test(line)) return `\\${line}`;
  if (/^[ \t|:]*-[ \t|:-]*$/.test(line)) return `\\${line}`; // `---`, or the second line of a table
  return line.replace(/^(\d{1,9})(?=[.)](?:[ \t]|$))/, "$1\\");
}

/**
 * The marks Markdown can write around `nodes[at]`, which isn't text. Code can't hold
 * anything but text. A line break takes only the marks that also continue on both sides:
 * `**bold⏎**` isn't bold in Markdown.
 */
function writableMarks(nodes: JSONContent[], at: number): Mark[] {
  const node = nodes[at]!;
  const marks = node.marks?.filter((mark) => mark.type !== "code") ?? [];
  return node.type === "hardBreak" ? marks.filter((mark) => hasMark(nodes[at - 1], mark) && hasMark(nodes[at + 1], mark)) : marks;
}

/** Characters no text in `nodes` has, from Unicode's private-use area. */
function unusedCharacters(nodes: JSONContent[], count: number): string[] {
  const text = nodes.map((node) => node.text ?? "").join("");
  const unused: string[] = [];
  for (let code = 0xf8ff; unused.length < count; code -= 1) if (!text.includes(String.fromCharCode(code))) unused.push(String.fromCharCode(code));
  return unused;
}

/**
 * How many spaces at the end (or start) of a link's text are part of the link:
 * `[![badge](b.svg) ](https://a.dev)`. Bold and italic can't end with a space, so there
 * the space goes outside.
 */
function linkedSpaces(nodes: JSONContent[], at: number, side: "start" | "end"): number {
  const { text, marks } = nodes[at]!;
  if (marks?.length !== 1 || marks[0]!.type !== "link" || !text) return 0;
  if (hasMark(nodes[side === "end" ? at + 1 : at - 1], marks[0]!)) return 0;
  return (side === "end" ? /[ \t]*$/ : /^[ \t]*/).exec(text)![0].length;
}

/** A link written as only its address, when `nodes[at]` is all of its text. */
export function bareLink(nodes: JSONContent[], at: number, mdx = false): string | null {
  const { text, marks } = nodes[at]!;
  const link = text && !hasCode(nodes[at]!) ? marks?.find((mark) => mark.type === "link") : undefined;
  if (!link || hasMark(nodes[at - 1], link) || hasMark(nodes[at + 1], link)) return null;
  return writeAddress(text!, link.attrs, mdx);
}

const EMPHASIS = new Set(["bold", "italic", "strike"]);
const hasCode = (node: JSONContent) => hasMarkOfType(node, "code");
/** Some bold, italic or strikethrough of `node` isn't on `other`: it starts or ends between them. */
const emphasisEnds = (node: JSONContent, other: JSONContent | undefined) => node.marks?.some((mark) => EMPHASIS.has(mark.type) && !hasMark(other, mark)) ?? false;
const isLetter = (character: string | undefined) => character !== undefined && /[^\s\p{P}\p{S}\p{C}]/u.test(character);
const edgeOf = (node: JSONContent, side: "start" | "end") => (side === "start" ? /^./su : /.$/su).exec(node.text ?? "")?.[0];

/**
 * Whether the letter at that side of `nodes[at]` stands beside bold or italic whose own text
 * has punctuation there. Markdown doesn't read `x**#1**` or `**a:**x` as bold. Written as
 * `&#120;`, the letter is punctuation to it. One that isn't needed is dropped again before
 * saving, like an escape.
 */
function besideEmphasis(nodes: JSONContent[], at: number, side: "start" | "end"): boolean {
  const node = nodes[at]!;
  const other = nodes[side === "end" ? at + 1 : at - 1];
  if (!other || node.type !== "text" || hasCode(node) || !isLetter(edgeOf(node, side))) return false;
  if (!emphasisEnds(other, node) || node.marks?.some((mark) => TAGS.includes(mark.type) && !hasMark(other, mark))) return false;
  return other.type !== "text" || hasCode(other) || ["link", ...TAGS].some((type) => hasMarkOfType(other, type)) || !isLetter(edgeOf(other, side === "end" ? "start" : "end"));
}

function fixManager(manager: MarkdownManager): void {
  const internals = manager as unknown as ManagerInternals;
  const mdx = readsMdx(manager.instance);
  const special = mdx ? SPECIAL_IN_MDX : SPECIAL;

  internals.encodeTextForMarkdown = (text, node, parentNode) => {
    const isCode = internals.codeTypes.has(parentNode?.type ?? "") || node.marks?.some((mark) => internals.codeTypes.has(mark.type));
    if (isCode) return text;
    let out = "";
    let from = 0;
    for (const { 0: math, index } of text.matchAll(FORMULAS)) {
      out += text.slice(from, index).replace(special, "\\$&") + math;
      from = index + math.length;
    }
    return out + text.slice(from).replace(special, "\\$&");
  };

  // To the original, a document that is only `&nbsp;` is empty.
  internals.isEmptyOutput = (markdown) => markdown.trim() === "";

  // The original takes lists that mix checklist items and others apart by itself. ./lists.ts does.
  internals.parseListToken = (token) => internals.parseTokenWithHandlers(token);

  internals.applyMarkToContent = (type, content, attrs) =>
    content.map((node) =>
      node.content
        ? { ...node, content: internals.applyMarkToContent(type, node.content, attrs) }
        : // Bold in bold is one bold, written as the outer one is.
          { ...node, marks: [...(node.marks ?? []).filter((mark) => mark.type !== type), attrs ? { type, attrs } : { type }] },
    );

  const parseInline = internals.parseInlineTokens.bind(manager);
  internals.parseInlineTokens = (tokens) => pairTags(parseInline(tokens), (tag, content) => internals.applyMarkToContent(tag, content, tag === "mark" ? { written: "<mark>" } : undefined));

  // The original opens and closes marks only at text. So each marked node that isn't text
  // goes in as a stand-in text with the same marks, and its own Markdown replaces that.
  // So does each reference, to see what comes right before and after it.
  const render = internals.renderNodesWithMarkBoundaries.bind(manager);
  internals.renderNodesWithMarkBoundaries = (nodes, parentNode, separator = "", level = 0) => {
    const hasLines = parentNode?.type === "paragraph" || (parentNode !== undefined && isUnderlined(parentNode));
    const needsCare = nodes.some(
      (node, at) =>
        (node.type !== "text" && node.marks?.length) ||
        isReference(node) ||
        bareLink(nodes, at, mdx) !== null ||
        linkedSpaces(nodes, at, "start") > 0 ||
        linkedSpaces(nodes, at, "end") > 0 ||
        besideEmphasis(nodes, at, "start") ||
        besideEmphasis(nodes, at, "end") ||
        (hasLines && node.text !== undefined && ((startsLine(nodes, at) && AT_LINE_START.test(node.text)) || (node.text.includes("\n") && node.text.search(AFTER_NEWLINE) >= 0))),
    );
    if (!needsCare) return render(nodes, parentNode, separator, level);

    const [edge, lineStart, space, tab, letter] = unusedCharacters(nodes, 5) as [string, string, string, string, string];
    const written: string[] = [];
    const standIns = nodes.flatMap((node, at): JSONContent[] => {
      if (node.type !== "text") {
        const marks = writableMarks(nodes, at);
        if (marks.length === 0 && !isReference(node)) return [{ ...node, marks: undefined }];
        written.push(manager.renderNodeToMarkdown(node, parentNode, at, level));
        return [{ type: "text", text: `${edge}${written.length - 1}${edge}`, marks }];
      }
      const address = bareLink(nodes, at, mdx);
      if (address !== null) {
        written.push(address);
        return [{ type: "text", text: `${edge}${written.length - 1}${edge}`, marks: node.marks!.filter((mark) => mark.type !== "link") }];
      }
      const [first, last] = [linkedSpaces(nodes, at, "start"), linkedSpaces(nodes, at, "end")];
      const hold = (spaces: string) => spaces.replaceAll(" ", space).replaceAll("\t", tab);
      let text = node.text!;
      if (last > 0) text = text.slice(0, -last) + hold(text.slice(-last));
      if (first > 0) text = hold(text.slice(0, first)) + text.slice(first);
      if (besideEmphasis(nodes, at, "end")) text = text.replace(/.$/su, `${letter}$&`);
      if (besideEmphasis(nodes, at, "start") && !text.startsWith(letter)) text = letter + text;
      if (!hasLines || hasMark(node, { type: "code" })) return [text === node.text ? node : { ...node, text }];
      text = text.replace(AFTER_NEWLINE, `\n${lineStart}`);
      const marked = text === node.text ? node : { ...node, text };
      return startsLine(nodes, at) && AT_LINE_START.test(text) ? [{ type: "text", text: lineStart }, marked] : [marked];
    });
    return (
      render(standIns, parentNode, separator, level)
        .replace(new RegExp(`${lineStart}[ \\t]*([^\\n]*)`, "g"), (_, line: string) => plainLine(line))
        // A "!" right before a piece that starts with "[" would make it an image.
        .replace(new RegExp(`(\\\\*)!(?=${edge}(\\d+)${edge})`, "g"), (all, slashes: string, index: string) =>
          slashes.length % 2 === 0 && written[Number(index)]!.startsWith("[") ? `${slashes}\\!` : all,
        )
        // `[name](…` would be a link, and `[name]:` can define one.
        .replace(new RegExp(`${edge}(\\d+)${edge}(?=[(:])`, "g"), (all, index: string) => (written[Number(index)]!.endsWith("]") ? `${all}\\` : all))
        .replace(new RegExp(`${edge}(\\d+)${edge}`, "g"), (_, index: string) => written[Number(index)]!)
        .replace(new RegExp(`${letter}(.)`, "gsu"), (_, character: string) => `&#${character.codePointAt(0)};`)
        .replaceAll(space, " ")
        .replaceAll(tab, "\t")
    );
  };
}

export const MarkwrightMarkdown = Markdown.extend({
  onBeforeCreate(event) {
    const { options } = this.editor;
    const { content, contentType } = options;
    // The original also reads the editor's first content, which has to wait for the changes above.
    options.contentType = undefined;
    this.parent?.(event);
    options.contentType = contentType;
    const manager = this.editor.markdown;
    if (!manager) return;
    fixManager(manager);
    if (contentType !== "markdown" || typeof content !== "string") return;
    const json = manager.parse(content);
    if (json.content?.length) options.content = json;
  },
});
