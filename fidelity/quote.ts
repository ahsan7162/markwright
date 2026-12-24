// The part of the file a selection stands for, with its lines.
import type { Mark, Node as PMNode } from "@tiptap/pm/model";
import type { Selection } from "@tiptap/pm/state";
import { Transform } from "@tiptap/pm/transform";
import { openDocument, unprovenText, type Baseline, type MarkdownCodec } from "./document";

export interface Quote {
  /** As it is in the file. */
  text: string;
  /** From 1. The last one counts, too. Null: not known, and the text is only what is on screen. */
  lines: [number, number] | null;
}

/** A character no text has. Where it ends up in the file is where it was in the document. */
const MARKER = "\uE0F3";

/** An end of the selection: a place in a text block, or a whole block that has no text in the document, such as raw HTML. */
interface End {
  pos: number;
  block: PMNode;
  /** Where the block starts, and its text. */
  at: number;
}

/** The first and last places with something selected: ends that only touch a block aren't in it. */
function endsOf(doc: PMNode, selection: Pick<Selection, "ranges">): [End, End] | null {
  let ends: [End, End] | null = null;
  for (const { $from, $to } of selection.ranges)
    doc.nodesBetween($from.pos, $to.pos, (block, at) => {
      if (!block.isTextblock && !(block.isAtom && block.isBlock)) return true;
      const [start, size] = block.isTextblock ? [at + 1, block.content.size] : [at, block.nodeSize];
      const [from, to] = [Math.max($from.pos, start), Math.min($to.pos, start + size)];
      if (from >= to) return false;
      if (!ends || from < ends[0].pos) ends = [{ pos: from, block, at }, ends?.[1] ?? { pos: to, block, at }];
      if (to > ends[1].pos) ends[1] = { pos: to, block, at };
      return false;
    });
  return ends;
}

const countLines = (text: string) => text.match(/\r\n|\r|\n/g)?.length ?? 0;

/** `text`: what a save of `doc` writes. Null when that isn't sure to be the document. Null for a selection with nothing in it. */
export function quoteOf(doc: PMNode, selection: Pick<Selection, "ranges">, text: string | null, baseline: Baseline, codec: MarkdownCodec): Quote | null {
  const ends = endsOf(doc, selection);
  if (!ends) return null;
  // The save may have written it in another way than from this baseline. The marker has to be all that differs.
  if (text !== null && unprovenText(doc, baseline, codec) !== text) {
    const opened = openDocument(text, codec, { previous: baseline });
    if (opened.ok && unprovenText(doc, opened.baseline, codec) === text) baseline = opened.baseline;
    else text = null;
  }
  return text === null ? { text: selection.ranges.map(({ $from, $to }) => doc.textBetween($from.pos, $to.pos, "\n\n", " ")).join("\n"), lines: null } : quoteIn(text, doc, ends, baseline, codec);
}

function quoteIn(text: string, doc: PMNode, ends: [End, End], baseline: Baseline, codec: MarkdownCodec): Quote | null {
  const { schema } = doc.type;

  /** Where the end is in the file. When that can't be told exactly: from the start, or to the end, of the lines around it. */
  const find = ({ pos, block, at }: End, last: boolean): number => {
    const marked = new Transform(doc);
    if (block.isTextblock) {
      const $pos = doc.resolve(pos);
      // At the edge of bold text, say, outside of it.
      const marks = ($pos.nodeBefore?.marks ?? []).filter((mark: Mark) => $pos.nodeAfter && mark.isInSet($pos.nodeAfter.marks));
      marked.insert(pos, schema.text(MARKER, marks));
    } else marked.replaceWith(at, at + block.nodeSize, schema.nodes.paragraph!.create(null, schema.text(MARKER)));
    const written = unprovenText(marked.doc, baseline, codec);
    const place = written.indexOf(MARKER);
    if (block.isTextblock && place >= 0 && written.slice(0, place) + written.slice(place + 1) === text) return place;

    // Only what holds the marker is written differently.
    const most = Math.min(text.length, written.length);
    let same = 0;
    if (!last) {
      while (same < most && text[same] === written[same]) same += 1;
      return lineStart(text, same);
    }
    while (same < most && text[text.length - 1 - same] === written[written.length - 1 - same]) same += 1;
    return lineEnd(text, text.length - same);
  };

  let [from, to] = [find(ends[0], false), find(ends[1], true)];
  const [inTable, endsInTable] = ends.map(({ at }) => doc.resolve(at).parent.type.name.startsWith("table"));
  const { pos, block, at } = ends[0];
  if (inTable || endsInTable) {
    // More than one cell: whole rows.
    if (inTable && at !== ends[1].at) from = lineStart(text, from);
    if (endsInTable && at !== ends[1].at) to = lineEnd(text, to);
  } else if (block.isTextblock && pos === at + 1 && ends[1].pos > at + block.content.size) from = lineStart(text, from); // a whole item or heading: with what makes it one
  const quoted = text.slice(from, to).trimEnd();
  if (!quoted) return null;
  const first = 1 + countLines(text.slice(0, from));
  return { text: quoted.replace(/\r\n?/g, "\n"), lines: [first, first + countLines(quoted)] };
}

const lineStart = (text: string, at: number) => Math.max(text.lastIndexOf("\n", at - 1), text.lastIndexOf("\r", at - 1)) + 1;
const lineEnd = (text: string, at: number) => at + /^[^\r\n]*/.exec(text.slice(at))![0].length;
