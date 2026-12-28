// The menu of the handle beside a block: copy it, delete it, or turn it into another kind.
import { isMacOS, type Editor } from "@tiptap/core";
import { NodeRange, type Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { toast } from "sonner";
import { blockStep, deleteBlock, duplicateBlock, isList } from "./blocks";
import { CALLOUT_MARKER } from "./callouts";
import { CATALOG, type CatalogItem } from "./catalog";
import { headingsOf } from "./headings";

const LIST_NAMES: Record<string, string> = { bulletList: "bullet", orderedList: "numbered", taskList: "checklist" };
const LISTS = Object.values(LIST_NAMES);

/** What the block at `pos` can turn into with nothing lost, as the insert menu names it. */
export function turnsInto(doc: PMNode, pos: number): string[] {
  const { parent, nodeAfter } = doc.resolve(pos);
  const block = nodeAfter!;
  if (block.type.name === "blockquote") return CALLOUT_MARKER.test(block.textContent) ? [] : ["text"];
  const line = isList(parent) ? block.firstChild! : block;
  if (!line.isTextblock || line.attrs.language === "mermaid") return [];
  const now = isList(parent) ? LIST_NAMES[parent.type.name] : line.type.name === "heading" ? `h${line.attrs.level}` : line.type.spec.code ? "code" : "text";
  // Code is only text: an image or `[text][name]` would be gone.
  const onlyText = line.children.every((child) => child.isText || child.type.name === "hardBreak");
  // A heading is one line. In text, a line break in the file is only a space.
  const headings = line.type.spec.code && line.textContent.includes("\n") ? [] : ["h1", "h2", "h3"];
  return ["text", ...headings, ...(isList(parent) ? [] : ["quote"]), ...LISTS, "code"].filter((id) => id !== now && (id !== "code" || onlyText));
}

function joinLines(tr: Transaction) {
  const { $from } = tr.selection;
  const text = $from.parent.textBetween(0, $from.parent.content.size, "", "\ufffc");
  for (const { 0: found, index } of [...text.matchAll(/ *\n */g)].reverse()) tr.insertText(" ", $from.start() + index, $from.start() + index + found.length);
}

export function turnInto(editor: Editor, pos: number, id: string) {
  const $pos = editor.state.doc.resolve(pos);
  const block = $pos.nodeAfter!;
  const end = pos + block.nodeSize;
  const chain = editor.chain().focus().command(({ tr }) => !!blockStep(tr));
  if (block.type.name === "blockquote") return chain.command(({ tr }) => !!tr.lift(new NodeRange(tr.doc.resolve(pos + 1), tr.doc.resolve(end - 1), 1), 0)).run();
  const item = isList($pos.parent);
  chain.setTextSelection(item ? pos + 2 + block.firstChild!.content.size : end - 1);
  if (LISTS.includes(id)) {
    if (!item) chain.setParagraph(); // not a heading in a list
    if (id === "bullet") chain.toggleBulletList();
    else if (id === "numbered") chain.toggleOrderedList();
    else chain.toggleTaskList();
    return chain.run();
  }
  // Out of all lists it is in, from the inside. What is below it in them stays a list.
  if (item) for (let depth = $pos.depth; depth > 0; depth -= 2) chain.liftListItem(depth === $pos.depth ? block.type : $pos.node(depth + 1).type);
  if (id === "code") chain.setCodeBlock();
  else if (id === "quote") chain.setBlockquote();
  else if (id === "text") chain.setParagraph();
  else chain.command(({ tr }) => (joinLines(tr), true)).setHeading({ level: Number(id.slice(1)) as 1 | 2 | 3 });
  return chain.run();
}

function copyLink({ state }: Editor, pos: number) {
  const heading = headingsOf(state.doc).find(({ at }) => at === pos);
  const written = (heading && navigator.clipboard?.writeText(`#${heading.id}`)) ?? Promise.reject(new Error("no clipboard"));
  written.then(() => toast.success(`Link copied: #${heading!.id}`), () => toast.error("Couldn't copy the link."));
}

export function blockMenu(doc: PMNode, pos: number): CatalogItem[] {
  const edit = (change: (tr: Transaction, pos: number) => void) => (editor: Editor) => editor.chain().focus().command(({ tr }) => (change(blockStep(tr), pos), true)).run();
  const inList = isList(doc.resolve(pos).parent);
  const link: CatalogItem = { id: "copy-link", label: "Copy link to heading", glyph: "#", group: "Block", aliases: [], run: (editor) => copyLink(editor, pos) };
  return [
    { id: "duplicate", label: "Duplicate", hint: isMacOS() ? "⌘D" : "Ctrl+D", glyph: "⧉", group: "Block", aliases: [], run: edit(duplicateBlock) },
    ...(doc.nodeAt(pos)?.type.name === "heading" ? [link] : []),
    { id: "delete", label: "Delete", glyph: "✕", group: "Block", aliases: [], run: edit(deleteBlock) },
    ...turnsInto(doc, pos)
      .map((id): CatalogItem => ({ ...CATALOG.find((item) => item.id === id)!, group: inList && LISTS.includes(id) ? "Turn the list into" : "Turn into", run: (editor) => turnInto(editor, pos, id) }))
      // Each group in one piece.
      .sort((a, b) => a.group.localeCompare(b.group) * (inList ? 1 : 0)),
  ];
}
