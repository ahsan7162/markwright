// Tiptap's StarterKit, with the parts that lost Markdown content fixed.
import type { AnyExtension, Attribute, JSONContent, MarkConfig, MarkdownToken, Node, NodeConfig } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Plugin } from "@tiptap/pm/state";
import { isUnderlined } from "./markdown-manager";
import { readAddress } from "./marked";
import { written } from "./written";

type WithAttributes = { parent?: () => Record<string, Attribute> };

/** Bold, italic or strikethrough, written with the characters it was read with. `mark`: those of a new one. */
const emphasis = (mark: string) =>
  ({
    addAttributes() {
      return { ...(this as WithAttributes).parent?.(), ...written };
    },
    parseMarkdown: (token, helpers) => helpers.applyMark(NAMES[mark]!, helpers.parseInline(token.tokens ?? []), { written: /^(?:\*\*?|__?|~~?)/.exec(token.raw?.slice(0, mark.length) ?? "")?.[0] ?? mark }),
    renderMarkdown(node, helpers) {
      const around = node.attrs?.written ?? mark;
      return `${around}${helpers.renderChildren(node)}${around}`;
    },
  }) satisfies Partial<MarkConfig>;
/** A link shown as its own address goes where its text says, also when that is edited. */
const addressFollowsText = new Plugin({
  appendTransaction(transactions, before, { selection, tr }) {
    if (!transactions.some((transaction) => transaction.docChanged)) return null;
    const { parent } = selection.$from;
    const linkOf = (node: typeof parent) => (node.isText ? node.marks.find((mark) => mark.type.name === "link") : undefined);
    parent.forEach((node, offset) => {
      const link = linkOf(node);
      const address = link && link.attrs.written !== "[" && readAddress(node.text!);
      if (!link || !address || address.href === link.attrs.href) return;
      if (!before.selection.$from.parent.children.some((old) => linkOf(old)?.eq(link) && readAddress(old.text!)?.href === link.attrs.href)) return;
      const from = selection.$from.start() + offset;
      tr.addMark(from, from + node.nodeSize, link.type.create({ ...link.attrs, href: address.href }));
    });
    return tr.docChanged ? tr : null;
  },
});
const NAMES: Record<string, string> = { "**": "bold", "*": "italic", "~~": "strike" };

const fixes: Record<string, Partial<NodeConfig> | Partial<MarkConfig>> = {
  paragraph: {
    // The original returns a paragraph with only an image as the bare image, without its
    // paragraph. Two of those in a row then became one paragraph with two images.
    parseMarkdown(token: MarkdownToken, helpers) {
      const tokens = token.tokens ?? [];
      if (tokens.length === 1 && tokens[0]!.type === "image") return helpers.createNode("paragraph", undefined, helpers.parseInline(tokens));
      return this.parent!(token, helpers);
    },
  } satisfies Partial<NodeConfig>,
  hardBreak: {
    // Written the way it was read: as a `\\` at the end of the line, or as two spaces.
    addAttributes: () => ({
      backslash: {
        default: false,
        parseHTML: (element: HTMLElement) => element.hasAttribute("data-bbmd-backslash"),
        renderHTML: (attrs: Record<string, unknown>) => (attrs.backslash ? { "data-bbmd-backslash": "" } : {}),
      },
    }),
    parseMarkdown: (token: MarkdownToken) => ({ type: "hardBreak", attrs: { backslash: token.raw?.startsWith("\\") ?? false } }),
    renderMarkdown: (node: JSONContent) => (node.attrs?.backslash ? "\\\n" : "  \n"),
  } satisfies Partial<NodeConfig>,
  bold: emphasis("**"),
  italic: emphasis("*"),
  strike: emphasis("~~"),
  link: {
    addAttributes() {
      return { ...(this as WithAttributes).parent?.(), ...written };
    },
    parseMarkdown: (token, helpers) =>
      helpers.applyMark("link", helpers.parseInline(token.tokens ?? []), { href: token.href, title: token.title || null, written: /^[<[]/.exec(token.raw ?? "")?.[0] ?? "bare" }),
    addProseMirrorPlugins() {
      return [...(this.parent?.() ?? []), addressFollowsText];
    },
  } satisfies Partial<MarkConfig>,
  heading: {
    addAttributes() {
      return { ...(this as WithAttributes).parent?.(), ...written };
    },
    parseMarkdown(token: MarkdownToken, helpers) {
      const node = this.parent!(token, helpers) as JSONContent;
      const line = /\n {0,3}(=+|-+)[ \t]*\n*$/.exec(token.raw ?? "")?.[1];
      return node.type === "heading" ? { ...node, attrs: { ...node.attrs, written: line ?? "#" } } : node;
    },
    renderMarkdown(node, helpers) {
      const text = helpers.renderChildren(node.content ?? []);
      const level = Number(node.attrs?.level ?? 1);
      if (isUnderlined(node)) return `${text}\n${(level === 1 ? "=" : "-").repeat(node.attrs?.written?.replace("#", "").length || 3)}`;
      // `# C #` is the heading "C": Markdown takes closing #s away.
      return `${"#".repeat(level)} ${text.replace(/(^|[ \t])(#+[ \t]*)$/, "$1\\$2")}`.trimEnd();
    },
  } satisfies Partial<NodeConfig>,
  code: {
    // The original allows no other mark on inline code. The page then can't show the link
    // of [`code`](url), and typing anywhere in its line dropped the link from the file.
    excludes: "code",
    // The last mark is written innermost: `code` takes the text between its backticks as is.
    priority: 1,
  } satisfies Partial<MarkConfig>,
};

export const FixedStarterKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension): AnyExtension => {
      const fix = fixes[extension.name];
      return fix ? (extension as Node).extend(fix as Partial<NodeConfig>) : extension;
    });
  },
});
