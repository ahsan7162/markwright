// How many words the document or the selected text has, and how long they take to read.
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, type EditorState } from "@tiptap/pm/state";
import { entityCharacter } from "./nodes/raw-text";

/** shortcut: one speed for every language. A Chinese or Japanese sign takes less time than a word; give those their own when someone writes in them. */
const WORDS_A_MINUTE = 200;

/** What stands between two spaces or dashes. Chinese and Japanese have no spaces: each sign is one, as in Word. */
const RUN = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]|[^\s—–…\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]+/gu;
const wordsIn = (text: string) => (text.match(RUN) ?? []).filter((run) => /[\p{L}\p{N}]/u.test(run)).length;

/** The text of a node without any inside. Of what is kept as its source, without the tags and where links go. */
function textOf(node: PMNode): string {
  if (node.isText) return node.text!;
  const { raw, kind } = node.attrs as { raw?: string; kind?: string };
  if (!raw) return " "; // a line break or an image
  if (kind === "entity") return entityCharacter(raw);
  if (kind === "definition") return "";
  return raw.replace(/<[^<>]*>/g, (tag) => (node.isInline && !/^<br\b/i.test(tag) ? "" : " ")).replace(/\](?:\([^()\n]*\)|\[[^[\]\n]*\])|\[\^[^[\]\n]*\]:?/g, " ");
}

/** A node never changes, so after an edit only what is new is counted. */
const counted = new WeakMap<PMNode, number>();
function wordsOf(node: PMNode): number {
  let words = counted.get(node);
  if (words === undefined) {
    if (node.attrs.language === "mermaid") words = 0; // a picture
    else if (node.isTextblock) words = wordsIn(node.children.map(textOf).join(""));
    else words = node.isLeaf ? wordsIn(textOf(node)) : node.children.reduce((sum, child) => sum + wordsOf(child), 0);
    counted.set(node, words);
  }
  return words;
}

function wordsBetween(doc: PMNode, from: number, to: number): number {
  let words = 0;
  doc.nodesBetween(from, to, (node, pos) => {
    const [start, end] = [from - pos - 1, to - pos - 1]; // in its content
    if (start > 0 || end < node.content.size) {
      if (!node.isTextblock) return true;
      words += wordsOf(node.cut(Math.max(0, start), Math.min(node.content.size, end)));
    } else words += wordsOf(node);
    return false;
  });
  return words;
}

/** Such as "1,234 words · 6 min", or "35 selected · < 1 min". Empty without a word. */
export function wordCount({ doc, selection }: EditorState): string {
  // A file that starts with HTML opens with that block selected.
  const selected = selection.empty || selection instanceof NodeSelection ? 0 : selection.ranges.reduce((sum, { $from, $to }) => sum + wordsBetween(doc, $from.pos, $to.pos), 0);
  const words = selected || wordsOf(doc);
  const minutes = Math.round(words / WORDS_A_MINUTE);
  return words ? `${words.toLocaleString("en")} ${selected ? "selected" : words === 1 ? "word" : "words"} · ${minutes || "< 1"} min` : "";
}
