// Markdown the editor has no node for is kept as its source text: shown as written, not
// editable, and written back byte for byte. (Raw HTML has nodes of its own in ./raw-html.ts.)
import { mergeAttributes, Node, type Attributes } from "@tiptap/core";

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
  /** Any other block that the editor would change by writing it back (fidelity/document.ts finds them). */
  | "source";

/** A character written as `&name;` or `&#number;`, or a `$` that must not start a formula. */
const ENTITY = /^(?:\\\$(?!\$)|&(?:[A-Za-z][A-Za-z0-9]{1,31}|#\d{1,7}|#[xX][\dA-Fa-f]{1,6});)/;

/** The character an entity stands for. The browser knows the 2,000 names. */
function entityCharacter(raw: string): string {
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

export const RawTextBlock = Node.create({
  name: "rawTextBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes: () => attributes,
  parseHTML: () => [{ tag: "pre[data-bbmd-raw]", priority: 60 }], // before the code block's `pre`
  renderHTML({ node, HTMLAttributes }) {
    const { raw, kind } = node.attrs as { raw: string; kind: RawKind };
    return ["pre", mergeAttributes(HTMLAttributes, { class: `bbmd-raw-text bbmd-raw-${kind}`, title: "Kept as written. Edit it in the source view." }), raw];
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
    return ["span", mergeAttributes(HTMLAttributes, { class: `bbmd-raw-text bbmd-raw-${kind}`, title: raw }), kind === "entity" ? entityCharacter(raw) : raw];
  },
  renderText: ({ node }) => String(node.attrs.raw),
  markdownTokenName: "rawTextInline",
  markdownTokenizer: {
    name: "rawTextInline",
    level: "inline",
    start: (src: string) => src.search(/&|\\\$/),
    tokenize: (src: string) => {
      const match = ENTITY.exec(src);
      return match ? { type: "rawTextInline", raw: match[0], text: match[0], kind: "entity" satisfies RawKind } : undefined;
    },
  },
  parseMarkdown: (token, helpers) => helpers.createNode("rawTextInline", { raw: String(token.raw ?? ""), kind: token.kind }),
  renderMarkdown: (node) => String(node.attrs?.raw ?? ""),
});
