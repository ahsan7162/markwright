// Highlighted text, keys, and small text above or below the line. Obsidian and others write the first as
// `==…==`. For the rest Markdown has only the HTML tags, which GitHub shows. Each mark is named after its tag.
//
// ./markdown-manager.ts reads the tags: a pair becomes a mark only when it is written back as it was.
import { Mark, markInputRule, markPasteRule, type MarkConfig } from "@tiptap/core";
import { onlyInText } from "./starter-kit";
import { written } from "./written";

const tagMark = (tag: string, priority: number, more: Partial<MarkConfig> = {}) =>
  Mark.create({
    name: tag,
    priority, // which one is written around the other: `<sub>[a](b.md)</sub>`, but `**<kbd>K</kbd>**`
    exitable: true,
    parseHTML: () => [{ tag }],
    renderHTML: ({ HTMLAttributes }) => [tag, HTMLAttributes, 0],
    renderMarkdown: (node, helpers) => `<${tag}>${helpers.renderChildren(node)}</${tag}>`,
    ...more,
  });

// Not in `a==b && c==d`: no letter, digit or `=` right outside, and no space or `=` right inside.
export const HIGHLIGHT = /^==(?![\s=])((?:\\[^]|(`+)[^`]+\2(?!`)|=(?!=)|[^\\=`])+)(?<!\s)==(?![\w=])/;
const TYPED = "(?<![\\w=])==((?![\\s=])(?:[^=]|=(?!=))+(?<![\\s=]))==";

export const SmallMarks = [
  tagMark("mark", 1003, {
    addAttributes: () => written, // `==`, or `<mark>` where that can't be read
    markdownTokenName: "highlight",
    markdownTokenizer: {
      name: "highlight",
      level: "inline",
      start: (src) => src.indexOf("=="),
      tokenize(src, tokens, lexer) {
        const match = src.startsWith("==") && !/[\w=]$/.test(tokens.at(-1)?.raw ?? "") ? HIGHLIGHT.exec(src) : null;
        return match ? { type: "highlight", raw: match[0], tokens: lexer.inlineTokens(match[1]!) } : undefined;
      },
    },
    parseMarkdown: (token, helpers) => helpers.applyMark("mark", helpers.parseInline(token.tokens ?? []), { written: "==" }),
    renderMarkdown(node, helpers) {
      const text = helpers.renderChildren(node);
      return node.attrs?.written === "<mark>" ? `<mark>${text}</mark>` : `==${text}==`;
    },
    addKeyboardShortcuts() {
      return { "Mod-Shift-h": () => this.editor.commands.toggleMark("mark") };
    },
    addInputRules() {
      return [markInputRule({ find: new RegExp(`${TYPED}$`), type: this.type })];
    },
    addPasteRules() {
      return [markPasteRule({ find: new RegExp(`${TYPED}(?![\\w=])`, "g"), type: this.type })];
    },
  }).extend(onlyInText as Partial<MarkConfig>),
  tagMark("sup", 1002),
  tagMark("sub", 1001),
  tagMark("kbd", 50),
];
