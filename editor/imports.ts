// `@docs/guide.md` in a file for agents, shown as a link to that file, or as one that leads nowhere. Only on screen.
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

/** Whether each import has a file, by its path as written. One that isn't here stays plain text. */
export type Imports = ReadonlyMap<string, boolean>;

/** Documents and data. Without `./` or the like before it, `@name` is mostly a person, a team or a package. */
const DOCUMENT = /\.(?:md|markdown|mdc|txt|json|ya?ml|toml)$/i;
const WRITTEN = /(?<![^\s\uFFFC])@((?:\\ |[^\s`\\\uFFFC])+)/g;

export function importsIn(text: string): { path: string; from: number; to: number }[] {
  return Array.from(text.matchAll(WRITTEN), ({ 1: written, index }) => {
    const path = written!.replace(/[^\p{L}\p{N}/]+$/u, ""); // the end of a sentence, or a bracket
    return { path, from: index, to: index + 1 + path.length };
  }).filter(({ path }) => DOCUMENT.test(path) || (/^(?:\.{0,2}|~)\//.test(path) && /[^/]\.\w+$/.test(path)));
}

/** `@/components/x.ts` is how code names its own folder, too. */
export const mayBeCode = (path: string) => path.startsWith("/") && !DOCUMENT.test(path);

const found = new WeakMap<PMNode, ReturnType<typeof importsIn>>();
function importsOf(block: PMNode) {
  let imports = found.get(block);
  if (!imports) {
    // One character for each position. What is in code, or isn't text, imports nothing.
    const text = block.children.map((node) => (node.isText && !node.marks.some(({ type }) => type.spec.code) ? node.text! : "\uFFFC".repeat(node.nodeSize))).join("");
    imports = block.type.spec.code ? [] : importsIn(text);
    found.set(block, imports);
  }
  return imports;
}

function draw(doc: PMNode, imports: Imports): DecorationSet {
  if (imports.size === 0) return DecorationSet.empty;
  const marks: Decoration[] = [];
  doc.descendants((node, at) => {
    if (!node.isTextblock) return true;
    for (const { path, from, to } of importsOf(node)) {
      const there = imports.get(path);
      if (there === undefined) continue;
      marks.push(Decoration.inline(at + 1 + from, at + 1 + to, there ? { class: "bbmd-import", title: "⌘-click to open this file" } : { class: "bbmd-import-missing", title: "There is no file here" }, { path, there }));
    }
    return false;
  });
  return DecorationSet.create(doc, marks);
}

const pluginKey = new PluginKey<{ imports: Imports; marks: DecorationSet }>("bbmdImports");

export function showImports(view: EditorView, imports: Imports) {
  if (pluginKey.getState(view.state)!.imports !== imports) view.dispatch(view.state.tr.setMeta(pluginKey, imports));
}

export const ImportLinks = Extension.create<{ onOpen(path: string): void }>({
  name: "bbmdImports",
  addProseMirrorPlugins() {
    const { onOpen } = this.options;
    return [
      new Plugin<{ imports: Imports; marks: DecorationSet }>({
        key: pluginKey,
        state: {
          init: () => ({ imports: new Map(), marks: DecorationSet.empty }),
          apply(tr, now) {
            const imports = (tr.getMeta(pluginKey) as Imports | undefined) ?? now.imports;
            return tr.docChanged || imports !== now.imports ? { imports, marks: draw(tr.doc, imports) } : now;
          },
        },
        props: {
          decorations: (state) => pluginKey.getState(state)!.marks,
          handleClick(view, pos, event) {
            const mark = event.metaKey || event.ctrlKey ? pluginKey.getState(view.state)!.marks.find(pos, pos)[0] : undefined;
            if (!mark?.spec.there) return false;
            onOpen(mark.spec.path);
            return true;
          },
        },
      }),
    ];
  },
});
