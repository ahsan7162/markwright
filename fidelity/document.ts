// Open and save a Markdown file so that a save changes only the blocks the user
// edited. The approach follows Orca's rich-markdown editor (MIT, stablyai/orca):
//   1. unchanged document  → write the original bytes;
//   2. otherwise           → keep the original source of every untouched top-level
//                            block, serialize only new or edited blocks (of a list,
//                            table or quote, only the edited parts: ./merge.ts), and accept
//                            the result only if it re-parses to the same document. If not,
//                            the same with whole lists and tables;
//   3. if that proof fails → write the canonical serialization, if that one re-parses;
//   4. if none does        → give 2 back marked as not proven: every untouched block keeps
//                            its bytes, but the caller asks the user before writing it.
// A block the editor can't write back as it was is kept as its source text: shown, not
// editable. Files it can't open even so are refused ("gated") and shown read-only by the caller.
import { Editor } from "@tiptap/core";
import { Fragment, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { createExtensions } from "../editor/extensions";
import { blockSource, LEADING_BLANK_LINES, parseIn, readsMdx, type ParseContext } from "../editor/marked";
import { mdxSchemas } from "../editor/mdx";
import { withAddresses } from "./addresses";
import { contextOf } from "./context";
import { continuesList, mayContinue, mergeBlock, type LexToken, type MergeTools } from "./merge";
import { inFileStyle, plain, withoutStyle } from "./style";
import { joinFile, splitFile, type FileParts } from "./text";
import { asHtmlBlock, writable } from "./writable";

export const MAX_RICH_BYTES = 4 * 1024 * 1024;

export type GateReason =
  | "too-large"
  | "unparseable"
  | "mdx"
  | "structure";

export const GATE_MESSAGES: Record<GateReason, string> = {
  "too-large": "this file is larger than 4 MB",
  unparseable: "the Markdown parser couldn't map this file back to its source",
  mdx: "this file contains MDX/JSX",
  structure: "the editor couldn't map every block back to the source",
};

export interface MarkdownCodec {
  /** For MDX files. */
  mdx: boolean;
  schema: Schema;
  lex(src: string): { tokens: LexToken[]; links: Record<string, unknown> };
  /** `context`: what the rest of the file says, when `markdown` is only a part of it. */
  parse(markdown: string, context?: ParseContext): PMNode;
  serialize(nodes: readonly PMNode[]): string;
}

// Nodes never change, so what a block is written as never does either.
const written = new WeakMap<PMNode, string>();
/** `copy` is the same block as `node`, and is written the same. */
function writtenAs(node: PMNode, copy: PMNode) {
  const text = written.get(node);
  if (text !== undefined) written.set(copy, text);
}

export function createCodec(editor: Editor): MarkdownCodec {
  const manager = editor.markdown;
  if (!manager) throw new Error("The Markdown extension is not installed on this editor");
  const marked = manager.instance;
  const mdx = readsMdx(marked);
  if (mdx) mdxSchemas.add(editor.schema);
  // A file is split once more right after `lex`, to read it whole.
  let split: { src: string; tokens: unknown } | null = null;
  const parseWhole = (markdown: string, { labels, sources }: ParseContext) => {
    const tokens = split?.src === markdown && !sources?.size && ![...(labels ?? [])].length ? split.tokens : null;
    split = null;
    if (!tokens) return manager.parse(markdown);
    const { createLexer } = manager as unknown as { createLexer(): object };
    const own = manager as unknown as { createLexer?: () => object };
    own.createLexer = () => {
      delete own.createLexer; // only the first one is for the file
      return Object.assign(createLexer.call(manager), { lex: () => tokens });
    };
    try {
      return manager.parse(markdown);
    } finally {
      delete own.createLexer;
    }
  };
  const write = (node: PMNode) => {
    let text = written.get(node);
    if (text === undefined) written.set(node, (text = manager.serialize({ type: "doc", content: [protectCodeSpaces(node.toJSON())] })));
    return text;
  };
  return {
    mdx,
    schema: editor.schema,
    lex(src) {
      // The same lexer construction @tiptap/markdown uses in MarkdownManager.parse.
      const list = new marked.Lexer(marked.defaults).lex(src);
      split = { src, tokens: list };
      return { tokens: [...list] as LexToken[], links: (list as { links?: Record<string, unknown> }).links ?? {} };
    },
    parse: (markdown, context = {}) => editor.schema.nodeFromJSON(repairJson(parseIn(marked, context, () => parseWhole(markdown, context)), editor.schema)),
    serialize: (nodes) => nodes.map(write).join("\n\n"),
  };
}

type Json = ReturnType<PMNode["toJSON"]>;

/** A CommonMark code span holding `text` exactly: a longer fence than any backtick run, padded when needed. */
export function codeSpan(text: string): string {
  const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), (match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") || (/^ /.test(text) && / $/.test(text) && text.trim() !== "") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

// @tiptap/markdown moves whitespace at a mark's edges outside the mark, which is right
// for `**bold **` but changes a code span: `# ` would be written as `#` plus a space.
// For serialization only, write such code text through the verbatim raw-inline node.
function protectCodeSpaces(json: Json): Json {
  if (json.type === "text" && /^\s|\s$/.test(json.text ?? "") && json.marks?.some((mark: { type: string }) => mark.type === "code")) {
    const marks = json.marks.filter((mark: { type: string }) => mark.type !== "code");
    return { type: "rawHtmlInline", attrs: { raw: codeSpan(json.text) }, ...(marks.length ? { marks } : {}) };
  }
  return Array.isArray(json.content) ? { ...json, content: json.content.map(protectCodeSpaces) } : json;
}

// An empty paragraph inside one of these is written as `&nbsp;`, so that is one, too.
const KEEPS_EMPTY_PARAGRAPHS = new Set(["listItem", "taskItem", "blockquote"]);
const isEmptyMarker = (json: Json) => json.type === "paragraph" && json.content?.length === 1 && json.content[0].attrs?.raw === "&nbsp;";

// `- ` or `1. ` with nothing after it parses to a listItem with no content, which
// the schema rejects. Fill any required-but-empty content with the schema's minimum
// (an empty paragraph), the same thing a user sees in the editor.
// @tiptap/markdown also unwraps an image-only paragraph into a bare inline image under
// `doc`; wrap such inline runs back into a paragraph, as Markdown means them.
function repairJson(json: Json, schema: Schema): Json {
  const type = schema.nodes[json.type as string];
  let children: Json[] | undefined = Array.isArray(json.content) ? json.content.map((child: Json) => repairJson(child, schema)) : json.content;
  if (children && type && !type.inlineContent) {
    const wrapped: Json[] = [];
    for (const child of children) {
      const inline = schema.nodes[child.type as string]?.isInline;
      const last = wrapped[wrapped.length - 1];
      if (!inline) wrapped.push(child);
      else if (last?.type === "paragraph" && last.bbmdWrapped) last.content.push(child);
      else wrapped.push({ type: "paragraph", content: [child], bbmdWrapped: true });
    }
    children = wrapped.map(({ bbmdWrapped: _wrapped, ...rest }) => rest);
    if (KEEPS_EMPTY_PARAGRAPHS.has(type.name)) children = children.map((child) => (isEmptyMarker(child) ? { ...child, content: [] } : child));
  }
  const repaired = { ...json, content: children };
  if (type && !type.isLeaf && (!children || children.length === 0) && !type.contentMatch.matchFragment(Fragment.empty)?.validEnd) {
    const filled = type.createAndFill(json.attrs ?? null);
    if (filled) repaired.content = (filled.toJSON() as Json).content;
  }
  return repaired;
}

const shared: { plain?: MarkdownCodec; mdx?: MarkdownCodec } = {};
/**
 * A headless editor's codec, built once. Parsing never touches a visible editor.
 * Its own content is JSON, not "": an HTML string needs a DOMParser, which a Web Worker lacks.
 */
export function sharedCodec(mdx = false): MarkdownCodec {
  return (shared[mdx ? "mdx" : "plain"] ??= createCodec(new Editor({ element: null, extensions: createExtensions({ mdx }), content: { type: "doc", content: [{ type: "paragraph" }] } })));
}

interface Segment {
  /** The block's original source, as marked sliced it. */
  raw: string;
  /** Blank lines (and node-less tokens) that followed it in the file. */
  trail: string;
  nodes: PMNode[];
}

export interface Baseline {
  parts: Omit<FileParts, "body">;
  original: string;
  lead: string;
  segments: Segment[];
  canonical: string;
  endsWithNewline: boolean;
  /** The references a block of this file can use. A block with a `[` may read differently with others. */
  labels: string;
  /** See `OpenHints.outside`. */
  outside?: readonly string[];
  /** The file before other programs changed it, so a change that is undone gets its own source back. Oldest first. */
  earlier?: Baseline[];
  /** What an agent suggests for the file, so a block the user accepts is written as the agent wrote it. */
  suggested?: Baseline;
}

export type Opened =
  /** `doc` is the parsed body; load the editor from `doc.toJSON()` so it holds exactly this document. */
  | { ok: true; mdx: boolean; body: string; frontMatter: string; baseline: Baseline; doc: PMNode }
  | { ok: false; reason: GateReason };

export type Editable = Extract<Opened, { ok: true }>;

// Blocks that mean something even with no text.
const MEANINGFUL_WHEN_EMPTY = new Set(["horizontalRule", "table", "codeBlock", "rawHtmlBlock", "heading"]);

/**
 * Empty paragraphs, and quotes or lists holding only empty paragraphs, carry no
 * Markdown (they'd be written as `&nbsp;`, `>` or `1. `). The user sees them while
 * typing; the file never gets them.
 */
export function isContent(node: PMNode): boolean {
  if (node.isAtom || MEANINGFUL_WHEN_EMPTY.has(node.type.name) || node.textContent.length > 0) return true;
  let hasAtom = false;
  node.descendants((child) => {
    if (child.isAtom && child.type.name !== "hardBreak") hasAtom = true;
    return !hasAtom;
  });
  return hasAtom;
}

/**
 * Two lists of the same kind with nothing between them are one list in Markdown. They end up
 * so when the text between them is deleted, or while an empty line splits a list. Numbered
 * lists that touch would be renumbered: they are joined only where the numbers go on, or at an
 * empty line, where the user is about to type.
 */
function joins(above: PMNode | undefined, below: PMNode, emptyLine: boolean): boolean {
  if (above?.type !== below.type || above.attrs.marker !== below.attrs.marker) return false;
  if (below.type.name === "orderedList") return emptyLine || below.attrs.start === above.attrs.start + above.childCount;
  return below.type.name === "bulletList" || below.type.name === "taskList";
}

export function contentNodes(doc: PMNode): PMNode[] {
  const nodes: PMNode[] = [];
  let emptyLine = false;
  inFileStyle(doc.children).forEach((node) => {
    if (!isContent(node)) {
      emptyLine = true;
      return;
    }
    const next = asHtmlBlock(writable(node));
    const above = nodes[nodes.length - 1];
    if (joins(above, next, emptyLine)) nodes[nodes.length - 1] = above!.copy(above!.content.append(next.content));
    else nodes.push(next);
    emptyLine = false;
  });
  return nodes;
}

function sameNodes(a: readonly PMNode[], b: readonly PMNode[]): boolean {
  return a.length === b.length && a.every((node, index) => node.eq(b[index]!));
}

// Whitespace that renders the same is compared away: around a soft line break (the
// parser keeps "Live\n data" from an indented list continuation, the serializer writes
// "Live\ndata"), and at the start or end of a paragraph or heading. Code text keeps
// its spaces: they are content.
const isPlainText = (json: Json | undefined) => json?.type === "text" && !json.marks?.some((mark: { type: string }) => mark.type === "code");

function normalizedJson(json: Json): Json {
  const copy = { ...json };
  if (copy.attrs) copy.attrs = withoutStyle(copy.attrs);
  if (copy.marks) copy.marks = copy.marks.map((mark: Json) => (mark.attrs ? { ...mark, attrs: withoutStyle(mark.attrs) } : mark));
  // Blank lines between the items of a list only set their spacing, and a list of one item can't have any.
  if (typeof copy.attrs?.loose === "boolean") copy.attrs = { ...copy.attrs, loose: false };
  if (typeof copy.text === "string" && isPlainText(copy)) copy.text = copy.text.replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n");
  if (Array.isArray(copy.content)) {
    let content: Json[] = copy.content.map(normalizedJson);
    if (copy.type === "paragraph" || copy.type === "heading") {
      if (isPlainText(content[0])) content[0] = { ...content[0], text: content[0].text.replace(/^[ \t\n]+/, "") };
      const last = content.length - 1;
      if (isPlainText(content[last])) content[last] = { ...content[last], text: content[last].text.replace(/[ \t\n]+$/, "") };
      content = content.filter((child) => !(child.type === "text" && child.text === ""));
    }
    copy.content = content;
  }
  return copy;
}

// Nodes never change, so a node's key never does either.
const blockKeys = new WeakMap<PMNode, string>();

/** The same for two blocks that show and mean the same. */
export function blockKey(node: PMNode): string {
  let key = blockKeys.get(node);
  if (key === undefined) blockKeys.set(node, (key = JSON.stringify(normalizedJson(node.toJSON()))));
  return key;
}

function equivalent(a: readonly PMNode[], b: readonly PMNode[]): boolean {
  return (
    a.length === b.length &&
    a.every((node, index) => node.eq(b[index]!) || blockKey(node) === blockKey(b[index]!))
  );
}

/** Text with inline code spans removed: a run of N backticks closes only on another run of exactly N. */
function withoutCodeSpans(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] !== "`") {
      out += text[i];
      i += 1;
      continue;
    }
    let j = i;
    while (text[j] === "`") j += 1;
    const run = text.slice(i, j);
    let close = text.indexOf(run, j);
    while (close >= 0 && (text[close - 1] === "`" || text[close + run.length] === "`")) close = text.indexOf(run, close + 1);
    if (close < 0) {
      out += run;
      i = j;
    } else {
      i = close + run.length;
    }
  }
  return out;
}

function utf8Length(text: string): number {
  return text.length * 3 <= MAX_RICH_BYTES ? text.length : new TextEncoder().encode(text).length;
}

// A whole statement, so not a paragraph that only starts with the word: "import data from Excel".
const IMPORT = /^import\s+(?:type\s+)?(?:(?:[\w$]+|\{[^{}]*\}|\*\s+as\s+[\w$]+)(?:\s*,\s*(?:\{[^{}]*\}|\*\s+as\s+[\w$]+))?\s*from\s*)?(?:"[^"\n]+"|'[^'\n]+')[ \t]*(?:;|$)/m;
const EXPORT =
  /^export\s+(?:(?:const|let|var)\s+[\w$]+\s*(?::[^=\n]+)?=|(?:default\s+)?(?:async\s+)?function\b[\s*]*(?:[\w$]+\s*)?\(|(?:default\s+)?class\b[^\n{]*\{|default\s+(?:[({[]|[\w$.]+[ \t]*(?:[;(]|=>))|\{[^{}]*\}[ \t]*(?:;|$|from\s*["'])|\*\s*(?:as\s+[\w$]+\s*)?from\s*["'])/m;
/** `<Chart data={rows}` or `<Chart {...props}`: only JSX has these. */
const JSX_ATTRIBUTE = /<[A-Z][\w.]*\s(?:[^<>]*\s)?(?:[\w:-]+=\{|\{\s*\.\.\.)/;

/**
 * The code that shows the file is really MDX, where editing the text around the code could break it. A
 * capitalised tag alone doesn't make it so: `Promise<Foo>` and `<Note>` are kept as raw HTML.
 */
function mdxIn(tokens: LexToken[]): string | null {
  for (const { type, raw } of tokens) {
    const code = type === "paragraph" ? (raw.startsWith("import") ? IMPORT : EXPORT).exec(raw) : null;
    if (code?.index === 0) return code[0];
  }
  const prose = withoutCodeSpans(
    tokens
      .filter((token) => token.type !== "code")
      .map((token) => token.raw)
      .join(""),
  );
  return JSX_ATTRIBUTE.exec(prose.replace(/<!--[\s\S]*?-->/g, ""))?.[0] ?? null;
}

/** Work already done for this text, so opening it again repeats none of it. */
export interface OpenHints {
  /**
   * The baseline this text was saved or changed from. A block whose source is
   * unchanged keeps its parse and its passed stability check: both depend only on
   * that source. Its nodes must come from `codec`'s schema.
   */
  previous?: Baseline;
  /** A parse of the body already made with `codec` (a save's final proof). Used only for that exact body. */
  parsed?: Proof | null;
  /** The document this text was saved from. A reference whose definition was deleted there stays one here. */
  doc?: PMNode;
  /** Names of references that are defined in a part of the file that isn't here. */
  outside?: readonly string[];
}

export interface Proof {
  body: string;
  doc: PMNode;
  /** codec.serialize of the doc's content nodes, when the save already made it. */
  canonical?: string;
}

/** Each one costs a parse of the whole file, and none of the 226 sample files has any. */
const MAX_MISPLACED_BLOCKS = 5;

const sourceNode = (raw: string, codec: MarkdownCodec) => codec.schema.nodes.rawTextBlock!.create({ raw, kind: "source" });
const isSource = (nodes: readonly PMNode[]) => nodes[0]?.attrs.kind === "source";

/** The first segment that isn't in `nodes` as it is by itself; null when there is only something else at the end. */
function firstDifference(segments: readonly Segment[], nodes: readonly PMNode[]): Segment | "none" | null {
  let at = 0;
  for (const segment of segments) {
    if (!sameNodes(segment.nodes, nodes.slice(at, at + segment.nodes.length))) return segment;
    at += segment.nodes.length;
  }
  return at === nodes.length ? "none" : null;
}

/** An MDX file, or a file with MDX code in it: Docusaurus has that in .md files. */
export function openFile(text: string, path: string, allMdx = false): Opened {
  const opened = openDocument(text, sharedCodec(allMdx || /\.mdx$/i.test(path)));
  return !opened.ok && opened.reason === "mdx" ? openDocument(text, sharedCodec(true)) : opened;
}

const labelsKey = (context: ParseContext) => [...(context.labels ?? [])].sort().join("\n");

export function openDocument(text: string, codec: MarkdownCodec = sharedCodec(), hints: OpenHints = {}): Opened {
  if (utf8Length(text) > MAX_RICH_BYTES) return { ok: false, reason: "too-large" };
  const parts = splitFile(text);
  const { tokens, links } = codec.lex(parts.body);
  if (tokens.map((token) => token.raw).join("") !== parts.body) return { ok: false, reason: "unparseable" };
  if (!codec.mdx && mdxIn(tokens) !== null) return { ok: false, reason: "mdx" };

  const outside = hints.outside ?? hints.previous?.outside;
  const missing = [...(outside ?? []), ...(hints.doc ? contextOf(contentNodes(hints.doc)).file.labels! : [])];
  const sources = new Set<string>();
  const context: ParseContext = { labels: new Set([...Object.keys(links), ...missing]), sources };
  const labels = labelsKey(context);

  const known = new Map<string, PMNode[]>();
  for (const { raw, nodes } of hints.previous?.segments ?? []) if (hints.previous!.labels === labels || !raw.includes("[")) known.set(raw, nodes);

  let lead = "";
  const segments: Segment[] = [];
  for (const token of tokens) {
    // Some tokenizers (the task list's) take the blank lines before their block. They
    // belong to the gap before it: a block's source starts with the block, so an edited
    // neighbour's blank line is never added to one the block brings along.
    const gap = token.type === "space" ? token.raw.length : (LEADING_BLANK_LINES.exec(token.raw)?.[0].length ?? 0);
    const last = segments[segments.length - 1];
    if (gap > 0) {
      if (last) last.trail += token.raw.slice(0, gap);
      else lead += token.raw.slice(0, gap);
    }
    const raw = token.raw.slice(gap);
    if (!raw) continue;
    // A block reused from `previous` passed the check below with the same source, or is kept as its source.
    let nodes = known.get(raw);
    if (!nodes) {
      nodes = contentNodes(codec.parse(raw, context));
      // Every block must survive serialize → parse, or editing it would lose content. One
      // that doesn't is kept as its source text: shown, not editable, and saved as it is.
      const survives = (block: PMNode[]) => {
        const source = block.map((node) => serializeBlock(node, codec, context)).join("\n\n");
        // Written as it is in the file, which is what `nodes` were just read from.
        return source === blockSource(raw) || equivalent(contentNodes(codec.parse(source, context)), nodes!);
      };
      if (nodes.length > 0 && !survives(nodes) && !survives(nodes.map(plain))) {
        nodes = [sourceNode(blockSource(raw), codec)];
      }
    }
    if (nodes.length === 0) {
      if (last) last.trail += raw;
      else lead += raw;
    } else {
      if (isSource(nodes)) sources.add(blockSource(raw));
      segments.push({ raw, trail: "", nodes });
    }
  }

  let doc = hints.parsed?.body === parts.body ? hints.parsed.doc : codec.parse(parts.body, { labels: missing, sources });
  let docNodes = contentNodes(doc);
  // A block can read differently by itself than in the file. It's kept as its source, too.
  for (let tries = 0; ; tries += 1) {
    const at = firstDifference(segments, docNodes);
    if (at === "none") break;
    if (at === null || isSource(at.nodes) || tries === MAX_MISPLACED_BLOCKS) return { ok: false, reason: "structure" };
    const source = blockSource(at.raw);
    sources.add(source);
    for (const segment of segments) if (blockSource(segment.raw) === source) segment.nodes = [sourceNode(source, codec)];
    doc = codec.parse(parts.body, { labels: missing, sources });
    docNodes = contentNodes(doc);
  }

  segments.flatMap(({ nodes }) => nodes).forEach((node, i) => void (node.eq(docNodes[i]!) && writtenAs(node, docNodes[i]!)));

  const { body: _body, ...rest } = parts;
  return {
    ok: true,
    mdx: codec.mdx,
    body: parts.body,
    frontMatter: parts.frontMatter,
    doc,
    baseline: {
      parts: rest,
      original: text,
      lead,
      segments,
      canonical: (doc === hints.parsed?.doc ? hints.parsed.canonical : undefined) ?? codec.serialize(docNodes),
      endsWithNewline: parts.body === "" || parts.body.endsWith("\n"),
      labels,
      ...(outside && { outside }),
    },
  };
}

/**
 * The baseline of `opened`, for an editor loaded from `opened.doc.toJSON()`.
 *
 * ProseMirror compares node types by identity, so the shared parser's nodes never
 * `eq` an editor's own. Rather than parse the file a second time in the editor's
 * schema, take the editor's blocks: they are the same blocks, in the same order.
 * Null when the editor's document is not exactly what was parsed; never save then.
 */
export function adoptBaseline(opened: Editable, doc: PMNode): Baseline | null {
  if (doc !== opened.doc && JSON.stringify(doc.toJSON()) !== JSON.stringify(opened.doc.toJSON())) return null;
  const nodes = contentNodes(doc);
  contentNodes(opened.doc).forEach((node, i) => writtenAs(node, nodes[i]!));
  let at = 0;
  const segments = opened.baseline.segments.map((segment) => {
    const own = nodes.slice(at, at + segment.nodes.length);
    at += segment.nodes.length;
    return { ...segment, nodes: own };
  });
  return at === nodes.length ? { ...opened.baseline, segments } : null;
}

/** Each is the whole file, the newest first. While changes wait, the file from before all of them stays the first. */
const MAX_EARLIER = 5;

/**
 * The files to remember when another program replaces `baseline`, or ⌘Z goes past that. `waiting`: changes
 * from before wait to be kept or undone, so the first stays the first.
 */
export function earlierThan({ earlier = [], suggested: _suggested, ...baseline }: Baseline, waiting: boolean): Baseline[] {
  const others = earlier.filter(({ original }) => original !== baseline.original);
  if (!waiting || !earlier.length) return [baseline, ...others].slice(0, MAX_EARLIER);
  if (others[0] !== earlier[0]) return earlier;
  return [others[0]!, baseline, ...others.slice(1)].slice(0, MAX_EARLIER);
}

/** When everything other programs changed was undone: the file as it was before, line ends included. Front matter isn't in the document, so it stays as it is now. */
function undoneFile(current: readonly PMNode[], { earlier = [], parts }: Baseline): { body: string; text: string } | null {
  const before = earlier.find((file) => sameNodes(file.segments.flatMap((segment) => segment.nodes), current));
  if (!before) return null;
  const body = before.lead + before.segments.map(({ raw, trail }) => raw + trail).join("");
  return { body, text: joinFile({ ...before.parts, frontMatter: parts.frontMatter }, body, before.original) };
}

/**
 * `doc` as its own sources read now, when that differs. A block that uses `[name]` reads differently
 * once the line that says where it goes comes back, though its source is the same.
 */
export function readAgain(doc: PMNode, baseline: Baseline, codec: MarkdownCodec): Editable | null {
  const opened = openDocument(unprovenText(doc, baseline, codec), codec, { previous: baseline, doc });
  return opened.ok && !equivalent(contentNodes(opened.doc), contentNodes(doc)) ? opened : null;
}

/** The file's text for `doc`, before any check that it reads back the same. Not for writing. */
export function unprovenText(doc: PMNode, baseline: Baseline, codec: MarkdownCodec): string {
  return joinFile(baseline.parts, reusedBody(contentNodes(doc).map(withAddresses), baseline, codec), baseline.original);
}

/** The full file text for `doc`. Untouched blocks keep their original bytes. */
export function saveDocument(doc: PMNode, baseline: Baseline, codec: MarkdownCodec = sharedCodec()): string {
  return saveWithProof(doc, baseline, codec).text;
}

export interface Saved {
  text: string;
  /** The parse of the new body that the final proof made; pass it to openDocument as `parsed`. */
  proof: Proof | null;
  /** False: `text` reads back differently from the document. Don't write it without asking. */
  proven: boolean;
}

/** The file when nothing in its text changed. Its front matter isn't in the document, and can be another by now. */
function unchanged({ original, parts, lead, segments }: Baseline): string {
  if (splitFile(original).frontMatter === parts.frontMatter) return original;
  return joinFile(parts, lead + segments.map(({ raw, trail }) => raw + trail).join(""), original);
}

/** saveDocument, also returning the parse its final "re-parses equivalent" proof made. */
export function saveWithProof(doc: PMNode, baseline: Baseline, codec: MarkdownCodec = sharedCodec()): Saved {
  const nodes = contentNodes(doc);
  const current = nodes.map(withAddresses);
  const saved = saveNodes(current, baseline, codec);
  return saved.proven || sameNodes(nodes, current) ? saved : saveNodes(nodes, baseline, codec);
}

function saveNodes(current: PMNode[], baseline: Baseline, codec: MarkdownCodec): Saved {
  const serialized = codec.serialize(current);
  // The same text can still hide a change Markdown can't write, such as a heading in a table cell.
  const sameText = serialized === baseline.canonical;
  if (sameText && equivalent(baseline.segments.flatMap((segment) => segment.nodes), current)) return { text: unchanged(baseline), proof: null, proven: true };
  const prove = (body: string) => {
    const { doc: parsed, ok, same } = proveBody(body, current, codec);
    return ok ? { body, doc: parsed, same } : null;
  };
  const undone = undoneFile(current, baseline);
  const merged = undone?.body ?? reusedBody(current, baseline, codec);
  let proven = prove(merged);
  if (!proven) {
    const reused = reusedBody(current, baseline, codec, { wholeBlocks: true });
    const spaced = reusedBody(current, baseline, codec, { wholeBlocks: true, blankLines: true });
    proven =
      (reused === merged ? null : prove(reused)) ??
      (spaced === reused ? null : prove(spaced)) ??
      prove(withNewline(serializeBlocks(current.map(plain), codec, contextOf(current).part), baseline.endsWithNewline));
    // Markdown has no way to write some edits, such as two numbered lists with nothing between them. The untouched blocks still keep their bytes, so only the edited one can come back different.
    if (!proven) return { text: sameText ? unchanged(baseline) : joinFile(baseline.parts, spaced, baseline.original), proof: null, proven: false };
  }
  // Equal nodes serialize to the same text, so the new baseline's canonical form is already known.
  return { text: undone?.body === proven.body ? undone.text : joinFile(baseline.parts, proven.body, baseline.original), proof: { body: proven.body, doc: proven.doc, canonical: proven.same ? serialized : undefined }, proven: true };
}

function withNewline(text: string, endsWithNewline: boolean): string {
  return text.replace(/\n*$/, endsWithNewline ? "\n" : "");
}

/** The end of a block's last line, and any blank lines below it. */
const LINE_ENDS = /\n(?:[ \t]*\n)*$/;
/** Longer blocks aren't parsed again only to save a blank line. */
const MAX_NEIGHBOURS = 50_000;

/**
 * Asks for the final proof somewhere else (a Web Worker). It answers for the blocks of
 * `doc`: whether `body` re-parses to equivalent blocks (`ok`), to equal ones (`same`),
 * and the canonical serialization of those blocks. Null: no answer; prove here instead.
 */
export type RemoteProof = (doc: PMNode, body: string) => Promise<ProofAnswer | null>;

export interface ProofAnswer {
  ok: boolean;
  same: boolean;
  serialized: string;
}

/** The final proof: `body` re-parses to blocks equivalent to `current`; `same` when they are equal, node for node. */
export function proveBody(body: string, current: readonly PMNode[], codec: MarkdownCodec): { doc: PMNode; ok: boolean; same: boolean } {
  const doc = codec.parse(body, contextOf(current).file);
  const parsed = contentNodes(doc);
  const ok = equivalent(parsed, current);
  return { doc, ok, same: ok && sameNodes(parsed, current) };
}

/**
 * saveWithProof, with the whole-document work (serializing every block, re-parsing the
 * new body, comparing) done by `remote`, off the main thread. Only edited blocks are
 * serialized here. The result is the one saveWithProof gives: the same checks in the
 * same order, made by the same code. Whenever the remote proof fails or gives no
 * answer, saveWithProof runs here, so `proven` always says what a proof found.
 */
export async function saveWithRemoteProof(doc: PMNode, baseline: Baseline, codec: MarkdownCodec, remote: RemoteProof): Promise<Saved> {
  const current = contentNodes(doc).map(withAddresses);
  // The baseline's own blocks, untouched: they serialize to its canonical form, so this is
  // the "unchanged" case of saveWithProof, found without serializing anything.
  if (baselineBlocks(current, baseline)) return { text: unchanged(baseline), proof: null, proven: true };
  const undone = undoneFile(current, baseline);
  const body = undone?.body ?? reusedBody(current, baseline, codec);
  const answer = await remote(doc, body).catch(() => null);
  if (!answer) return saveWithProof(doc, baseline, codec);
  // Not proven: the fallbacks (and their own proofs) run here, exactly as in saveWithProof.
  if (!answer.ok) return saveWithProof(doc, baseline, codec);
  if (answer.serialized === baseline.canonical) return { text: unchanged(baseline), proof: null, proven: true };
  const text = undone?.text ?? joinFile(baseline.parts, body, baseline.original);
  // The proof's parse is equal to `current`, so `current` stands in for it when re-baselining.
  // An equivalent but unequal parse isn't here; re-baselining then parses the body itself.
  if (!answer.same) return { text, proof: null, proven: true };
  return { text, proof: { body, doc: doc.type.create(doc.attrs, current), canonical: answer.serialized }, proven: true };
}

/** `current` is the very same nodes, in order, that the baseline's segments hold. */
function baselineBlocks(current: readonly PMNode[], baseline: Baseline): boolean {
  let i = 0;
  for (const segment of baseline.segments) {
    for (const node of segment.nodes) if (current[i++] !== node) return false;
  }
  return i === current.length;
}

/**
 * The body that keeps every untouched block's original source; not yet proven. The space
 * around an edited block stays as it was, too, where that still keeps the blocks apart.
 * `blankLines`: always one blank line there. `wholeBlocks`: don't keep parts of edited blocks.
 */
function reusedBody(current: PMNode[], baseline: Baseline, codec: MarkdownCodec, { blankLines = false, wholeBlocks = false } = {}): string {
  const { segments, earlier = [], suggested } = baseline;
  const context = contextOf(current).part;
  const original = segments.flatMap((segment, si) => segment.nodes.map((node, ni) => ({ node, si, ni })));
  const curToOrig = matchNodes(
    original.map((entry) => entry.node),
    current,
  );
  const origToCur = new Array<number>(original.length).fill(-1);
  curToOrig.forEach((o, c) => {
    if (o >= 0) origToCur[o] = c;
  });

  // A segment is intact when all of its nodes survived, in order, next to each other.
  const intact: boolean[] = [];
  let offset = 0;
  for (const segment of segments) {
    const first = origToCur[offset]!;
    intact.push(first >= 0 && segment.nodes.every((_, k) => origToCur[offset + k] === first + k));
    offset += segment.nodes.length;
  }

  const tools: MergeTools = { lex: (src) => codec.lex(src).tokens, write: (node) => serializeBlocks([node], codec, context), match: matchNodes };
  /** Edited nodes that are one block, from `c` to before `end`, with what's left of the list, table or quote they were. */
  const write = (c: number, end: number): string => {
    const nodes = current.slice(c, end);
    if (!wholeBlocks && nodes.length === 1) {
      // Last, this file itself: the block was moved, or copied.
      for (const file of [...(suggested ? [suggested] : []), ...earlier, baseline]) {
        const same = file.segments.find((segment) => segment.nodes.length === 1 && segment.nodes[0]!.eq(nodes[0]!));
        if (same) return same.raw.replace(LINE_ENDS, "");
      }
    }
    if (!wholeBlocks && mayContinue(nodes, nodes)) {
      let [from, to] = [c - 1, end];
      while (from >= 0 && curToOrig[from]! < 0) from -= 1;
      while (to < current.length && curToOrig[to]! < 0) to += 1;
      const near = original.slice(from < 0 ? 0 : curToOrig[from]! + 1, to < current.length ? curToOrig[to]! : original.length);
      const before = near.filter((entry) => entry.ni === 0).map((entry) => segments[entry.si]!).filter((segment) => mayContinue(segment.nodes, nodes));
      const inside = nodes.flatMap((node) => node.children);
      const kept = (segment: Segment) => matchNodes(segment.nodes.flatMap((node) => node.children), inside).filter((at) => at >= 0).length;
      const best = before.length > 1 ? before.map((segment) => ({ segment, count: kept(segment) })).reduce((a, b) => (b.count > a.count ? b : a)).segment : before[0];
      const text = best && mergeBlock(blockSource(best.raw), best.nodes, nodes, tools);
      if (text) return text;
    }
    return serializeBlocks(nodes, codec, context);
  };

  type Piece = { seg: number } | { nodes: PMNode[]; text: string };
  const pieces: Piece[] = [];
  let run: number[] = [];
  const endRun = () => {
    const starts = run.filter((c, i) => i === 0 || !continuesList(current[c - 1], current[c]!));
    const last = (run[run.length - 1] ?? 0) + 1;
    if (run.length) pieces.push({ nodes: run.map((c) => current[c]!), text: starts.map((c, i) => write(c, starts[i + 1] ?? last)).join("\n\n") });
    run = [];
  };
  for (let c = 0; c < current.length; ) {
    const o = curToOrig[c]!;
    const entry = o >= 0 ? original[o] : undefined;
    if (entry && entry.ni === 0 && intact[entry.si]) {
      endRun();
      pieces.push({ seg: entry.si });
      c += segments[entry.si]!.nodes.length;
    } else {
      run.push(c);
      c += 1;
    }
  }
  endRun();

  const written = pieces.map((piece) => ("seg" in piece ? segments[piece.seg]!.raw + segments[piece.seg]!.trail : piece.text));
  const end = segments.length - 1;
  const lineEnds = (seg: number) => (segments[seg] ? (LINE_ENDS.exec(segments[seg]!.raw + segments[seg]!.trail)?.[0] ?? "") : "");
  /** What goes between piece `i` and the next one, which wasn't below it before. */
  const gap = (i: number): string => {
    const above = pieces[i]!;
    const below = pieces[i + 1]!;
    if (blankLines) return "\n\n";
    // Around a deleted block, the larger of its two gaps stays.
    const gaps = ["seg" in above && above.seg < end ? lineEnds(above.seg) : "", "seg" in below ? lineEnds(below.seg - 1) : ""];
    const kept = gaps[0]!.length > gaps[1]!.length ? gaps[0]! : gaps[1]!;
    if (kept.length > 1) return kept;
    if (kept === "" || written[i]!.length + written[i + 1]!.length > MAX_NEIGHBOURS) return "\n\n";
    const blocks = [above, below].flatMap((piece) => ("seg" in piece ? segments[piece.seg]!.nodes : piece.nodes));
    const together = `${written[i]!.replace(LINE_ENDS, "")}\n${written[i + 1]!}`;
    return equivalent(contentNodes(codec.parse(together, context)), blocks) ? "\n" : "\n\n";
  };

  let out = baseline.lead;
  pieces.forEach((piece, i) => {
    const next = pieces[i + 1];
    const keepsNeighbour = "seg" in piece && (next ? "seg" in next && next.seg === piece.seg + 1 : piece.seg === end);
    if (keepsNeighbour) out += written[i]!;
    else if (next) out += written[i]!.replace(LINE_ENDS, "") + gap(i);
    else out += withNewline(written[i]!, baseline.endsWithNewline).replace(LINE_ENDS, (one) => (blankLines ? one : lineEnds(end) || one));
  });
  return out;
}

/** A block as Markdown, without the escapes the parser doesn't need. */
const serializeBlock = (node: PMNode, codec: MarkdownCodec, context: ParseContext) => removeNeedlessEscapes(codec.serialize([node]).replace(/\n+$/, ""), node, codec, context);

/** Serialize blocks one at a time, each in its own style where that reads back right. */
function serializeBlocks(nodes: readonly PMNode[], codec: MarkdownCodec, context: ParseContext): string {
  return nodes
    .map((node) => {
      const text = serializeBlock(node, codec, context);
      const usual = plain(node);
      return usual === node || equivalent(contentNodes(codec.parse(`${text}\n`, context)), [node]) ? text : serializeBlock(usual, codec, context);
    })
    .join("\n\n");
}

// `$$` alone on a line keeps its escape: it could start math that ends in another block.
// `&#120;` is a letter beside bold or italic (editor/markdown-manager.ts), dropped the same way.
const ESCAPE = /\\([\\[\]_*~`<&(:=]|[-+#>.)](?=[ \t\n]|$)|\$(?=\$[ \t]*[^ \t\n]))|(?<!\\)&#(\d{2,7});(?:(?<=[*~)\]>=]&#\d{2,7};)|(?=[*~[<=]))/g;
/**
 * Group tests that may fail before any group has paid for itself. Each one is a parse 0.1.0
 * didn't spend, so the parse limit is 0.1.0's plus this.
 */
export const SPARE_ESCAPE_PARSES = 10;
/** 0.1.0 tried all escapes at once, then one at a time, 40 at most. */
const LINEAR_ESCAPE_TRIES = 40;
/** The most parses one block may spend on dropping escapes; any escape not yet tried stays. */
export const MAX_ESCAPE_PARSES = LINEAR_ESCAPE_TRIES + SPARE_ESCAPE_PARSES;
/** Blocks remembered per codec, so saving the same edited block again costs no parse. */
export const ESCAPE_CACHE_SIZE = 256;

const escapeCache = new WeakMap<MarkdownCodec, Map<string, { node: PMNode; labels: string; out: string }>>();

// @tiptap/markdown escapes `[`, `]`, `_` … defensively (`> \[!NOTE\]`, `PLUGIN\_OVERVIEW`).
// Remove an escape only when the block still parses to the same node without it.
export function removeNeedlessEscapes(markdown: string, node: PMNode, codec: MarkdownCodec, context: ParseContext = {}): string {
  if (!/\\|&#/.test(markdown) || node.isAtom || node.type.spec.code) return markdown; // the others have their text as it is
  let cache = escapeCache.get(codec);
  if (!cache) escapeCache.set(codec, (cache = new Map()));
  // The same text can come from different nodes (the serializer drops some detail), so check the node too.
  const hit = cache.get(markdown);
  const labels = markdown.includes("[") ? labelsKey(context) : "";
  if (hit && hit.labels === labels && hit.node.eq(node)) return hit.out;
  const out = dropEscapes(markdown, node, codec, context);
  cache.delete(markdown);
  cache.set(markdown, { node, labels, out });
  if (cache.size > ESCAPE_CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return out;
}

/**
 * Settle the escapes left to right, a group per parse: when removing the group keeps the
 * block, they all go; when it changes the block, try its first half. Most escapes are
 * needless, so a block with n escapes and k needed ones costs about k·log2(n/k) parses
 * instead of one per escape. When a first half goes, the rest of the failed group is known
 * to fail, so it is split without a parse.
 *
 * A failed group settles nothing, so groups are paid from a credit: every parse that
 * settles more than one escape adds to it, a failed group takes one away, and a group is
 * tried only when its failure is covered. Without credit it goes one escape at a time, as
 * 0.1.0 did. So the settled escapes never fall more than SPARE_ESCAPE_PARSES behind the
 * parses, and within MAX_ESCAPE_PARSES at least as many escapes are settled, in the same
 * order, as 0.1.0 settled: never more are left in place. Dense blocks, where most escapes
 * are needed, end up one at a time; sparse ones go in a few big groups.
 */
function dropEscapes(markdown: string, node: PMNode, codec: MarkdownCodec, context: ParseContext): string {
  const between: string[] = [];
  const chars: string[] = [];
  const escaped: string[] = [];
  let last = 0;
  for (const match of markdown.matchAll(ESCAPE)) {
    if (codec.mdx && match[1] === "<") continue; // `<3` is an error there, and not only no tag
    between.push(markdown.slice(last, match.index));
    chars.push(match[1] ?? (Number(match[2]) > 0x10ffff ? match[0] : String.fromCodePoint(Number(match[2]))));
    escaped.push(match[0]);
    last = match.index + match[0].length;
  }
  between.push(markdown.slice(last));
  if (chars.length === 0) return markdown;

  const count = chars.length;
  const removed = new Array<boolean>(count).fill(false);
  /** The block with the removed escapes, and also those in [from, to). */
  const text = (from = 0, to = 0) => {
    let out = between[0]!;
    chars.forEach((char, i) => {
      out += (removed[i] || (i >= from && i < to) ? char : escaped[i]!) + between[i + 1]!;
    });
    return out;
  };
  let parses = 0;
  let credit = SPARE_ESCAPE_PARSES; // always SPARE + settled − parses
  /** Escapes before this one are settled: removed, or kept because the block needs them. */
  let at = 0;
  let kept = 0;
  /**
   * A fresh group after a settled one: sized so that it is likely to go whole, from how many
   * of the settled escapes were needed (ln 2 / rate). Where most are needed, that is one.
   */
  const fresh = () => Math.min(count, at + Math.max(1, Math.floor((0.69 * (at + 2)) / (kept + 1))));
  /** The next group to try is [at, end). */
  let end = count;
  /** When greater than `at`: removing [at, failedEnd) on top of `removed` is known to change the block. */
  let failedEnd = 0;
  while (at < count) {
    // A group known to fail is split for free; any other group needs credit to cover a failure.
    const to = end - at > 1 && credit < 1 && end !== failedEnd ? at + 1 : end;
    const known = failedEnd > at && to === failedEnd;
    let keeps = false;
    if (!known) {
      if (parses >= MAX_ESCAPE_PARSES) break;
      parses += 1;
      // With its newline: "```" on the last line is only a code fence when a line can follow it.
      keeps = equivalent(contentNodes(codec.parse(`${text(at, to)}\n`, context)), [node]);
    }
    if (keeps) {
      removed.fill(true, at, to);
      credit += to - at - 1;
      at = to;
      // Inside a failed group, the rest of it now gives exactly the text that failed.
      end = failedEnd > at ? failedEnd : fresh();
    } else if (to - at === 1) {
      // The block needs this escape. The failed group may have needed only this one, so
      // nothing is known about the rest.
      if (known) credit += 1;
      at = to;
      kept += 1;
      failedEnd = 0;
      end = fresh();
    } else {
      if (!known) credit -= 1;
      failedEnd = to;
      end = at + ((to - at) >> 1);
    }
  }
  return text();
}

/** The most cells an exact longest-common-subsequence table may have (256 KB, about 255 × 255 blocks). */
export const MAX_LCS_CELLS = 1 << 16;

/** A node, or anything else that can be compared like one (../opener/changes.ts). */
export interface Matchable {
  eq(other: Matchable): boolean;
  toJSON(): unknown;
}

interface Gap {
  oLo: number;
  oHi: number;
  cLo: number;
  cHi: number;
  byIdentity: boolean;
}

/**
 * For each current node, the index of the equal original node it continues, or -1.
 * Matches only increase, and every match is `eq`.
 *
 * Trim the shared prefix and suffix, which is where nearly all of a typical edit's
 * blocks are. A small middle gets an exact longest common subsequence. A large one
 * (edits far apart) is split by a patience diff: blocks that occur exactly once on
 * each side, kept in order, then each gap between them is matched the same way.
 * Untouched blocks are usually the very same objects as before, so they pair up by
 * identity; a structural key is the fallback. Time and memory stay near linear: no
 * table is ever larger than MAX_LCS_CELLS.
 */
export function matchNodes(original: readonly Matchable[], current: readonly Matchable[]): number[] {
  const result = new Array<number>(current.length).fill(-1);
  const work: Gap[] = [{ oLo: 0, oHi: original.length, cLo: 0, cHi: current.length, byIdentity: true }];
  for (let gap = work.pop(); gap; gap = work.pop()) {
    let { oLo, oHi, cLo, cHi } = gap;
    while (oLo < oHi && cLo < cHi && original[oLo]!.eq(current[cLo]!)) result[cLo++] = oLo++;
    while (oLo < oHi && cLo < cHi && original[oHi - 1]!.eq(current[cHi - 1]!)) result[--cHi] = --oHi;
    if (oLo === oHi || cLo === cHi) continue;
    if ((oHi - oLo + 1) * (cHi - cLo + 1) <= MAX_LCS_CELLS) {
      matchExactly(original, current, { oLo, oHi, cLo, cHi, byIdentity: false }, result);
      continue;
    }
    const anchors = uniquePairs(original, current, { oLo, oHi, cLo, cHi, byIdentity: gap.byIdentity });
    if (anchors.length > 0) {
      let o = oLo;
      let c = cLo;
      for (const [ao, ac] of anchors) {
        result[ac] = ao;
        work.push({ oLo: o, oHi: ao, cLo: c, cHi: ac, byIdentity: gap.byIdentity });
        o = ao + 1;
        c = ac + 1;
      }
      work.push({ oLo: o, oHi, cLo: c, cHi, byIdentity: gap.byIdentity });
    } else if (gap.byIdentity) {
      work.push({ oLo, oHi, cLo, cHi, byIdentity: false });
    } else {
      matchGreedily(original, current, { oLo, oHi, cLo, cHi, byIdentity: false }, result);
    }
  }
  return result;
}

/** Exact longest common subsequence of a gap small enough for a table. */
function matchExactly(original: readonly Matchable[], current: readonly Matchable[], gap: Gap, result: number[]): void {
  const n = gap.oHi - gap.oLo;
  const m = gap.cHi - gap.cLo;
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  const same = (i: number, j: number) => original[gap.oLo + i]!.eq(current[gap.cLo + j]!);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] = same(i, j) ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (same(i, j)) {
      result[gap.cLo + j] = gap.oLo + i;
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
      i += 1;
    } else {
      j += 1;
    }
  }
}

// Nodes never change, so a node's key never does either.
const structureKeys = new WeakMap<Matchable, string>();

function structureKey(node: Matchable): string {
  let key = structureKeys.get(node);
  if (key === undefined) {
    key = JSON.stringify(node.toJSON());
    structureKeys.set(node, key);
  }
  return key;
}

const keyOf = (byIdentity: boolean): ((node: Matchable) => unknown) => (byIdentity ? (node) => node : structureKey);

/** Equal pairs [original, current] whose key occurs once on each side, longest run in order. */
function uniquePairs(original: readonly Matchable[], current: readonly Matchable[], gap: Gap): Array<[number, number]> {
  const key = keyOf(gap.byIdentity);
  const inOriginal = new Map<unknown, number>();
  for (let o = gap.oLo; o < gap.oHi; o += 1) {
    const k = key(original[o]!);
    inOriginal.set(k, inOriginal.has(k) ? -1 : o);
  }
  const inCurrent = new Map<unknown, number>();
  for (let c = gap.cLo; c < gap.cHi; c += 1) {
    const k = key(current[c]!);
    if ((inOriginal.get(k) ?? -1) >= 0) inCurrent.set(k, inCurrent.has(k) ? -1 : c);
  }
  // Map order is insertion order, so these come in current order.
  const pairs: Array<[number, number]> = [];
  for (const [k, c] of inCurrent) {
    const o = inOriginal.get(k)!;
    if (c >= 0 && original[o]!.eq(current[c]!)) pairs.push([o, c]);
  }
  return longestIncreasing(pairs);
}

/** The longest subsequence of pairs whose original indexes increase (patience sorting). */
function longestIncreasing(pairs: ReadonlyArray<[number, number]>): Array<[number, number]> {
  const tails: number[] = [];
  const previous = new Array<number>(pairs.length);
  pairs.forEach(([o], index) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]!]![0] < o) lo = mid + 1;
      else hi = mid;
    }
    previous[index] = lo > 0 ? tails[lo - 1]! : -1;
    tails[lo] = index;
  });
  const out: Array<[number, number]> = [];
  for (let index = tails.length > 0 ? tails[tails.length - 1]! : -1; index >= 0; index = previous[index]!) out.push(pairs[index]!);
  return out.reverse();
}

/** A large gap with no unique blocks: match each current block to the next equal original one. */
function matchGreedily(original: readonly Matchable[], current: readonly Matchable[], gap: Gap, result: number[]): void {
  const at = new Map<string, number[]>();
  for (let o = gap.oLo; o < gap.oHi; o += 1) {
    const k = structureKey(original[o]!);
    const list = at.get(k);
    if (list) list.push(o);
    else at.set(k, [o]);
  }
  const cursor = new Map<string, number>();
  let next = gap.oLo;
  for (let c = gap.cLo; c < gap.cHi; c += 1) {
    const k = structureKey(current[c]!);
    const list = at.get(k);
    if (!list) continue;
    let index = cursor.get(k) ?? 0;
    while (index < list.length && list[index]! < next) index += 1;
    cursor.set(k, index);
    const o = list[index];
    if (o !== undefined && original[o]!.eq(current[c]!)) {
      result[c] = o;
      next = o + 1;
      cursor.set(k, index + 1);
    }
  }
}
