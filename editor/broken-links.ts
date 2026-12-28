// A line under each link to a file or a heading that isn't there. Only on screen.
import { Extension } from "@tiptap/core";
import type { Fragment, Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import type { ReplaceStep } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { isTyping } from "./outside-changes";
import { hasName, headingsOf, nameIn } from "./headings";

export interface LinkIdea {
  href: string;
  label: string;
  hint: string;
}
/** What the opener knows of the files around this one. */
export interface Links {
  /** Files, or the headings of one, for what is typed so far. */
  suggest(typed: string): Promise<LinkIdea[]>;
  /** Which of these lead nowhere. Only when that is certain. */
  missing(hrefs: string[]): Promise<Set<string>>;
}

const REST_MS = 500;
type Broken = ReadonlySet<string>;
const pluginKey = new PluginKey<{ broken: Broken; marks: DecorationSet }>("bbmdBrokenLinks");

function eachLink(doc: PMNode | Fragment, visit: (href: string, from: number, to: number) => void) {
  doc.descendants((node, at) => {
    const href = node.isInline && node.marks.find(({ type }) => type.name === "link")?.attrs.href;
    if (href) visit(String(href), at, at + node.nodeSize);
  });
}

/** Such as a pasted one, or a letter typed in one. */
function bringsLink(tr: Transaction): boolean {
  let found = false;
  eachLink((tr.steps[0] as ReplaceStep).slice.content, () => void (found = true));
  return found;
}

function draw(doc: PMNode, broken: Broken): DecorationSet {
  if (!broken.size) return DecorationSet.empty;
  const marks: Decoration[] = [];
  eachLink(doc, (href, from, to) => {
    if (broken.has(href)) marks.push(Decoration.inline(from, to, { class: "bbmd-broken-link", title: href.startsWith("#") ? "No heading has this name" : "There is nothing at this address" }));
  });
  return DecorationSet.create(doc, marks);
}

export const BrokenLinks = Extension.create<{ missing: Links["missing"] }>({
  name: "bbmdBrokenLinks",
  addProseMirrorPlugins() {
    const { missing } = this.options;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let run = 0;
    async function look(view: EditorView) {
      if (view.composing) return rest(view);
      const now = ++run;
      const hrefs = new Set<string>();
      eachLink(view.state.doc, (href) => hrefs.add(href));
      const here = [...hrefs].filter((href) => href.startsWith("#"));
      const headings = here.length ? headingsOf(view.state.doc) : [];
      const broken = new Set(here.filter((href) => nameIn(href) !== null && !hasName(headings, nameIn(href)!)));
      const others = [...hrefs].filter((href) => !href.startsWith("#"));
      if (others.length) for (const href of await missing(others)) broken.add(href);
      if (view.isDestroyed || now !== run) return;
      const before = pluginKey.getState(view.state)!.broken;
      if (before.size !== broken.size || [...broken].some((href) => !before.has(href))) view.dispatch(view.state.tr.setMeta(pluginKey, broken));
    }
    function rest(view: EditorView) {
      clearTimeout(timer);
      timer = setTimeout(() => void look(view), REST_MS);
    }
    return [
      new Plugin<{ broken: Broken; marks: DecorationSet }>({
        key: pluginKey,
        state: {
          init: () => ({ broken: new Set(), marks: DecorationSet.empty }),
          apply(tr, now) {
            const broken = (tr.getMeta(pluginKey) as Broken | undefined) ?? now.broken;
            if (broken === now.broken && isTyping(tr) && !bringsLink(tr)) return { broken, marks: now.marks.map(tr.mapping, tr.doc) };
            return tr.docChanged || broken !== now.broken ? { broken, marks: draw(tr.doc, broken) } : now;
          },
        },
        props: {
          decorations: (state) => pluginKey.getState(state)!.marks,
          handleDOMEvents: {
            // Someone may have made the file meanwhile.
            focus: (view) => (rest(view), false),
          },
        },
        view(view) {
          rest(view);
          return {
            update: (now, before) => void (now.state.doc !== before.doc && rest(now)),
            destroy: () => clearTimeout(timer),
          };
        },
      }),
    ];
  },
});
