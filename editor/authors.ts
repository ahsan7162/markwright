// A line beside each block, or item of a list: blue where the user changed it last, green where
// something outside Markwright did. Only on screen, like the other marks.
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { withAddresses } from "../fidelity/addresses";
import { isContent, matchNodes, openDocument, type Baseline, type MarkdownCodec, type Matchable } from "../fidelity/document";
import { linesOf, partsOf, type Part } from "../fidelity/merge";
import type { Authors } from "../history/authors";
import { look, looksSame } from "./outside-changes";

/** `text`: the file they are of. */
export type FileAuthors = Authors & { text: string };
type Author = Authors["changes"][number];

const pluginKey = new PluginKey<DecorationSet>("bbmdAuthors");

export const AuthorLines = Extension.create({
  name: "bbmdAuthors",
  addProseMirrorPlugins: () => [
    new Plugin<DecorationSet>({
      key: pluginKey,
      state: {
        init: () => DecorationSet.empty,
        apply: (tr, lines) => (tr.getMeta(pluginKey) as DecorationSet | undefined) ?? lines.map(tr.mapping, tr.doc),
      },
      props: { decorations: (state) => pluginKey.getState(state) },
    }),
  ],
});

const compared = ({ node, checked }: Part): Matchable & { node: PMNode; checked: boolean | null } => ({
  node,
  checked,
  eq: (other) => checked === (other as Part & Matchable).checked && looksSame(node, (other as Part & Matchable).node),
  toJSON: () => [checked, look(node)],
});

/** Each part of the file, as it is there, with who changed it last. */
export type Known = { part: ReturnType<typeof compared>; author: Author | null }[];

/** `baseline`: of the text in the editor, which may have unsaved edits. */
export function readAuthors({ text, lines, changes }: FileAuthors, baseline: Baseline, codec: MarkdownCodec): Known {
  if (baseline.original !== text) {
    const opened = openDocument(text, codec, { previous: baseline });
    if (!opened.ok) return [];
    baseline = opened.baseline;
  }
  const source = text.split(/\r\n|\r|\n/);
  const count = (part: string) => part.split("\n").length - 1;
  let first = count(baseline.parts.frontMatter) + count(baseline.lead);
  return baseline.segments.flatMap(({ raw, trail, nodes }) => {
    const start = first;
    first += count(raw + trail);
    const parts = partsOf(nodes);
    const at = linesOf(raw.replace(/\n+$/, ""), nodes, (src) => codec.lex(src).tokens);
    return parts.map((part, i) => {
      const [from, to] = at[i]!;
      let latest = -1;
      for (let line = start + from; line <= start + to; line += 1) {
        const change = source[line]?.trim() ? lines[line]! : -1;
        if (change >= 0 && (latest < 0 || change < latest)) latest = change;
      }
      return { part: compared(part), author: changes[latest] ?? null };
    });
  });
}

/** When the user made what the file doesn't have yet. */
const since = new WeakMap<PMNode, number>();
const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const TITLES = {
  you: (at: string) => `Last changed by you, ${at}`,
  outside: (at: string) => `Last changed outside Markwright, seen ${at}`,
};

export function clearAuthors(view: EditorView) {
  if (pluginKey.getState(view.state) !== DecorationSet.empty) view.dispatch(view.state.tr.setMeta(pluginKey, DecorationSet.empty));
}

/** Put the lines where they belong now. What the file doesn't have is the user's. */
export function placeAuthors(view: EditorView, known: Known) {
  const { doc } = view.state;
  const parts = partsOf(doc.children).filter(({ node }) => isContent(node));
  const matched = matchNodes(known.map(({ part }) => part), parts.map((part) => compared({ ...part, node: withAddresses(part.node) })));
  const lines = parts.flatMap(({ node, at }, i) => {
    let author: Author | null;
    if (matched[i]! >= 0) author = known[matched[i]!]!.author;
    else {
      if (!since.has(node)) since.set(node, Date.now());
      author = { who: "you", at: since.get(node)!, after: false };
    }
    if (!author) return [];
    const when = time.format(author.at);
    return Decoration.node(at, at + node.nodeSize, { class: `bbmd-by-${author.who}`, title: author.after ? `Last changed outside Markwright, after ${when}` : TITLES[author.who](when) });
  });
  view.dispatch(view.state.tr.setMeta(pluginKey, DecorationSet.create(doc, lines)));
}
