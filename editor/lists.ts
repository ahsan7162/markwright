// Lists, read the way marked (and GitHub) reads them.
//
// @tiptap/extension-list has its own tokenizers for ordered lists and checklists, and
// @tiptap/markdown reads mixed lists once more by itself. They lost content: a code block
// indented one space too far, blocks after a nested list, the "No." of a paragraph that
// starts with "No. When you…" (it became a numbered list), the `###` of `- ### Title`.
// marked reads lists right already. This turns its list tokens into nodes, and writes them
// back with the bullets and blank lines they had.
import type { Attribute, JSONContent, MarkdownParseHelpers, MarkdownRendererHelpers, MarkdownToken, NodeConfig, RenderContext } from "@tiptap/core";
import { BulletList, ListItem, OrderedList, TaskList } from "@tiptap/extension-list";
import { isUnderlined } from "./markdown-manager";
import { QuietTaskItem } from "./task-item";
import { fileAttribute } from "./written";

interface ItemToken extends MarkdownToken {
  task?: boolean;
  checked?: boolean;
}

/** A checklist item with nothing after its box. marked takes it for the text "[ ]". */
const EMPTY_TASK = /^\s*\[([ xX])\]\s*$/;
const LIST_MARKER = /^( *)(?:([-+*])|\d+([.)]))([ \t]*)/;
const LISTS = new Set(["bulletList", "orderedList", "taskList"]);

const isParagraph = (token: MarkdownToken | undefined) => token?.type === "paragraph" || token?.type === "text";

function readItem(item: ItemToken, ordered: boolean, helpers: MarkdownParseHelpers): JSONContent {
  // marked calls the paragraphs of a list without blank lines `text`.
  let tokens = (item.tokens ?? []).map((token) => (token.type === "text" && token.tokens ? { ...token, type: "paragraph" } : token));
  const emptyTask = !ordered && !item.task && isParagraph(tokens[0]) ? EMPTY_TASK.exec(tokens[0]!.text ?? "") : null;
  if (emptyTask) tokens = tokens.slice(1);
  else if (item.task) {
    // The box is a token of its own, before the first paragraph or first inside it.
    const box = tokens[0]?.type === "checkbox" ? tokens.shift() : tokens[0]?.tokens?.[0];
    if (isParagraph(tokens[0])) {
      const inline = tokens[0]!.tokens!.filter((token) => token !== box);
      // GitHub shows a box in a numbered list too. There is no such item here: it stays text.
      const kept = ordered && box ? [{ type: "text", raw: box.raw, text: box.raw }, ...inline] : inline;
      tokens[0] = { ...tokens[0]!, tokens: kept };
    }
  }
  const task = !ordered && (item.task || emptyTask);
  const content = (helpers.parseBlockChildren ?? helpers.parseChildren)(tokens);
  const first = content[0]?.type;
  if (first !== "paragraph" && !(first === "heading" && !task)) content.unshift({ type: "paragraph", content: [] });
  return task ? { type: "taskItem", attrs: { checked: item.checked ?? emptyTask?.[1] !== " " }, content } : { type: "listItem", content };
}

/** One marked list is one list here, except that checklist items and others don't mix in one. */
function readList(token: MarkdownToken, helpers: MarkdownParseHelpers): JSONContent[] {
  const [, indent, bullet, number, space] = LIST_MARKER.exec((token.raw ?? "").replace(/^\n+/, "")) ?? [];
  // A tab goes on as far as three spaces do. Five spaces are one, and code.
  const gap = space === "\t" ? 3 : space && /^ {2,4}$/.test(space) ? space.length : 1;
  const lists: JSONContent[] = [];
  for (const item of (token.items ?? []).map((each) => readItem(each, Boolean(token.ordered), helpers))) {
    const type = token.ordered ? "orderedList" : item.type === "taskItem" ? "taskList" : "bulletList";
    const last = lists[lists.length - 1];
    if (last?.type === type) last.content!.push(item);
    else {
      const attrs = { loose: Boolean(token.loose), marker: bullet ?? number, gap, indent: indent?.length ?? 0, ...(token.ordered ? { start: token.start } : {}) };
      lists.push({ type, attrs, content: [item] });
    }
  }
  return lists;
}

const indented = (text: string, by: string) => text.replace(/\n(?=[^\n])/g, `\n${by}`);
const isEmptyParagraph = (node: JSONContent | undefined) => node?.type === "paragraph" && !node.content?.length;

/** What goes between two blocks of an item: a new line where Markdown allows it, else a blank line. */
function gap(before: JSONContent, after: JSONContent, loose: boolean): string {
  const interrupts = LISTS.has(after.type!)
    ? LISTS.has(before.type!) || (after.attrs?.start ?? 1) === 1 // only a list from 1 can follow a line of text
    : !loose && (["codeBlock", "blockquote"].includes(after.type!) || ["math", "footnote"].includes(after.attrs?.kind) || (after.type === "heading" && !isUnderlined(after)));
  return interrupts && (LISTS.has(before.type!) ? LISTS.has(after.type!) : ["paragraph", "heading", "codeBlock"].includes(before.type!)) ? "\n" : "\n\n";
}

/**
 * An item, with its blocks lined up under its text. `width` is where that text starts:
 * after the bullet or number, before a checkbox.
 */
function writeItem(node: JSONContent, prefix: string, width: number, h: MarkdownRendererHelpers, ctx: RenderContext): string {
  const by = " ".repeat(width);
  const blocks = node.content ?? [];
  const loose = Boolean(ctx.meta?.parentAttrs?.loose);
  const write = (index: number) => h.renderChild?.(blocks[index]!, index) ?? h.renderChildren([blocks[index]!]);
  let out = prefix;
  let at = 0;
  if (isEmptyParagraph(blocks[0])) {
    const next = blocks[1];
    // Below a line of text, a bullet with nothing after it is read as a heading's underline.
    if (next?.type === "paragraph" || (!next && ctx.level > 1)) out += "&nbsp;";
    // `- - nested`, `- > quote`: the first block can start right after the bullet.
    else if (next && width === prefix.length && next.type !== "horizontalRule") at = 1;
  }
  for (let index = at; index < blocks.length; index += 1) {
    if (index > at) out += isEmptyParagraph(blocks[index - 1]) && index === 1 && blocks[index]!.type !== "paragraph" ? "\n" : gap(blocks[index - 1]!, blocks[index]!, loose);
    out += index > at ? indented(`\n${write(index)}`, by).slice(1) : indented(write(index), by);
  }
  // marked reads `- ` with a space and nothing else as text, unless it's below another item.
  return ctx.index === 0 && out === prefix && width === prefix.length ? out.trimEnd() : out;
}

const list = {
  addAttributes() {
    const { type: _letters, ...attributes } = (this.parent?.() ?? {}) as Record<string, Attribute>; // `a.` and `i.` lists aren't Markdown
    // `gap`: the spaces after the bullet. `indent`: those before it, from where the text around the list starts.
    return { ...attributes, marker: fileAttribute("marker"), loose: fileAttribute("loose", false), gap: fileAttribute("gap"), indent: fileAttribute("indent") };
  },
  markdownTokenizer: null as unknown as undefined, // marked's own; `undefined` would mean the original's
  parseMarkdown: (token, helpers) => readList(token, helpers),
  renderMarkdown(node, h) {
    const by = " ".repeat(node.attrs?.indent ?? 0);
    return by + indented(h.renderChildren(node.content ?? [], node.attrs?.loose ? "\n\n" : "\n"), by);
  },
} as Partial<NodeConfig>;

const MarkdownBulletList = BulletList.extend(list);
const MarkdownOrderedList = OrderedList.extend(list);
const MarkdownTaskList = TaskList.extend(list);

const MarkdownListItem = ListItem.extend({
  content: "(paragraph | heading) block*",
  renderMarkdown(node, h, ctx) {
    const attrs = ctx.meta?.parentAttrs;
    const bullet = ctx.parentType === "orderedList" ? `${(attrs?.start ?? 1) + ctx.index}${attrs?.marker ?? "."}` : (attrs?.marker ?? "-");
    const marker = bullet + " ".repeat(attrs?.gap ?? 1);
    return writeItem(node, marker, marker.length, h, ctx);
  },
});

const MarkdownTaskItem = QuietTaskItem.extend({
  renderMarkdown(node, h, ctx) {
    const attrs = ctx.meta?.parentAttrs;
    const marker = (attrs?.marker ?? "-") + " ".repeat(attrs?.gap ?? 1);
    return writeItem(node, `${marker}[${node.attrs?.checked ? "x" : " "}] `, marker.length, h, ctx);
  },
});

export const Lists = [MarkdownBulletList, MarkdownOrderedList, MarkdownListItem, MarkdownTaskList, MarkdownTaskItem.configure({ nested: true })];
