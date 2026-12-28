// Markdown the editor has no node for is kept as its source text: shown as written, not
// editable, and written back byte for byte. (Raw HTML has nodes of its own in ./raw-html.ts.)
import { mergeAttributes, Node, type Attributes, type MarkdownToken } from "@tiptap/core";
import type { drawTags } from "../components";
import { shownText } from "../shown-text";

export type RawKind =
  /** `&nbsp;`, `&mdash;`, `&#169;`, `\$`: shown as the character it stands for. */
  | "entity"
  /** `[text][name]`, `[name][]`, `[name]` or an image written so (../marked.ts reads it). */
  | "reference"
  /** `[name]: https://…`, the line that says where `name` goes (../marked.ts reads it). */
  | "definition"
  /** `[^name]: …`, the text of a footnote (../marked.ts reads it). Its `[^name]` is a "reference". */
  | "footnote"
  /** Lines between `$$` and `$$` (../marked.ts reads them). */
  | "math"
  /** In MDX, lines with only tags, such as `<Note>` (../mdx.ts finds them). */
  | "tag"
  /** In MDX, `import` and `export` lines, and `{…}` on a line of its own. */
  | "code"
  /** Any other block that the editor would change by writing it back (fidelity/document.ts finds them). */
  | "source";

/** A character written as `&name;` or `&#number;`, or a `$` that must not start a formula. */
const ENTITY = /^(?:\\\$(?!\$)|&(?:[A-Za-z][A-Za-z0-9]{1,31}|#\d{1,7}|#[xX][\dA-Fa-f]{1,6});)/;

/**
 * A letter or digit beside bold or italic that starts or ends with punctuation: in
 * `x**#1**` Markdown doesn't read the `**`, in `&#120;**#1**` it does. The writer
 * (../markdown-manager.ts) writes it so, and here it is that letter again.
 */
const EDGE_LETTER = /^&#(\d{2,7});/;
const LETTER = /^[^\s\p{P}\p{S}\p{C}]$/u;
function edgeLetter(src: string, before: MarkdownToken | undefined): { raw: string; text: string } | null {
  const match = EDGE_LETTER.exec(src);
  if (!match || Number(match[1]) > 0x10ffff) return null;
  const text = String.fromCodePoint(Number(match[1]));
  const beside = /^[*~[]/.test(src.slice(match[0].length)) || ["strong", "em", "del", "link"].includes(before?.type ?? "");
  return beside && LETTER.test(text) ? { raw: match[0], text } : null;
}

/** The character an entity stands for. The browser knows the 2,000 names. */
export function entityCharacter(raw: string): string {
  if (raw.startsWith("\\")) return raw.slice(1);
  if (typeof document === "undefined") return raw;
  const area = document.createElement("textarea");
  area.innerHTML = raw; // only ever text that ENTITY matched
  return area.value;
}

const attributes: Attributes = {
  raw: {
    default: "",
    parseHTML: (element: HTMLElement) => element.getAttribute("data-bbmd-raw") ?? "",
    renderHTML: (attrs) => ({ "data-bbmd-raw": attrs.raw }),
  },
  kind: {
    default: "",
    parseHTML: (element: HTMLElement) => element.getAttribute("data-bbmd-kind") ?? "",
    renderHTML: (attrs) => ({ "data-bbmd-kind": attrs.kind }),
  },
};

export const RawTextBlock = Node.create<{ drawTags: typeof drawTags | null; imageSrc(src: string): string }>({
  name: "rawTextBlock",
  addOptions: () => ({ drawTags: null, imageSrc: (src) => src }),
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes: () => attributes,
  parseHTML: () => [{ tag: "div[data-bbmd-raw]" }, { tag: "pre[data-bbmd-raw]", priority: 60 }], // before the code block's `pre`
  renderHTML({ node, HTMLAttributes }) {
    const { raw, kind } = node.attrs as { raw: string; kind: RawKind };
    if (kind === "tag" && this.options.drawTags) return this.options.drawTags(raw, mergeAttributes(HTMLAttributes, { class: "bbmd-raw-text" }), this.options.imageSrc);
    return ["pre", mergeAttributes(HTMLAttributes, { class: `bbmd-raw-text bbmd-raw-${kind}`, title: kind === "source" || kind === "code" ? "Kept as written. Edit it in the source view." : "Click to edit" }), shownText(kind, raw)];
  },
  renderText: ({ node }) => String(node.attrs.raw),
  markdownTokenName: "rawTextBlock",
  // `text` and not `raw`: Tiptap cuts lines that look empty from the end of that.
  parseMarkdown: (token, helpers) => helpers.createNode("rawTextBlock", { raw: String(token.text ?? "").replace(/\n+$/, ""), kind: token.kind }),
  renderMarkdown: (node) => String(node.attrs?.raw ?? ""),
});

export const RawTextInline = Node.create({
  name: "rawTextInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => attributes,
  parseHTML: () => [{ tag: "span[data-bbmd-raw]" }],
  renderHTML({ node, HTMLAttributes }) {
    const { raw, kind } = node.attrs as { raw: string; kind: RawKind };
    return ["span", mergeAttributes(HTMLAttributes, { class: `bbmd-raw-text bbmd-raw-${kind}`, title: raw }), kind === "entity" ? entityCharacter(raw) : shownText(kind, raw)];
  },
  renderText: ({ node }) => String(node.attrs.raw),
  markdownTokenName: "rawTextInline",
  markdownTokenizer: {
    name: "rawTextInline",
    level: "inline",
    start: (src: string) => src.search(/&|\\\$/),
    tokenize: (src: string, tokens: MarkdownToken[]) => {
      const letter = edgeLetter(src, tokens[tokens.length - 1]);
      if (letter) return { type: "escape", ...letter }; // an "escape" token's text is taken as it is
      const match = ENTITY.exec(src);
      return match ? { type: "rawTextInline", raw: match[0], text: match[0], kind: "entity" satisfies RawKind } : undefined;
    },
  },
  parseMarkdown: (token, helpers) => helpers.createNode("rawTextInline", { raw: String(token.raw ?? ""), kind: token.kind }),
  renderMarkdown: (node) => String(node.attrs?.raw ?? ""),
});
