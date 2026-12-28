// Find and replace in the document. What is kept as its source, such as `[text][name]` or raw HTML,
// is found by that source, but only the source view can change it.
import { Extension } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { CALLOUT_MARKER } from "./callouts";
import { readAddress } from "./marked";
import { entityCharacter } from "./nodes/raw-text";
import { insteadOf, ruleOf, type Query } from "./query";

export type Search = Query;
interface Match {
  from: number;
  to: number;
  /** Kept as its source. One match, however often the text is in it. */
  fixed?: true;
}
interface State {
  search: Search | null;
  /** What each text block has, so that an edit reads only its own block again. */
  found: WeakMap<PMNode, Match[]>;
  matches: readonly Match[];
  /** The current one is the first from here on. */
  at: number;
  now: number;
  marks: DecorationSet;
}
/** `search`: a new one, or null to end it. `at`: go to the first match from here on. */
type Action = { search: Search | null } | { at: number };

const none = (): State => ({ search: null, found: new WeakMap(), matches: [], at: 0, now: -1, marks: DecorationSet.empty });
const pluginKey = new PluginKey<State>("bbmdFind");

/** Every match is counted, but only this many before and after the current one are marked: "e" can be 100,000 times in a file. */
export const NEAR = 500;

/** A space also finds a line break within a paragraph, which looks like one. */
const patternOf = (search: Search) => ruleOf(search, true)!;

/** Where the matches are in the content of a text block. `quoted`: in a quote, where `[!NOTE]` makes a callout. */
function matchesIn(block: PMNode, pattern: RegExp, quoted: boolean): Match[] {
  const matches: Match[] = [];
  let text = ""; // one character for each position
  block.forEach((node, at) => {
    const character = node.attrs.kind === "entity" ? entityCharacter(node.attrs.raw) : "";
    text += node.isText ? node.text! : character.length === 1 ? character : "\uFFFC".repeat(node.nodeSize);
    if (node.attrs.raw && node.attrs.kind !== "entity" && node.attrs.raw.search(pattern) >= 0) matches.push({ from: at, to: at + node.nodeSize, fixed: true });
  });
  // Not a part of `[!NOTE]`: with another word in it, the callout would be gone. All of it is meant.
  const marker = quoted ? (CALLOUT_MARKER.exec(text)?.[0].length ?? 0) : 0;
  for (const { 0: word, index } of text.matchAll(pattern)) if (word && (index >= marker || (index === 0 && word.length >= marker))) matches.push({ from: index, to: index + word.length });
  return matches.sort((a, b) => a.from - b.from);
}

function findAll(doc: PMNode, search: Search, found: State["found"]): Match[] {
  const pattern = patternOf(search);
  const matches: Match[] = [];
  doc.descendants((node, pos, parent) => {
    if (node.isTextblock) {
      let inside = found.get(node);
      if (!inside) found.set(node, (inside = matchesIn(node, pattern, parent?.type.name === "blockquote")));
      for (const { from, to, fixed } of inside) matches.push({ from: pos + 1 + from, to: pos + 1 + to, fixed });
    } else if (node.isAtom && node.attrs.raw && node.attrs.raw.search(pattern) >= 0) matches.push({ from: pos, to: pos + node.nodeSize, fixed: true });
    return !node.isTextblock;
  });
  return matches;
}

function draw(doc: PMNode, matches: readonly Match[], now: number): DecorationSet {
  const marks: Decoration[] = [];
  for (let i = Math.max(0, now - NEAR); i < Math.min(matches.length, now + NEAR); i += 1) {
    const { from, to, fixed } = matches[i]!;
    const attributes = { class: i === now ? "bbmd-found bbmd-found-now" : "bbmd-found" };
    marks.push(fixed ? Decoration.node(from, to, attributes) : Decoration.inline(from, to, attributes));
    if (i !== now || fixed) continue;
    // A diagram gives way to its source.
    const $from = doc.resolve(from);
    if ($from.parent.type.spec.code) marks.push(Decoration.node($from.before(), $from.after(), { class: "bbmd-found-in" }));
  }
  return DecorationSet.create(doc, marks);
}

export const Find = Extension.create({
  name: "bbmdFind",
  addProseMirrorPlugins: () => [
    new Plugin<State>({
      key: pluginKey,
      state: {
        init: none,
        apply(tr, state) {
          const action = tr.getMeta(pluginKey) as Action | undefined;
          if (!action && !(tr.docChanged && state.search)) return state;
          const anew = !!action && "search" in action;
          const search = anew ? action.search : state.search;
          if (!search?.text) return state.search ? none() : state;
          const at = action && "at" in action ? action.at : state.search ? tr.mapping.map(state.at) : tr.selection.from;
          const found = anew ? new WeakMap() : state.found;
          const matches = anew || tr.docChanged ? findAll(tr.doc, search, found) : state.matches;
          const next = matches.findIndex(({ from }) => from >= at);
          const now = next < 0 && matches.length ? 0 : next;
          return { search, found, matches, at, now, marks: draw(tr.doc, matches, now) };
        },
      },
      props: { decorations: (state) => pluginKey.getState(state)?.marks },
    }),
  ],
});

export function foundIn(state: EditorState) {
  const { matches, now } = pluginKey.getState(state)!;
  return { total: matches.length, now, fixed: matches[now]?.fixed ?? false };
}

/** Bring the current match on the screen. The editor itself scrolls only while it has the focus. */
const show = (view: EditorView) => view.dom.querySelector(".bbmd-found-now")?.scrollIntoView({ block: "center" });

function run(view: EditorView, tr: Transaction, action: Action) {
  view.dispatch(tr.setMeta(pluginKey, action));
  show(view);
}

export const find = (view: EditorView, search: Search | null) => run(view, view.state.tr, { search });

export function goToMatch(view: EditorView, by: 1 | -1) {
  const { matches, now } = pluginKey.getState(view.state)!;
  if (matches.length) run(view, view.state.tr, { at: matches[(now + by + matches.length) % matches.length]!.from });
}

/** End the search, with the current match selected. */
export function endFind(view: EditorView) {
  const { matches, now } = pluginKey.getState(view.state)!;
  const match = matches[now];
  const { tr, doc } = view.state;
  // A diagram's source stays open: the match is in it.
  view.dom.querySelector<HTMLElement>(".bbmd-code-diagram.bbmd-found-in .bbmd-diagram-edit")?.click();
  if (match) tr.setSelection(match.fixed ? NodeSelection.create(doc, match.from) : TextSelection.create(doc, match.from, match.to));
  view.dispatch(tr.setMeta(pluginKey, { search: null } satisfies Action));
  view.focus();
}

/** A step of its own for ⌘Z. No links from it: Tiptap would compare all steps with each other. */
const start = (view: EditorView) => closeHistory(view.state.tr).setMeta("preventAutolink", true);

/** The new text is as the first letter of the old: bold, a link. */
function put(tr: Transaction, { from, to }: Match, text: string): Transaction {
  const old = tr.doc.nodeAt(from)!;
  const link = old.marks.find((mark) => mark.type.name === "link");
  const follows = link && link.attrs.written !== "[" && readAddress(old.text!)?.href === link.attrs.href;
  const at = follows ? from - tr.doc.resolve(from).textOffset : from;
  if (text) tr.replaceWith(from, to, tr.doc.type.schema.text(text, old.marks));
  else tr.delete(from, to);
  // A link shown as its own address goes where its new text says. (The rule for typing does so only at the caret.)
  const now = follows ? tr.doc.nodeAt(at) : null;
  const address = now?.isText && link!.isInSet(now.marks) && readAddress(now.text!);
  return address && address.href !== link!.attrs.href ? tr.addMark(at, at + now!.nodeSize, link!.type.create({ ...link!.attrs, href: address.href })) : tr;
}

/** Replace the current match, and go to the next one after it. */
export function replaceMatch(view: EditorView, text: string) {
  const { matches, now, search } = pluginKey.getState(view.state)!;
  const match = matches[now];
  if (!match || match.fixed) return;
  const words = insteadOf(search!, view.state.doc.textBetween(match.from, match.to), text);
  run(view, put(start(view), match, words), { at: match.from + words.length });
}

/** What is kept as its source stays. */
export function replaceAll(view: EditorView, text: string): { replaced: number; left: number } {
  const { matches, search } = pluginKey.getState(view.state)!;
  const { doc } = view.state;
  const some = matches.filter(({ fixed }) => !fixed);
  if (some.length) view.dispatch(some.reduceRight((tr, match) => put(tr, match, insteadOf(search!, doc.textBetween(match.from, match.to), text)), start(view)));
  return { replaced: some.length, left: matches.length - some.length };
}
