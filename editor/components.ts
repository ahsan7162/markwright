// The components of an MDX file, drawn as what they are: `<Note>` and `</Note>` as one callout around the blocks between
// them. In the document each tag is still a block of its own (nodes/raw-text.ts), so all else goes on as it was.
import { Extension } from "@tiptap/core";
import type { DOMOutputSpec, Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { ReplaceStep } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { bracesEnd, readTag, type Tag } from "./mdx";
import { EXTERNAL } from "./notes";
import { isTyping } from "./outside-changes";

/** The tags and `{code}` in a piece of the kind "tag", in order. */
export function tagsIn(raw: string): (Tag | string)[] {
  const parts: (Tag | string)[] = [];
  for (let at = 0; at < raw.length; ) {
    const end = raw[at] === "{" ? bracesEnd(raw, at) : -1;
    const tag = raw[at] === "<" ? readTag(raw, at) : null;
    if (tag) parts.push(tag);
    else if (end > 0) parts.push(raw.slice(at, end));
    at = tag?.end ?? (end > 0 ? end : at + 1);
  }
  return parts;
}

const settingOf = (tag: Tag, name: string) => tag.settings.find((setting) => setting.name === name && setting.kind === "text")?.value;

const CALLOUTS: Record<string, string> = { note: "note", info: "note", tip: "tip", success: "tip", check: "tip", important: "important", idea: "tip", warning: "warning", warn: "warning", danger: "caution", caution: "caution", error: "caution" };
/** A callout's color, by its name or its type. */
export function calloutOf(tag: Tag): string | null {
  const name = tag.name.toLowerCase();
  if (Object.hasOwn(CALLOUTS, name)) return CALLOUTS[name]!;
  if (!/^(?:callout|admonition|aside|alert)$/.test(name)) return null;
  return CALLOUTS[(settingOf(tag, "type") ?? settingOf(tag, "variant") ?? "note").toLowerCase()] ?? "note";
}

const GLYPHS: [RegExp, string][] = [
  [/tab/, "⊟"],
  [/^step$/, ""],
  [/step/, "≡"],
  [/card/, "▭"],
  [/accordion|^details$|expand|toggle/, "▾"],
  [/^(?:img|image|figure|frame|video)$/, "▣"],
];
const TITLES = ["title", "label", "summary", "heading", "name", "value"];

/** A piece as the header of what it starts. `imageSrc`: the address to load a picture from. */
export function drawTags(raw: string, attrs: Record<string, unknown>, imageSrc: (src: string) => string): DOMOutputSpec {
  const parts = tagsIn(raw);
  const starts = parts.filter((part) => typeof part === "string" || !part.closes);
  const first = parts.find((part) => typeof part !== "string");
  const callout = first && calloutOf(first);
  const name = first?.name.toLowerCase() ?? "";
  const rows: DOMOutputSpec[] = [];
  let depth = 0;
  for (const part of parts) {
    if (typeof part === "string") {
      rows.push(["div", { class: "bbmd-tag-row bbmd-tag-code", style: `--bbmd-depth: ${depth}` }, part]);
      continue;
    }
    if (part.closes) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    const title = TITLES.map((setting) => settingOf(part, setting)).find(Boolean);
    const others = part.settings.filter(({ kind, value }) => !title || value !== title || kind !== "text");
    const glyph = calloutOf(part) ? "ⓘ" : (GLYPHS.find(([names]) => names.test(part.name.toLowerCase()))?.[1] ?? "◇");
    rows.push([
      "div",
      { class: "bbmd-tag-row", style: `--bbmd-depth: ${depth}` },
      ["span", { class: "bbmd-tag-glyph" }, glyph],
      ["span", { class: "bbmd-tag-name" }, part.name || "Group"],
      ...(title ? [["span", { class: "bbmd-tag-title" }, title] as DOMOutputSpec] : []),
      ...others.map(({ name: setting, kind, value }): DOMOutputSpec => ["span", { class: "bbmd-tag-setting" }, kind === null ? setting : `${setting ? `${setting}: ` : ""}${kind === "code" ? `{${value}}` : value}`]),
    ]);
    const src = /^(?:img|image)$/i.test(part.name) ? settingOf(part, "src") : undefined;
    if (src) rows.push(["img", { src: imageSrc(src), alt: settingOf(part, "alt") ?? "", class: "bbmd-tag-image", loading: "lazy" }]);
    if (!part.alone) depth += 1;
  }
  const look = starts.length ? `bbmd-tag${callout ? ` bbmd-callout-${callout}` : ""} bbmd-tag-is-${name.replace(/[^a-z\d]/g, "-")}` : "bbmd-tag bbmd-tag-end";
  return ["div", { ...attrs, class: `${String(attrs.class)} ${look}`, title: raw }, ...(starts.length ? rows : [["div", { class: "bbmd-tag-row" }, `end of ${first?.name || "group"}`] as DOMOutputSpec])];
}

export interface Pair {
  tag: Tag;
  open: number;
  close: number;
}
interface State {
  pairs: Pair[];
  /** Tags whose other half isn't there. */
  single: Set<number>;
  marks: DecorationSet;
}

const known = new WeakMap<PMNode, boolean>();
/** Whether `node` is a tag, or has some. */
function hasTags(node: PMNode): boolean {
  let has = known.get(node);
  if (has === undefined) known.set(node, (has = node.attrs.kind === "tag" || (!node.isTextblock && node.children.some(hasTags))));
  return has;
}

const MAX_DEPTH = 6;

function read(doc: PMNode): State {
  const pairs: Pair[] = [];
  const single = new Set<number>();
  const marks: Decoration[] = [];
  // Both tags of a pair are in the same block.
  const look = (parent: PMNode, start: number) => {
    if (!hasTags(parent)) return;
    const open: { tag: Tag; at: number }[] = [];
    const inside: { at: number; end: number; depth: number }[] = [];
    parent.forEach((node, offset) => {
      const at = start + offset;
      let depth = open.length;
      if (node.attrs.kind === "tag") {
        for (const tag of tagsIn(node.attrs.raw)) {
          if (typeof tag === "string" || tag.alone) continue;
          if (!tag.closes) open.push({ tag, at });
          else if (open.at(-1)?.tag.name === tag.name) {
            const last = open.pop()!;
            if (last.at !== at) pairs.push({ tag: last.tag, open: last.at, close: at });
          } else single.add(at);
        }
        depth = Math.min(depth, open.length);
      } else look(node, at + 1);
      if (depth) {
        const color = open.slice(0, depth).map(({ tag }) => calloutOf(tag)).filter(Boolean).at(-1);
        inside.push({ at, end: at + node.nodeSize, depth });
        marks.push(Decoration.node(at, at + node.nodeSize, { class: `bbmd-inside${color ? ` bbmd-callout-${color}` : ""}`, style: `--bbmd-depth: ${Math.min(depth, MAX_DEPTH)}` }));
      }
    });
    for (const { at } of open) single.add(at);
  };
  look(doc, 0);
  for (const at of single) marks.push(Decoration.node(at, at + doc.nodeAt(at)!.nodeSize, { class: "bbmd-tag-single", title: "Its other half isn't there. A site can't build this." }));
  return { pairs, single, marks: DecorationSet.create(doc, marks) };
}

const pluginKey = new PluginKey<State>("bbmdComponents");
export const componentPairs = (state: EditorState): readonly Pair[] => pluginKey.getState(state)?.pairs ?? [];

/** When one tag of a pair was deleted: without the other one, too. */
function withoutHalves(trs: readonly Transaction[], before: EditorState, now: EditorState): Transaction | null {
  if (!trs.some((tr) => tr.docChanged) || trs.some((tr) => tr.getMeta("history$") || tr.getMeta(EXTERNAL))) return null;
  const { single } = pluginKey.getState(now)!;
  if (!single.size) return null;
  const where = (at: number) => {
    for (const tr of trs) {
      const { pos, deletedAfter } = tr.mapping.mapResult(at);
      if (deletedAfter) return -1;
      at = pos;
    }
    return at;
  };
  const left = pluginKey.getState(before)!.pairs.flatMap(({ open, close }) => {
    const [a, b] = [where(open), where(close)];
    return a < 0 === b < 0 ? [] : [Math.max(a, b)];
  });
  const tr = now.tr;
  for (const at of [...new Set(left)].filter((one) => single.has(one)).sort((a, b) => b - a)) {
    const node = now.doc.nodeAt(at)!;
    if (tagsIn(node.attrs.raw).length === 1) tr.delete(at, at + node.nodeSize);
  }
  return tr.docChanged ? tr : null;
}

export const Components = Extension.create({
  name: "bbmdComponents",
  addProseMirrorPlugins: () => [
    new Plugin<State>({
      key: pluginKey,
      state: {
        init: (_, { doc }) => read(doc),
        apply(tr, state, { doc: before }) {
          if (!tr.docChanged) return state;
          if (isTyping(tr)) {
            const at = tr.doc.resolve((tr.steps[0] as ReplaceStep).from).index(0);
            if (![before, tr.doc].some((doc) => hasTags(doc.child(at)))) {
              const to = (pos: number) => tr.mapping.map(pos);
              return { pairs: state.pairs.map(({ tag, open, close }) => ({ tag, open: to(open), close: to(close) })), single: new Set([...state.single].map(to)), marks: state.marks.map(tr.mapping, tr.doc) };
            }
          }
          return read(tr.doc);
        },
      },
      appendTransaction: withoutHalves,
      props: { decorations: (state) => pluginKey.getState(state)?.marks },
    }),
  ],
});
