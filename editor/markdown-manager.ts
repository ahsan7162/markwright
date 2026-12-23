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

type Mark = NonNullable<JSONContent["marks"]>[number];

/** The manager's own methods this wraps. They are private in its types only. */
interface ManagerInternals {
  codeTypes: Set<string>;
  encodeTextForMarkdown(text: string, node: JSONContent, parentNode?: JSONContent): string;
  isEmptyOutput(markdown: string): boolean;
  applyMarkToContent(markType: string, content: JSONContent[], attrs?: Mark["attrs"]): JSONContent[];
  parseListToken(token: MarkdownToken): JSONContent | JSONContent[] | null;
  parseTokenWithHandlers(token: MarkdownToken): JSONContent | JSONContent[] | null;
  renderNodesWithMarkBoundaries(nodes: JSONContent[], parentNode?: JSONContent, separator?: string, level?: number): string;
}

/**
 * What Markdown can read as the start of something. Escaping too much is fine: an escape
 * that isn't needed is dropped again before saving (removeNeedlessEscapes).
 */
const SPECIAL = /[\\`*_[\]~]|<(?=[A-Za-z/!?])|&(?=#?[A-Za-z0-9]+;)/g;

const hasMark = (node: JSONContent | undefined, mark: Mark) =>
  node?.marks?.some((other) => other.type === mark.type && JSON.stringify(other.attrs ?? null) === JSON.stringify(mark.attrs ?? null)) ?? false;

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

/** A character no text in `nodes` has, from Unicode's private-use area. */
function unusedCharacter(nodes: JSONContent[]): string {
  let code = 0xf8ff;
  while (nodes.some((node) => node.text?.includes(String.fromCharCode(code)))) code -= 1;
  return String.fromCharCode(code);
}

function fixManager(manager: MarkdownManager): void {
  const internals = manager as unknown as ManagerInternals;

  internals.encodeTextForMarkdown = (text, node, parentNode) => {
    const isCode = internals.codeTypes.has(parentNode?.type ?? "") || node.marks?.some((mark) => internals.codeTypes.has(mark.type));
    return isCode ? text : text.replace(SPECIAL, "\\$&");
  };

  // To the original, a document that is only `&nbsp;` is empty.
  internals.isEmptyOutput = (markdown) => markdown.trim() === "";

  // The original takes lists that mix checklist items and others apart by itself. ./lists.ts does.
  internals.parseListToken = (token) => internals.parseTokenWithHandlers(token);

  internals.applyMarkToContent = (type, content, attrs) =>
    content.map((node) =>
      node.content
        ? { ...node, content: internals.applyMarkToContent(type, node.content, attrs) }
        : { ...node, marks: [...(node.marks ?? []), attrs ? { type, attrs } : { type }] },
    );

  // The original opens and closes marks only at text. So each marked node that isn't text
  // goes in as a stand-in text with the same marks, and its own Markdown replaces that.
  const render = internals.renderNodesWithMarkBoundaries.bind(manager);
  internals.renderNodesWithMarkBoundaries = (nodes, parentNode, separator = "", level = 0) => {
    if (!nodes.some((node) => node.type !== "text" && node.marks?.length)) return render(nodes, parentNode, separator, level);
    const edge = unusedCharacter(nodes);
    const written: string[] = [];
    const standIns = nodes.map((node, at): JSONContent => {
      if (node.type === "text" || !node.marks?.length) return node;
      const marks = writableMarks(nodes, at);
      if (marks.length === 0) return { ...node, marks: undefined };
      written.push(manager.renderNodeToMarkdown(node, parentNode, at, level));
      return { type: "text", text: `${edge}${written.length - 1}${edge}`, marks };
    });
    return (
      render(standIns, parentNode, separator, level)
        // A "!" right before a piece that starts with "[" would make it an image.
        .replace(new RegExp(`(\\\\*)!(?=${edge}(\\d+)${edge})`, "g"), (all, slashes: string, index: string) =>
          slashes.length % 2 === 0 && written[Number(index)]!.startsWith("[") ? `${slashes}\\!` : all,
        )
        .replace(new RegExp(`${edge}(\\d+)${edge}`, "g"), (_, index: string) => written[Number(index)]!)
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
