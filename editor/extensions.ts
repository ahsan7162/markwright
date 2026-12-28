// The one Tiptap extension list, shared by the editor and the fidelity tests so
// both parse and serialize Markdown exactly the same way.
import type { AnyExtension, NodeViewRenderer } from "@tiptap/core";
import type { marked } from "marked";
import { TableKit } from "@tiptap/extension-table";
import { Lists } from "./lists";
import { LinearTable } from "./table";
import Image from "@tiptap/extension-image";
import { Placeholder } from "@tiptap/extensions";
import { HighlightedCodeBlock } from "./code-highlight";
import { MdxInline, RawHtmlBlock, RawHtmlInline } from "./nodes/raw-html";
import { RawTextBlock, RawTextInline } from "./nodes/raw-text";
import { Callouts } from "./callouts";
import { drawTags } from "./components";
import { SmallMarks } from "./small-marks";
import { SoftBreaks } from "./soft-breaks";
import { createMarked, readAddress } from "./marked";
import { MarkwrightMarkdown } from "./markdown-manager";
import { FixedStarterKit } from "./starter-kit";

/** http(s), mailto, in-page anchors and relative paths; never javascript:, data:, etc. */
export function isAllowedUri(url: string): boolean {
  const trimmed = url.trim();
  if (/^(https?:|mailto:)/i.test(trimmed)) return true;
  return !/^[a-z][a-z0-9+.-]*:/i.test(trimmed); // no scheme → anchor or relative path
}

export interface ExtensionOptions {
  placeholder?: string;
  /** Visible editor only: node view for code blocks (language picker, copy, Mermaid preview). */
  codeBlockView?: NodeViewRenderer;
  /** Visible editor only: map a Markdown image src (often relative) to a URL the browser can load. */
  resolveImageSrc?: (src: string) => string;
  /** For an MDX file. It is read and written differently. */
  mdx?: boolean;
}

// Rendering-only options never change the schema, so the headless codec and the
// visible editor parse and serialize identically.
export function createExtensions(options: ExtensionOptions = {}): AnyExtension[] {
  const { codeBlockView, resolveImageSrc, mdx } = options;
  const codeBlock = codeBlockView ? HighlightedCodeBlock.extend({ addNodeView: () => codeBlockView }) : HighlightedCodeBlock;
  // The DOM shows a loadable URL, but copy/paste must carry the path written in the
  // file, or a cut-and-paste would save a short-lived preview URL into the Markdown.
  const image = Image.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        src: {
          default: null,
          parseHTML: (element: HTMLElement) => element.getAttribute("data-bbmd-src") ?? element.getAttribute("src"),
          renderHTML: (attrs: Record<string, unknown>) => {
            const src = String(attrs.src ?? "");
            return { src: resolveImageSrc ? resolveImageSrc(src) : src, "data-bbmd-src": src };
          },
        },
      };
    },
  });
  return [
    FixedStarterKit.configure({
      codeBlock: false, // replaced by HighlightedCodeBlock (./code-highlight.ts)
      underline: false, // Markdown has no underline syntax
      trailingNode: false, // an extra empty paragraph would change the saved file
      bulletList: false, // these three replaced by Lists
      orderedList: false,
      listItem: false,
      // Tiptap's default scheme allowlist (blocks javascript:, keeps tel:, ftp: …) decides which hrefs render live.
      // Only what Markdown itself takes for an address becomes a link by itself: README.md isn't one.
      link: { openOnClick: false, autolink: true, linkOnPaste: false, shouldAutoLink: (url: string) => readAddress(url)?.text === url }, // pasting: see ./paste.ts
    }),
    codeBlock.configure({ defaultLanguage: null }),
    ...Lists, // see ./lists.ts
    LinearTable.configure({ resizable: false }), // see ./table.ts; TableKit adds the rest in the same order
    TableKit.configure({ table: false }),
    image.configure({ inline: true }),
    ...SmallMarks, // see ./small-marks.ts
    resolveImageSrc ? RawHtmlBlock.configure({ imageSrc: resolveImageSrc }) : RawHtmlBlock,
    mdx ? MdxInline : RawHtmlInline,
    RawTextBlock.configure({ drawTags: mdx ? drawTags : null, ...(resolveImageSrc ? { imageSrc: resolveImageSrc } : {}) }),
    RawTextInline,
    Callouts,
    SoftBreaks, // see ./soft-breaks.ts
    Placeholder.configure({ placeholder: options.placeholder ?? "Type / for blocks" }),
    // Each editor gets its own parser. On the shared global `marked`, every editor adds its
    // tokenizers again and destroy() never removes them, so parsing slowed down with every
    // file opened. (Tiptap types the option as the global; a Marked instance has the same API.)
    MarkwrightMarkdown.configure({ marked: createMarked({ mdx }) as unknown as typeof marked, indentation: { style: "space", size: 2 }, markedOptions: { gfm: true } }),
  ];
}
