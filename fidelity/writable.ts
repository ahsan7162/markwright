// Line breaks and bold spaces the editor can hold but Markdown can't, changed to ones it can. Shift+Enter
// at the end of a paragraph, twice in a row, or in a table cell has no Markdown form of its
// own: the save then failed its read-back check, and the whole file was rewritten.
import { isHtmlPicture } from "../editor/marked";
import { mdxSchemas } from "../editor/mdx";
import { Fragment, type Mark, type Node as PMNode } from "@tiptap/pm/model";
import { sameMarks } from "./style";

const isBreak = (node: PMNode | undefined) => node?.type.name === "hardBreak";
const isPlain = (node: PMNode | undefined) => node?.isText === true && !node.marks.some((mark) => mark.type.name === "code");
const isBlank = (node: PMNode | undefined) => isPlain(node) && /^[ \t]*$/.test(node!.text!);

/** A level 1 or 2 heading can hold several lines: the ones above a row of `===` or `---`. */
export const MAX_MULTILINE_HEADING = 2;

/** Text without the spaces a line break beside it swallows. Null when nothing is left. */
function trimmed(node: PMNode, afterBreak: boolean, beforeBreak: boolean): PMNode | null {
  if (!isPlain(node)) return node;
  const text = node.text!.replace(afterBreak ? /^[ \t]+/ : "", "").replace(beforeBreak ? /[ \t]+$/ : "", "");
  return text === node.text ? node : text ? node.type.schema.text(text, node.marks) : null;
}

/** The inline content of a text block. `oneLine`: a line break has to be written as `<br>`. */
function writableInline(nodes: readonly PMNode[], oneLine: boolean): PMNode[] {
  let end = nodes.length;
  // A line break with nothing after it isn't shown, and Markdown can't write it.
  while (end > 0 && (isBreak(nodes[end - 1]) || isBlank(nodes[end - 1]))) end -= 1;
  if (!nodes.slice(end).some(isBreak)) end = nodes.length;

  const out: PMNode[] = [];
  for (let i = 0; i < end; i += 1) {
    const node = nodes[i]!;
    if (!isBreak(node)) {
      let kept = trimmed(node, isBreak(nodes[i - 1]), isBreak(nodes[i + 1]) && i + 1 < end);
      if (kept && oneLine && isPlain(kept) && kept.text!.includes("\n")) kept = node.type.schema.text(kept.text!.replace(/[ \t]*\n[ \t]*/g, " "), kept.marks);
      if (kept) out.push(kept);
      continue;
    }
    // Bold and the like go on over a line break only when they do on both sides.
    const marks = node.marks.filter((mark) => mark.isInSet(nodes[i - 1]?.marks ?? []) && mark.isInSet(nodes[i + 1]?.marks ?? []));
    if (oneLine) out.push(node.type.schema.nodes.rawHtmlInline!.create({ raw: mdxSchemas.has(node.type.schema) ? "<br />" : "<br>" }, null, marks));
    else {
      // Two spaces work only after some text. A `\` also works on a line of its own.
      const backslash = node.attrs.backslash === true || out.length === 0 || isBreak(out[out.length - 1]);
      out.push(node.type.create({ ...node.attrs, backslash }, null, marks));
    }
  }
  return out;
}

const EMPHASIS = new Set(["bold", "italic", "strike", "mark", "sup", "sub", "kbd"]);

/**
 * Bold and the like can't start or end with a space in Markdown, and there it isn't seen.
 * Selecting a word often takes the space after it along.
 */
function withoutMarkedEdges(nodes: PMNode[]): PMNode[] {
  if (!nodes.some((node) => isPlain(node) && /^\s|\s$/.test(node.text!) && node.marks.some((mark) => EMPHASIS.has(mark.type.name)))) return nodes;
  const pieces = nodes.flatMap((node) => (isPlain(node) ? node.text!.match(/^\s+|\s+$|\S(?:.*\S)?/gsu)!.map((text) => node.type.schema.text(text, node.marks)) : [node]));
  const drop = (from: number, step: 1 | -1) => {
    for (let i = from; pieces[i]; i += step) {
      const piece = pieces[i]!;
      if (!isPlain(piece) || piece.text!.trim() !== "") continue;
      const outside = pieces[i - step]?.marks ?? [];
      pieces[i] = piece.mark(piece.marks.filter((mark) => !EMPHASIS.has(mark.type.name) || mark.isInSet(outside)));
    }
  };
  drop(0, 1);
  drop(pieces.length - 1, -1);
  // A highlight that starts inside bold and ends after it is written in two parts, `**a ==b==** ==c==`, so a space there isn't in it.
  const startOf = (mark: Mark, at: number) => {
    while (at > 0 && mark.isInSet(pieces[at - 1]!.marks)) at -= 1;
    return at;
  };
  for (let i = 1; i < pieces.length; i += 1) {
    const [before, here] = [pieces[i - 1]!.marks, pieces[i]!.marks];
    const ended = before.filter((mark) => !mark.isInSet(here));
    const split = !ended.length ? [] : here.filter((mark) => EMPHASIS.has(mark.type.name) && mark.isInSet(before) && ended.some((other) => startOf(other, i - 1) < startOf(mark, i - 1)));
    if (split.length) for (const at of [i - 1, i]) if (isPlain(pieces[at]) && !pieces[at]!.text!.trim()) pieces[at] = pieces[at]!.mark(pieces[at]!.marks.filter((mark) => !split.includes(mark)));
  }
  return pieces;
}

const childrenOf = (node: PMNode) => Array.from({ length: node.childCount }, (_, i) => node.child(i));

function convert(node: PMNode): PMNode {
  if (node.isLeaf || node.type.spec.code) return node;
  const children = node.inlineContent ? sameMarks(childrenOf(node)) : childrenOf(node);
  let next: PMNode[];
  if (node.inlineContent) {
    const oneLine = node.type.name === "heading" && node.attrs.level > MAX_MULTILINE_HEADING;
    const breaks = children.some((child) => isBreak(child) || (oneLine && child.text?.includes("\n")));
    next = withoutMarkedEdges(breaks ? writableInline(children, oneLine) : children);
  } else if (/^table(?:Cell|Header)$/.test(node.type.name)) {
    // Markdown keeps a cell on one line, so its paragraphs become one, too.
    const lines = children.every((child) => child.type.name === "paragraph") ? children.map(childrenOf) : null;
    if (!lines || (lines.length === 1 && !lines[0]!.some((child) => isBreak(child) || child.text?.includes("\n")))) next = children.map(writable);
    else {
      const lineBreak = node.type.schema.nodes.hardBreak!.create();
      next = [children[0]!.copy(Fragment.from(withoutMarkedEdges(writableInline(lines.flatMap((line, i) => (i > 0 ? [lineBreak, ...line] : line)), true))))];
    }
  } else {
    next = children.map(writable);
  }
  const content = Fragment.from(next);
  return content.eq(node.content) ? node : node.copy(content);
}

/** A paragraph left with only the tags of a picture, once the words beside them are deleted, reads back as a block of HTML. */
export function asHtmlBlock(node: PMNode): PMNode {
  if (node.type.name !== "paragraph" || mdxSchemas.has(node.type.schema)) return node;
  const pieces = childrenOf(node).map((child) => (child.marks.length ? null : child.isText ? (child.text!.trim() ? null : child.text!) : (child.attrs.raw as string | undefined) ?? null));
  const raw = pieces.includes(null) ? "" : pieces.join("").trim();
  return isHtmlPicture(raw) ? node.type.schema.nodes.rawHtmlBlock!.create({ raw }) : node;
}

// Nodes never change, so what they become never does either.
const known = new WeakMap<PMNode, PMNode>();

/** The same node when Markdown can write all its line breaks and marks. */
export function writable(node: PMNode): PMNode {
  let result = known.get(node);
  if (!result) known.set(node, (result = convert(node)));
  return result;
}
