// New text in the style of its file. Bold, italic, headings, code blocks and lists remember
// how they were written (editor/written.ts). One the user just made doesn't have that yet:
// it gets what most others in the file have. The style comes from the document alone, so the
// save's proof in the Web Worker sees the same.
import { Fragment, type Mark, type Node as PMNode } from "@tiptap/pm/model";
import { writeAddress } from "../editor/marked";

type Attrs = Record<string, unknown>;

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);
const EMPHASIS: Record<string, string> = { bold: "**", italic: "*", strike: "~~", mark: "==" };

/** Null for a new list, and for one that was of the other kind before and still has the marker of that: `-` can't number. */
export const markerOf = ({ type, attrs }: PMNode): string | null => (attrs.marker !== null && (type.name === "orderedList") === /^[.)]$/.test(attrs.marker) ? attrs.marker : null);

/** The same node with other attributes on it, on what's in it, and on its marks. */
function restyle(node: PMNode, attrsOf: (node: PMNode, parent: PMNode | null, index: number) => Attrs | null, markOf: (mark: Mark, node: PMNode) => Mark, parent: PMNode | null = null, index = 0): PMNode {
  const marks = node.marks.map((mark) => markOf(mark, node));
  const sameMarks = marks.every((mark, i) => mark === node.marks[i]);
  if (node.isText) return sameMarks ? node : node.mark(marks);
  const attrs = attrsOf(node, parent, index);
  const own = attrs ? node.type.create({ ...node.attrs, ...attrs }, node.content, node.marks) : node;
  const children = node.children.map((child, i) => restyle(child, attrsOf, markOf, own, i));
  const content = children.every((child, i) => child === node.child(i)) ? node.content : Fragment.fromArray(children);
  return own === node && content === node.content && sameMarks ? node : own.type.create(own.attrs, content, marks);
}

const isLink = (mark: Mark) => mark.type.name === "link";
/** A link shown as its own address, which can be written without `[text]`. */
const isAddress = (mark: Mark, node: PMNode) => node.isText && writeAddress(node.text!, { ...mark.attrs, written: null }) !== null;

/** What the elements of a block have, as "what|value", and how often. */
interface Survey {
  counts: Map<string, number>;
  /** Something in it was just made. */
  unset: boolean;
}

/** From a list's bullet to that of a list in its item, without what that list adds itself. */
const textColumn = (list: PMNode, index: number) =>
  (list.type.name === "orderedList" ? String(((list.attrs.start as number | null) ?? 1) + index).length + 1 : 1) + ((list.attrs.gap as number | null) ?? 1);

// Nodes never change, so what's in them never does either.
const surveys = new WeakMap<PMNode, Survey>();

function survey(block: PMNode): Survey {
  let result = surveys.get(block);
  if (result) return result;
  const counts = new Map<string, number>();
  result = { counts, unset: false };
  surveys.set(block, result);
  const add = (what: string, value: unknown) => {
    if (value === null) result.unset = true;
    else counts.set(`${what}|${value}`, (counts.get(`${what}|${value}`) ?? 0) + 1);
  };
  const visit = (node: PMNode, list: PMNode | null, index: number) => {
    const { attrs, type } = node;
    for (const mark of node.marks) if (mark.type.name in EMPHASIS || (isLink(mark) && (mark.attrs.written !== "[" || isAddress(mark, node)))) add(mark.type.name, mark.attrs.written);
    if (type.name === "heading") add(`heading ${attrs.level}`, attrs.written && (attrs.written === "#" ? "#" : "line"));
    else if (type.name === "codeBlock") add("fence", attrs.written && attrs.written[0]);
    else if (LISTS.has(type.name)) {
      const numbered = type.name === "orderedList";
      add(numbered ? "number" : list ? "inner bullet" : "bullet", markerOf(node));
      add(numbered ? "number gap" : "gap", attrs.gap);
      add(list ? "width" : "indent", list && attrs.indent !== null ? textColumn(list, index) + attrs.indent : attrs.indent);
      node.forEach((item, _, i) => item.forEach((child) => visit(child, node, i)));
      return;
    }
    node.forEach((child) => visit(child, list, index));
  };
  visit(block, null, 0);
  return result;
}

/** The value most used for `what`. Null when there is none. */
function mostUsed(what: string, surveyed: readonly Survey[]): string | null {
  const total = new Map<string, number>();
  for (const { counts } of surveyed) for (const [key, count] of counts) if (key.startsWith(`${what}|`)) total.set(key, (total.get(key) ?? 0) + count);
  let best: string | null = null;
  for (const [key, count] of total) if (best === null || count > total.get(best)!) best = key;
  return best && best.slice(what.length + 1);
}

/** `blocks`, all those of a file, with the file's style on what was just made in it. */
export function inFileStyle(blocks: readonly PMNode[]): readonly PMNode[] {
  if (!blocks.some((block) => survey(block).unset)) return blocks;
  const all = blocks.map(survey);
  const known = new Map<string, string | null>();
  const inFile = (what: string) => {
    if (!known.has(what)) known.set(what, mostUsed(what, all));
    return known.get(what)!;
  };
  const markOf = (mark: Mark, node: PMNode) => {
    if (mark.attrs.written !== null) return mark;
    if (isLink(mark)) return mark.type.create({ ...mark.attrs, written: isAddress(mark, node) ? (inFile("link") ?? "bare") : "[" });
    return mark.type.name in EMPHASIS ? mark.type.create({ written: inFile(mark.type.name) ?? EMPHASIS[mark.type.name] }) : mark;
  };
  return blocks.map((block, i) => {
    if (!all[i]!.unset) return block;
    const near = (what: string) => mostUsed(what, [all[i]!]) ?? inFile(what);
    /** The list an item's children are in, for each item. */
    const listOf = new Map<PMNode, { list: PMNode; index: number }>();
    return restyle(
      block,
      (node, parent, index) => {
        const { attrs, type } = node;
        if (parent && LISTS.has(parent.type.name)) listOf.set(node, { list: parent, index });
        if (type.name === "heading" && attrs.written === null) {
          const line = inFile(`heading ${attrs.level}`) === "line";
          return { written: line ? (attrs.level === 1 ? "=" : "-").repeat(Math.max(3, node.textContent.length)) : "#" };
        }
        if (type.name === "codeBlock" && attrs.written === null) return { written: (inFile("fence") ?? "`").repeat(3) };
        if (!LISTS.has(type.name) || (markerOf(node) !== null && attrs.gap !== null && attrs.indent !== null)) return null;
        const outer = parent && listOf.get(parent);
        const numbered = type.name === "orderedList";
        const bullet = () => (outer ? (near("inner bullet") ?? (outer.list.type.name === "orderedList" ? null : outer.list.attrs.marker)) : null) ?? inFile("bullet") ?? "-";
        const indent = () => {
          if (!outer) return parent ? 0 : Number(inFile("indent") ?? 0);
          // Four spaces further in than the text, it would be a code block.
          return Math.min(3, Math.max(0, Number(near("width") ?? 0) - textColumn(outer.list, outer.index)));
        };
        return {
          marker: markerOf(node) ?? (numbered ? (inFile("number") ?? ".") : bullet()),
          gap: attrs.gap ?? Number(inFile(numbered ? "number gap" : "gap") ?? 1),
          indent: attrs.indent ?? indent(),
        };
      },
      markOf,
    );
  });
}

/** The same block in Markwright's own style, which Markdown can always read. Bullets stay: another one would be another list. */
export function plain(block: PMNode): PMNode {
  const own = (node: PMNode): Attrs | null => {
    const { attrs, type } = node;
    if (LISTS.has(type.name)) return (attrs.gap ?? 1) === 1 && !attrs.indent ? null : { gap: 1, indent: 0 };
    if (type.name === "heading") return (attrs.written ?? "#") === "#" ? null : { written: "#" };
    if (type.name === "codeBlock") return /^(?:```)?$/.test(attrs.written ?? "") ? null : { written: "```" };
    return null;
  };
  return restyle(block, own, (mark) => {
    if (isLink(mark)) return (mark.attrs.written ?? "[") === "[" ? mark : mark.type.create({ ...mark.attrs, written: "[" });
    const usual = mark.type.name === "mark" ? "<mark>" : EMPHASIS[mark.type.name];
    return usual && (mark.attrs.written ?? usual) !== usual ? mark.type.create({ written: usual }) : mark;
  });
}

const isLetter = (character: string | undefined) => character !== undefined && /[^\s\p{P}\p{S}\p{C}]/u.test(character);

/**
 * One way to write each run of bold, italic, strikethrough or highlight. Beside a letter that isn't `_`:
 * Markdown leaves `snake_case_name` as it is. Nor is it `==` there, as in `a==b` (editor/small-marks.ts).
 */
export function sameMarks(nodes: PMNode[]): PMNode[] {
  let out = nodes;
  for (const name of Object.keys(EMPHASIS)) {
    const markOf = (node: PMNode | undefined) => node?.marks.find((mark) => mark.type.name === name);
    for (let from = 0; from < out.length; from += 1) {
      const first = markOf(out[from]);
      if (!first) continue;
      let to = from + 1;
      while (markOf(out[to])) to += 1;
      /** Text with nothing around it that would stand between it and the run. */
      const inText = first.attrs.written === "==" ? (character: string | undefined) => /[\w=]/.test(character ?? "") : isLetter;
      const besideLetter = (node: PMNode | undefined, inside: PMNode, edge: RegExp, space: RegExp) =>
        node?.isText === true && !space.test(inside.text ?? "") && node.marks.every((mark) => mark.type.name !== "code" && inside.marks.some((other) => other.type === mark.type)) && inText(edge.exec(node.text!)?.[0]);
      const written = first.attrs.written as string | null;
      const inWord = (written?.[0] === "_" || written === "==") && (besideLetter(out[from - 1], out[from]!, /.$/su, /^\s/) || besideLetter(out[to], out[to - 1]!, /^./su, /\s$/));
      const mark = inWord ? first.type.create({ written: name === "mark" ? "<mark>" : EMPHASIS[name] }) : first;
      for (let i = from; i < to; i += 1) {
        if (markOf(out[i])!.eq(mark)) continue;
        if (out === nodes) out = [...nodes];
        out[i] = out[i]!.mark(mark.addToSet(out[i]!.marks));
      }
      from = to;
    }
  }
  return out;
}

/** The same attributes, without how the element was written. Two that differ only in that are the same. */
export function withoutStyle(attrs: Attrs): Attrs {
  if (!("written" in attrs) && !("gap" in attrs)) return attrs;
  const { written: _written, gap: _gap, indent: _indent, ...rest } = attrs;
  return rest;
}
