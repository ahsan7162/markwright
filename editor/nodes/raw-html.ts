// Raw HTML found in a Markdown file is kept as an opaque atom: a block is shown as it looks,
// tags in a line as source. It is never executed, and written back byte-for-byte. @tiptap/markdown
// would otherwise run it through the schema's parseHTML rules, which drops
// anything the schema has no node for (`<p align>`, `<img width>`, comments).
import { mergeAttributes, Node } from "@tiptap/core";
import { sealedPage } from "../html";
import { readMdxInline } from "../mdx";

// Inline tags and comments. A tag name must be followed by whitespace, `/` or
// `>`, so autolinks such as <https://x.dev> and <a@b.dev> are left to marked.
const INLINE_HTML =
  /^(?:<!--[\s\S]*?-->|<\/[A-Za-z][A-Za-z0-9-]*\s*>|<[A-Za-z][A-Za-z0-9-]*(?:\s+[^<>]*?)?\s*\/?>)/;

function rawAttr(attribute: string) {
  return {
    default: "",
    parseHTML: (element: HTMLElement) => element.getAttribute(attribute) ?? "",
    renderHTML: (attrs: Record<string, unknown>) => ({ [attribute]: attrs.raw }),
  };
}

export const RawHtmlBlock = Node.create<{ imageSrc: (src: string) => string }>({
  name: "rawHtmlBlock",
  addOptions: () => ({ imageSrc: (src: string) => src }),
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return { raw: rawAttr("data-bbmd-raw-html") };
  },
  parseHTML() {
    return [{ tag: "pre[data-bbmd-raw-html]", priority: 60 }]; // before the code block's `pre`
  },
  renderHTML({ node, HTMLAttributes }) {
    return ["pre", mergeAttributes(HTMLAttributes, { class: "bbmd-raw-html" }), String(node.attrs.raw)];
  },
  // How it looks, in a frame that runs nothing (../html.ts), and its source when asked for. Only the source when there is nothing to see.
  addNodeView() {
    return ({ node, HTMLAttributes }) => {
      const raw = String(node.attrs.raw);
      const dom = document.createElement("div");
      dom.className = "bbmd-html";
      const source = document.createElement("pre");
      for (const [name, value] of Object.entries(mergeAttributes(HTMLAttributes, { class: "bbmd-raw-html" }))) source.setAttribute(name, String(value));
      source.textContent = raw;
      const page = sealedPage(raw, this.options.imageSrc);
      if (page === null) {
        dom.append(source);
        return { dom };
      }
      const frame = document.createElement("iframe");
      // Without "allow-scripts" nothing in it runs. The same origin only lets the editor read how tall it is.
      frame.setAttribute("sandbox", "allow-same-origin");
      frame.title = "HTML";
      frame.tabIndex = -1;
      frame.referrerPolicy = "no-referrer";
      frame.loading = "lazy";
      frame.srcdoc = page;
      const fit = () => {
        const height = frame.contentDocument?.documentElement?.offsetHeight;
        if (height) frame.style.height = `${height}px`;
      };
      frame.onload = fit;
      const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
      sizes?.observe(frame);
      const button = document.createElement("button");
      button.type = "button";
      button.title = "Scripts, links and anything from the internet stay off here";
      const show = (code: boolean) => {
        source.hidden = !code;
        button.textContent = code ? "Hide code" : "Show code";
        button.setAttribute("aria-expanded", String(code));
      };
      button.onmousedown = (event) => event.preventDefault();
      button.onclick = () => show(source.hidden);
      show(false);
      dom.append(frame, button, source);
      return { dom, ignoreMutation: () => true, stopEvent: (event) => event.target === button, destroy: () => sizes?.disconnect() };
    };
  },
  markdownTokenName: "html",
  parseMarkdown: (token, helpers) => {
    if (!token.block) return []; // declines: inline html is claimed by RawHtmlInline's tokenizer
    const raw = String(token.raw ?? token.text ?? "").replace(/\n+$/, "");
    return raw.trim() ? helpers.createNode("rawHtmlBlock", { raw }) : [];
  },
  renderMarkdown: (node) => String(node.attrs?.raw ?? ""),
});

export const RawHtmlInline = Node.create({
  name: "rawHtmlInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { raw: rawAttr("data-bbmd-raw-html-inline") };
  },
  parseHTML() {
    return [{ tag: "code[data-bbmd-raw-html-inline]", priority: 60 }]; // before inline code's `code`
  },
  renderHTML({ node, HTMLAttributes }) {
    return ["code", mergeAttributes(HTMLAttributes, { class: "bbmd-raw-html-inline" }), String(node.attrs.raw)];
  },
  markdownTokenName: "rawHtmlInline",
  markdownTokenizer: {
    name: "rawHtmlInline",
    level: "inline",
    start: (src: string) => src.indexOf("<"),
    tokenize: (src: string) => {
      const match = INLINE_HTML.exec(src);
      return match ? { type: "rawHtmlInline", raw: match[0], text: match[0] } : undefined;
    },
  },
  parseMarkdown: (token, helpers) => helpers.createNode("rawHtmlInline", { raw: String(token.raw ?? "") }),
  renderMarkdown: (node) => String(node.attrs?.raw ?? ""),
});

/** For MDX: with tags that have code in them, and `{expressions}`. */
export const MdxInline = RawHtmlInline.extend({
  markdownTokenizer: {
    name: "rawHtmlInline",
    level: "inline",
    start: (src: string) => src.search(/[<{]/),
    tokenize: (src: string) => {
      const raw = readMdxInline(src);
      return raw ? { type: "rawHtmlInline", raw, text: raw } : undefined;
    },
  },
});
