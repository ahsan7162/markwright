// An edited list, table or quote, written so that only the edited items, rows and cells change.
// The others keep the source they had: their bullets, indents, numbers and padding. Nothing
// here has to be right about every way to write a list: the save reads the result back, and
// when it isn't the edited document, the whole block is written instead (./document.ts).
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { blockSource, LEADING_BLANK_LINES } from "../editor/marked";

export interface LexToken {
  type: string;
  raw: string;
  /** A list's. `text` is the item's content, without its indent, bullet and checkbox: line for line that of `raw`. */
  items?: { raw: string; text: string }[];
}

export interface MergeTools {
  lex(src: string): LexToken[];
  /** A block as Markdown, without a line end. */
  write(node: PMNode): string;
  /** For each node of `b`, the index of the equal node of `a` it continues, or -1. */
  match(a: readonly PMNode[], b: readonly PMNode[]): number[];
}

/** A line of the source, by its index, or a new one. */
type Line = number | string;

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);
/** What holds other blocks. */
export const HAS_ITEMS = new Set([...LISTS, "listItem", "taskItem", "blockquote"]);
const BULLET = /^(\s*)([-+*]|(\d+)[.)])(\s*)/;
const PIPE = /(?<!\\)\|/;

const isBlank = (line: string | undefined) => line?.trim() === "";
const indent = (by: string, line: string) => (line === "" ? line : by + line);
const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
const toText = (lines: readonly string[], merged: readonly Line[]) => merged.map((line) => (typeof line === "number" ? lines[line]! : line)).join("\n");

/**
 * One block of the source. That is one node, but for a list with both checklist items and
 * others: here it is a list for each run of them (editor/lists.ts).
 */
export type Block = readonly PMNode[];

const isMixable = (node: PMNode | undefined) => node?.type.name === "bulletList" || node?.type.name === "taskList";
/** Whether `below`, right below `above`, is the same list in Markdown. */
export const continuesList = (above: PMNode | undefined, below: PMNode) => isMixable(above) && isMixable(below) && above!.attrs.marker === below.attrs.marker;

function toBlocks(nodes: Block): Block[] {
  const blocks: PMNode[][] = [];
  nodes.forEach((node, i) => (continuesList(nodes[i - 1], node) ? blocks[blocks.length - 1]!.push(node) : blocks.push([node])));
  return blocks;
}

const isEqual = (a: Block, b: Block) => a.length === b.length && a.every((node, i) => node.eq(b[i]!));

/** Whether `after` can be `before`, edited. */
export function mayContinue(before: Block, after: Block): boolean {
  const [a, b] = [before[0]!, after[0]!];
  if (isMixable(b)) return before.every((node) => continuesList(node, b));
  return before.length === 1 && a.type === b.type && (["table", "blockquote"].includes(b.type.name) || (LISTS.has(b.type.name) && a.attrs.marker === b.attrs.marker));
}

/** `after` as Markdown, with the lines of `source` (that of `before`) wherever they still fit. Null when it can't. */
export function mergeBlock(source: string, before: Block, after: Block, tools: MergeTools): string | null {
  const merged = merge(source, before, after, tools);
  // Lists inside others are indented with tabs in some files.
  const tabs = LISTS.has(after[0]!.type.name) && /^\t+\S/m.test(source) && !/^ {2,}\S/m.test(source);
  return merged && toText(source.split("\n"), tabs ? merged.map((line) => (typeof line === "number" ? line : line.replace(/^(?: {4})+/, (by) => "\t".repeat(by.length / 4)))) : merged);
}

function merge(source: string, before: Block, after: Block, tools: MergeTools, nested = false): Line[] | null {
  if (!mayContinue(before, after)) return null;
  const type = after[0]!.type.name;
  if (type === "table") return mergeTable(source, before[0]!, after[0]!, tools);
  return type === "blockquote" ? mergeQuote(source, before[0]!, after[0]!, tools) : mergeList(source, before, after, tools, nested);
}

function mergeQuote(source: string, before: PMNode, after: PMNode, tools: MergeTools): Line[] | null {
  const lines = source.split("\n");
  const text = withoutQuote(lines);
  if (lines.some((line, i) => line === text[i])) return null; // a wrapped line without its `>`
  return mergeBlocks(text.join("\n"), before, after, tools)?.map((line) => (typeof line === "number" ? line : `> ${line}`.trimEnd())) ?? null;
}

/** The blocks in `text`, each with its first line. */
function readBlocks(text: string, lex: MergeTools["lex"]): { start: number; source: string }[] {
  const blocks: { start: number; source: string }[] = [];
  let line = 0;
  for (const { type, raw } of lex(text)) {
    const gap = type === "space" ? raw : (LEADING_BLANK_LINES.exec(raw)?.[0] ?? "");
    if (gap.length < raw.length) blocks.push({ start: line + gap.split("\n").length - 1, source: blockSource(raw) });
    line += raw.split("\n").length - 1;
  }
  return blocks;
}

/** A block that holds no others, or a whole table. */
export interface Part {
  node: PMNode;
  /** Where it is, in the document or in a node. */
  at: number;
  /** Its checkbox, when it is the first of a checklist item. */
  checked: boolean | null;
}

/** The parts of these blocks, item by item in lists. `at`: where the first block is. */
export function partsOf(nodes: readonly PMNode[], at = 0, item: PMNode | null = null): Part[] {
  return nodes.flatMap((node, i) => {
    const start = at;
    at += node.nodeSize;
    if (HAS_ITEMS.has(node.type.name)) return partsOf(node.children, start + 1, node);
    return { node, at: start, checked: i === 0 && item?.type.name === "taskItem" ? Boolean(item.attrs.checked) : null };
  });
}

/** The first and last lines of each part of `block` in its source, in the order of partsOf. Where the source can't be told apart, those of all of it. */
export function linesOf(source: string, block: Block, lex: MergeTools["lex"]): [number, number][] {
  const type = block[0]!.type.name;
  const below = (start: number) => ([from, to]: [number, number]): [number, number] => [start + from, start + to];
  const within = (text: string, node: PMNode): [number, number][] => {
    const [blocks, nodes] = [readBlocks(text, lex), toBlocks(node.children)];
    // An item that starts with another block than text has an empty paragraph there.
    const empty = nodes.length === blocks.length + 1 && nodes[0]![0]!.childCount === 0;
    if (empty) nodes.shift();
    const all = text.split("\n").length - 1;
    if (nodes.length !== blocks.length) return partsOf(node.children).map(() => [0, all]);
    return [...(empty ? [[0, 0] as [number, number]] : []), ...nodes.flatMap((each, i) => linesOf(blocks[i]!.source, each, lex).map(below(blocks[i]!.start)))];
  };
  if (LISTS.has(type)) {
    const items = readItems(source, lex);
    const nodes = block.flatMap((list) => list.children);
    if (items?.length === nodes.length) return items.flatMap((item, i) => within(item.text.join("\n"), nodes[i]!).map(below(item.start)));
  } else if (type === "blockquote") return within(withoutQuote(source.split("\n")).join("\n"), block[0]!);
  return partsOf(block).map(() => [0, source.split("\n").length - 1]);
}

const withoutQuote = (lines: readonly string[]) => lines.map((line) => line.replace(/^ {0,3}> ?/, ""));

/** matchNodes, with the changed children between two equal ones paired in order. `same`: it isn't changed. */
function pair(before: readonly PMNode[], after: readonly PMNode[], tools: MergeTools): { at: number; same: boolean }[] {
  const matched = tools.match(before, after);
  let last = -1;
  return matched.map((at, i) => {
    if (at < 0) {
      const next = matched.slice(i).find((other) => other >= 0) ?? before.length;
      if (last + 1 >= next) return { at: -1, same: false };
    }
    last = at < 0 ? last + 1 : at;
    return { at: last, same: at >= 0 };
  });
}

/** New lines, except the first and last ones that are in the source, too. */
function keepEnds(lines: readonly string[], fresh: readonly string[]): Line[] {
  const most = Math.min(lines.length, fresh.length);
  let start = 0;
  while (start < most && lines[start] === fresh[start]) start += 1;
  let end = 0;
  while (end < most - start && lines[lines.length - 1 - end] === fresh[fresh.length - 1 - end]) end += 1;
  return [...range(0, start), ...fresh.slice(start, fresh.length - end), ...range(lines.length - end, lines.length)];
}

/**
 * The blocks of a changed item or quote, in the lines of its content. They are taken in order: when it
 * has more or fewer than before, that is mostly a nested list at its end. Null when the source
 * has other blocks than `before`.
 */
function mergeBlocks(text: string, before: PMNode, after: PMNode, tools: MergeTools): Line[] | null {
  let [old, now] = [toBlocks(before.children), toBlocks(after.children)];
  const blocks = readBlocks(text, tools.lex);
  // An item that starts with another block than text has an empty paragraph there.
  if (old.length === blocks.length + 1 && old[0]![0]!.childCount === 0 && now[0] && isEqual(old[0]!, now[0])) [old, now] = [old.slice(1), now.slice(1)];
  if (old.length !== blocks.length || now.length === 0) return null;

  const out: Line[] = [];
  let at = 0;
  blocks.slice(0, now.length).forEach(({ start, source }, i) => {
    const lines = source.split("\n");
    const by = LISTS.has(now[i]![0]!.type.name) ? "" : /^ {0,3}/.exec(source)![0]; // it may stand further in than it has to. A list knows.
    const merged = isEqual(old[i]!, now[i]!)
      ? range(0, lines.length)
      : (merge(source, old[i]!, now[i]!, tools, true) ?? keepEnds(lines, now[i]!.map(tools.write).join("\n").split("\n").map((each) => indent(by, each))));
    out.push(...range(at, start), ...merged.map((each) => (typeof each === "number" ? start + each : each)));
    at = start + lines.length;
  });
  for (const node of now.slice(old.length).flat()) out.push(...(LISTS.has(node.type.name) ? [] : [""]), ...tools.write(node).split("\n"));
  return out;
}

interface Item {
  /** Its first line in the source. */
  start: number;
  lines: string[];
  /** The same lines, without indent, bullet and checkbox. */
  text: string[];
  /** Blank lines below it. */
  blank: number;
  number: number;
}

function readItems(source: string, lex: MergeTools["lex"]): Item[] | null {
  const tokens = lex(source);
  if (tokens.length !== 1 || !tokens[0]!.items) return null;
  let start = 0;
  const items: Item[] = [];
  for (const { raw, text } of tokens[0]!.items) {
    const lines = raw.replace(/\n$/, "").split("\n");
    const content = text.split("\n");
    const size = lines.length;
    while (lines.length > 1 && isBlank(lines[lines.length - 1])) lines.pop();
    if (content.length < lines.length || !lines[0]!.endsWith(content[0]!) || !BULLET.test(lines[0]!)) return null;
    items.push({ start, lines, text: content.slice(0, lines.length), blank: size - lines.length, number: Number(BULLET.exec(lines[0]!)![3] ?? 0) });
    start += size;
  }
  return start === source.split("\n").length ? items : null;
}

function mergeList(source: string, before: Block, after: Block, tools: MergeTools, nested: boolean): Line[] | null {
  const items = readItems(source, tools.lex);
  const old = before.flatMap((list) => list.children);
  const now = after.flatMap((list) => list.children.map((node) => ({ node, list })));
  if (!items || items.length !== old.length) return null;
  const ordered = after[0]!.type.name === "orderedList";
  const first: number = after[0]!.attrs.start ?? 1;
  const repeats = items.length > 1 && items.every(({ number }) => number === items[0]!.number); // 1. 1. 1.
  const counts = items.every(({ number }, i) => number === items[0]!.number + i);

  const out: Line[] = [];
  /** The item of the source the one above was, or stood below. */
  let above = -1;
  pair(old, now.map(({ node }) => node), tools).forEach(({ at, same }, i) => {
    const { node, list } = now[i]!;
    const item = items[at];
    if (i > 0) {
      // The blank lines that were below the item above, or else those the list has elsewhere.
      const from = items[above]!;
      const kept = above < items.length - 1 ? from.blank : (items[above - 1]?.blank ?? (list.attrs.loose ? 1 : 0));
      out.push(...(above < items.length - 1 ? range(from.start + from.lines.length, from.start + from.lines.length + kept) : new Array<string>(kept).fill("")));
    }
    const model = item ?? items[Math.max(above, 0)]!;
    above = item ? at : Math.max(above, 0);

    let [, space, bullet, number, gap] = BULLET.exec(model.lines[0]!) as unknown as [string, string, string, string | undefined, string];
    if (gap === "" || (gap.length > 4 && !gap.includes("\t"))) gap = " "; // more is a code block in the item
    let wider = 0;
    if (ordered) {
      const wanted = repeats || i === 0 ? first : item && !counts ? item.number : first + i;
      if (Number(number) !== wanted) {
        bullet = `${wanted}${bullet.slice(-1)}`;
        wider = Math.max(0, bullet.length - number!.length - 1);
      }
    }
    const by = " ".repeat(space.length + bullet.length + gap.replace(/\t/g, "   ").length);
    const kept = (line: number) => (wider > 0 && /^\s+\S/.test(item!.lines[line]!) ? " ".repeat(wider) + item!.lines[line]! : item!.start + line);

    /** An item without text. Below a line of text, a bullet with nothing after it isn't one. */
    const empty = (start: string) => (nested ? `${start}&nbsp;` : start.trimEnd());

    const merged = item && (same ? range(0, item.lines.length) : old[at]!.type === node.type ? mergeBlocks(item.text.join("\n"), old[at]!, node, tools) : null);
    if (!item || !merged) {
      // `- text`, with the lines below it indented as far as the text.
      const written = tools.write(list.type.create({ ...list.attrs, gap: 1, indent: 0 }, node)).split("\n");
      const width = /^\S+ ?/.exec(written[0]!)![0].length;
      const lines = written.map((line, n) => (n === 0 ? space + bullet + gap + line.slice(width) : indent(by, line.slice(Math.min(width, line.search(/\S|$/))))));
      if (isBlank(written[0]!.slice(width))) lines[0] = empty(space + bullet + gap);
      out.push(...(item && item.lines[0] === lines[0] ? keepEnds(item.lines, lines).map((line) => (typeof line === "number" ? item.start + line : line)) : lines));
      return;
    }
    let head = item.lines[0]!.slice(0, item.lines[0]!.length - item.text[0]!.length);
    if (BULLET.exec(head)?.[4] === "") head += " ";
    if (Number(number) !== Number(/\d+/.exec(bullet)?.[0] ?? number)) head = head.replace(BULLET, space + bullet + gap);
    if (node.type.name === "taskItem" && node.attrs.checked !== old[at]!.attrs.checked) head = head.replace(/\[[ xX]\](?=\s*$)/, node.attrs.checked ? "[x]" : "[ ]");
    merged.forEach((line, n) => {
      if (n === 0) {
        const written = typeof line === "number" ? item.text[line]! : line;
        if (line === 0 && head + written === item.lines[0]) out.push(item.start);
        else out.push(written === "" && merged.length === 1 ? empty(head) : head + written);
      } else out.push(typeof line === "number" ? kept(line) : indent(by, line));
    });
  });
  return out;
}

/** A row's cells as they are between the pipes, and whether it has a pipe at either end. */
function readRow(line: string): { cells: string[]; start: string; end: string } {
  const cells = line.split(PIPE);
  const start = isBlank(cells[0]) ? `${cells.shift()!}|` : "";
  const end = cells.length > 1 && isBlank(cells[cells.length - 1]) ? `|${cells.pop()!}` : "";
  return { cells, start, end };
}

/** The line below the header, with these alignments and the widths it had. */
function alignLine(line: string, aligns: unknown[]): string | null {
  const { cells, start, end } = readRow(line);
  if (cells.length !== aligns.length) return null;
  const written = cells.map((cell, i) => {
    const was = cell.trim();
    const [left, right] = [["left", "center"].includes(aligns[i] as string) ? ":" : "", ["right", "center"].includes(aligns[i] as string) ? ":" : ""];
    return cell.replace(was, () => left + "-".repeat(Math.max(was.length - left.length - right.length, 1)) + right);
  });
  return start + written.join("|") + end;
}

function mergeTable(source: string, before: PMNode, after: PMNode, tools: MergeTools): Line[] | null {
  const lines = source.split("\n");
  const [header, next] = [before.firstChild, after.firstChild];
  const isHeader = (row: PMNode | null) => row?.firstChild?.type.name === "tableHeader";
  // With another column, every row is different.
  if (!isHeader(header) || !isHeader(next) || lines.length !== before.childCount + 1 || header!.childCount !== next!.childCount) return null;
  // Another alignment is one in every cell, but only the line below the header has it.
  const aligns = next!.children.map((cell) => cell.attrs.align as unknown);
  let delimiter: Line | null = 1;
  if (header!.children.some((cell, i) => cell.attrs.align !== aligns[i])) {
    delimiter = alignLine(lines[1]!, aligns);
    if (delimiter === null) return null;
    before = before.copy(Fragment.from(before.children.map((row) => row.copy(Fragment.from(row.children.map((cell, i) => cell.type.create({ ...cell.attrs, align: aligns[i] ?? null }, cell.content, cell.marks)))))));
  }
  const lineOf = (row: number) => (row === 0 ? 0 : row + 1);

  const out: Line[] = [];
  let above = 0;
  const rows = pair(before.children, after.children, tools);
  // Sorted rows are the ones that were there, in another order.
  const spare = new Set(before.children.keys());
  for (const { at, same } of rows) if (same) spare.delete(at);
  for (const [i, { at, same }] of rows.entries()) {
    const moved = same || i === 0 ? undefined : Array.from(spare).find((row) => row > 0 && before.child(row).eq(after.child(i)));
    if (moved !== undefined) {
      spare.delete(moved);
      out.push(lineOf(moved));
      continue;
    }
    if ((i === 0) !== (at === 0)) return null; // the header was deleted or moved
    if (at >= 0) above = at;
    if (same) out.push(lineOf(at));
    else {
      const row = after.child(i);
      const alone = i === 0 ? [row] : [next!, row];
      const written = readRow(tools.write(after.copy(Fragment.from(alone))).split("\n")[lineOf(alone.length - 1)] ?? "").cells;
      const model = readRow(lines[lineOf(above)]!);
      if (written.length !== row.childCount || model.cells.length !== row.childCount) return null;
      const cells = written.map((cell, c) => {
        const was = model.cells[c]!;
        if (at >= 0 && before.child(at).childCount > c && row.child(c).eq(before.child(at).child(c))) return was;
        // As wide as it was, when the text fits.
        const text = (isBlank(was) ? (was ? " " : "") : /^\s*/.exec(was)![0]) + cell.trim();
        return /\s$/.test(was) ? text.padEnd(Math.max(was.length, text.length + 1)) : text;
      });
      out.push(model.start + cells.join("|") + model.end);
    }
    if (i === 0) out.push(delimiter);
  }
  return out;
}
