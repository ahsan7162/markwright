// Syntax colours for code blocks, drawn as ProseMirror decorations.
//
// Tiptap's lowlight plugin highlights every code block in the file again whenever the
// cursor is in one, so each keystroke in a code block cost one highlight per code block.
// This plugin keeps the decorations it has and highlights only the code blocks a change
// touched. The colours are the same: the same lowlight classes on the same ranges.
//
// Grammars load on first use: each is its own chunk (`bb plugin build` puts dynamic imports
// in dist/chunks/), so a file without code blocks loads none. A block shows plain until its
// grammar arrives; then every editor that was waiting colours its blocks.
import CodeBlock from "@tiptap/extension-code-block";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { createLowlight, type LanguageFn } from "lowlight";
import { MANY_STEPS } from "./callouts";
import { guessLanguage } from "./guess-language";
import { treeOf } from "./tree";
import { written } from "./written";

interface Grammar {
  load: () => Promise<{ default: LanguageFn }>;
  aliases: readonly string[];
}

/**
 * The grammars, with every name a code fence may use for each: the grammar's own aliases
 * (a test checks them against highlight.js) and Markwright's extra ones (sh, zsh, toml…).
 */
export const GRAMMARS: Readonly<Record<string, Grammar>> = {
  bash: { load: () => import("highlight.js/lib/languages/bash"), aliases: ["sh", "zsh"] },
  c: { load: () => import("highlight.js/lib/languages/c"), aliases: ["h"] },
  cpp: { load: () => import("highlight.js/lib/languages/cpp"), aliases: ["cc", "c++", "h++", "hpp", "hh", "hxx", "cxx"] },
  csharp: { load: () => import("highlight.js/lib/languages/csharp"), aliases: ["cs", "c#"] },
  css: { load: () => import("highlight.js/lib/languages/css"), aliases: [] },
  diff: { load: () => import("highlight.js/lib/languages/diff"), aliases: ["patch"] },
  dockerfile: { load: () => import("highlight.js/lib/languages/dockerfile"), aliases: ["docker"] },
  go: { load: () => import("highlight.js/lib/languages/go"), aliases: ["golang"] },
  ini: { load: () => import("highlight.js/lib/languages/ini"), aliases: ["toml"] },
  java: { load: () => import("highlight.js/lib/languages/java"), aliases: ["jsp"] },
  javascript: { load: () => import("highlight.js/lib/languages/javascript"), aliases: ["js", "jsx", "mjs", "cjs"] },
  json: { load: () => import("highlight.js/lib/languages/json"), aliases: ["jsonc", "json5"] },
  kotlin: { load: () => import("highlight.js/lib/languages/kotlin"), aliases: ["kt", "kts", "ktm", "ktx"] },
  markdown: { load: () => import("highlight.js/lib/languages/markdown"), aliases: ["md", "mkdown", "mkd"] },
  php: { load: () => import("highlight.js/lib/languages/php"), aliases: [] },
  python: { load: () => import("highlight.js/lib/languages/python"), aliases: ["py", "gyp", "ipython"] },
  ruby: { load: () => import("highlight.js/lib/languages/ruby"), aliases: ["rb", "gemspec", "podspec", "thor", "irb"] },
  rust: { load: () => import("highlight.js/lib/languages/rust"), aliases: ["rs"] },
  shell: { load: () => import("highlight.js/lib/languages/shell"), aliases: ["console", "shellsession"] },
  sql: { load: () => import("highlight.js/lib/languages/sql"), aliases: [] },
  swift: { load: () => import("highlight.js/lib/languages/swift"), aliases: [] },
  typescript: { load: () => import("highlight.js/lib/languages/typescript"), aliases: ["ts", "tsx", "mts", "cts"] },
  xml: { load: () => import("highlight.js/lib/languages/xml"), aliases: ["html", "xhtml", "rss", "atom", "xjb", "xsd", "xsl", "plist", "wsf", "svg"] },
  yaml: { load: () => import("highlight.js/lib/languages/yaml"), aliases: ["yml"] },
};

const grammarOf = new Map<string, string>();
for (const [name, { aliases }] of Object.entries(GRAMMARS)) {
  grammarOf.set(name, name);
  for (const alias of aliases) grammarOf.set(alias, name);
}

export const lowlight = createLowlight();

const loads = new Map<string, Promise<void>>();
const failed = new Set<string>();
let inFlight = 0;
const whenIdle = new Set<() => void>();

function load(name: string): Promise<void> {
  let promise = loads.get(name);
  if (!promise) {
    inFlight += 1;
    promise = GRAMMARS[name]!.load()
      .then((module) => {
        lowlight.register(name, module.default);
        lowlight.registerAlias(name, [...GRAMMARS[name]!.aliases]);
      })
      .catch((error: unknown) => {
        // Its blocks stay plain text; nothing else depends on the colours.
        failed.add(name);
        console.warn(`Markwright could not load the ${name} code grammar`, error);
      })
      .finally(() => {
        inFlight -= 1;
        if (inFlight === 0) for (const listener of whenIdle) listener();
      });
    loads.set(name, promise);
  }
  return promise;
}

const settled = (name: string) => lowlight.registered(name) || failed.has(name);

/** Load every grammar: guessing an unlabelled block's language tries them all. */
export function loadAllGrammars(): Promise<void> {
  return Promise.all(Object.keys(GRAMMARS).map(load)).then(() => undefined);
}

/** Resolves once every grammar asked for so far has loaded (or failed to). */
export function grammarsSettled(): Promise<void> {
  return Promise.all(loads.values()).then(() => undefined);
}

/** What a block of plain text may be called. */
const PLAIN = new Set(["text", "txt", "plaintext", "tree"]);

interface Hast {
  value?: string;
  children?: Hast[];
  properties?: { className?: string[] };
}

/**
 * The decorations for the code block `node` at `pos`: its language's colours, or a guess
 * when it has none. A folder tree is drawn as one (./tree.ts). Null while a grammar it needs is loading (asking for it is a side effect).
 */
export function highlightBlock(node: PMNode, pos: number): Decoration[] | null {
  const code = node.textContent;
  const said = (node.attrs.language as string | null) || null;
  const folders = !said || PLAIN.has(said) ? treeOf(code) : null;
  if (folders) return [Decoration.node(pos, pos + node.nodeSize, { class: "bbmd-tree" }), ...folders.map(({ from, to, ...attrs }) => Decoration.inline(pos + 1 + from, pos + 1 + to, attrs))];
  const language = said || guessLanguage(code);
  let tree;
  if (language && lowlight.registered(language)) {
    tree = lowlight.highlight(language, code);
  } else {
    const name = language ? grammarOf.get(language.toLowerCase()) : undefined;
    if (name && !settled(name)) {
      void load(name);
      return null;
    }
    if (name) return []; // its grammar failed to load
    if (!Object.keys(GRAMMARS).every(settled)) {
      void loadAllGrammars();
      return null;
    }
    tree = lowlight.highlightAuto(code);
  }
  const decorations: Decoration[] = [];
  let from = pos + 1;
  const walk = (nodes: readonly Hast[], classes: readonly string[]) => {
    for (const child of nodes) {
      const own = child.properties?.className ? [...classes, ...child.properties.className] : classes;
      if (child.children) {
        walk(child.children, own);
      } else {
        const to = from + (child.value?.length ?? 0);
        if (own.length > 0) decorations.push(Decoration.inline(from, to, { class: own.join(" ") }));
        from = to;
      }
    }
  };
  walk(tree.children as Hast[], []);
  return decorations;
}

interface Highlighted {
  decorations: Decoration[];
  /** Some block is waiting for a grammar. */
  waiting: boolean;
}

function highlightDoc(doc: PMNode, name: string): Highlighted {
  const result: Highlighted = { decorations: [], waiting: false };
  doc.descendants((node, pos) => {
    if (node.type.name === name) {
      const decorations = highlightBlock(node, pos);
      if (decorations) for (const decoration of decorations) result.decorations.push(decoration);
      else result.waiting = true;
    }
    return !node.isTextblock;
  });
  return result;
}

/** Every code block's decorations, for a whole document (blocks whose grammar is ready). */
export function highlightAll(doc: PMNode, name = "codeBlock"): Decoration[] {
  return highlightDoc(doc, name).decorations;
}

/** The code blocks (position → node, in the new document) that a transaction changed or added. */
export function changedCodeBlocks(tr: Transaction, name = "codeBlock"): Map<number, PMNode> {
  const blocks = new Map<number, PMNode>();
  const size = tr.doc.content.size;
  const visit = (from: number, to: number) => {
    tr.doc.nodesBetween(Math.max(0, from), Math.min(size, to), (node, pos) => {
      if (node.type.name === name) blocks.set(pos, node);
      return !node.isTextblock;
    });
  };
  tr.steps.forEach((step, index) => {
    const later = tr.mapping.slice(index + 1);
    step.getMap().forEach((_oldStart, _oldEnd, newStart, newEnd) => visit(later.map(newStart, -1), later.map(newEnd, 1)));
    // An attribute or node-mark step changes the node at `pos` in place, with an empty map.
    const pos = (step as { pos?: unknown }).pos;
    if (typeof pos === "number") {
      const at = later.map(pos, 1);
      visit(at, at + 1);
    }
  });
  return blocks;
}

export interface CodeHighlightState {
  decorations: DecorationSet;
  /** Some block is shown plain until its grammar loads. */
  waiting: boolean;
}

export const codeHighlightKey = new PluginKey<CodeHighlightState>("bbmdCodeHighlight");
const GRAMMARS_LOADED = "grammars-loaded";

function wholeDoc(doc: PMNode, name: string): CodeHighlightState {
  const { decorations, waiting } = highlightDoc(doc, name);
  return { decorations: DecorationSet.create(doc, decorations), waiting };
}

export function codeHighlightPlugin(name = "codeBlock"): Plugin<CodeHighlightState> {
  return new Plugin<CodeHighlightState>({
    key: codeHighlightKey,
    state: {
      init: (_, { doc }) => wholeDoc(doc, name),
      apply(tr, value) {
        if (tr.getMeta(codeHighlightKey) === GRAMMARS_LOADED) return wholeDoc(tr.doc, name);
        if (!tr.docChanged) return value;
        if (tr.steps.length > MANY_STEPS) return wholeDoc(tr.doc, name);
        const mapped = value.decorations.map(tr.mapping, tr.doc);
        const changed = changedCodeBlocks(tr, name);
        if (changed.size === 0) return { decorations: mapped, waiting: value.waiting };
        const stale: Decoration[] = [];
        const fresh: Decoration[] = [];
        let waiting = value.waiting;
        for (const [pos, node] of changed) {
          for (const decoration of mapped.find(pos + 1, pos + node.nodeSize - 1)) stale.push(decoration);
          const decorations = highlightBlock(node, pos);
          if (decorations) for (const decoration of decorations) fresh.push(decoration);
          else waiting = true;
        }
        return { decorations: mapped.remove(stale).add(tr.doc, fresh), waiting };
      },
    },
    view(view) {
      // When the grammars in flight have arrived, colour the blocks that waited for them.
      const refresh = () => {
        if (inFlight === 0 && codeHighlightKey.getState(view.state)?.waiting) {
          view.dispatch(view.state.tr.setMeta(codeHighlightKey, GRAMMARS_LOADED).setMeta("addToHistory", false));
        }
      };
      whenIdle.add(refresh);
      // They may have arrived before this view existed: an editor's state can predate its view.
      const timer = setTimeout(refresh, 0);
      return {
        destroy() {
          whenIdle.delete(refresh);
          clearTimeout(timer);
        },
      };
    },
    props: {
      decorations: (state) => codeHighlightKey.getState(state)?.decorations,
    },
  });
}

/** Tiptap's code block (same schema and keys) with the highlighting above. */
export const HighlightedCodeBlock = CodeBlock.extend({
  addAttributes() {
    return { ...this.parent?.(), ...written };
  },
  // The original drops a block whose ``` is indented by a space or more: it didn't show in
  // the editor, and was gone from the file once the list around it was edited.
  parseMarkdown: (token, helpers) =>
    helpers.createNode("codeBlock", { language: token.lang || null, written: /^ *(`{3,}|~{3,})/.exec(token.raw ?? "")?.[1] ?? "```" }, token.text ? [helpers.createTextNode(token.text)] : []),
  // The original always writes ```. A block that shows Markdown with a ``` line of its own ended there.
  renderMarkdown: (node) => {
    const text = (node.content ?? []).map((child) => child.text ?? "").join("");
    const { language, written: before } = node.attrs ?? {};
    const mark = before?.[0] === "~" || language?.includes("`") ? "~" : "`";
    const longest = Math.max(2, ...Array.from(text.matchAll(mark === "~" ? /^ {0,3}(~{3,})/gm : /^ {0,3}(`{3,})/gm), (match) => match[1]!.length));
    const fence = mark.repeat(Math.max(longest + 1, before?.length ?? 0));
    return `${fence}${language ?? ""}\n${text}\n${fence}`;
  },
  addProseMirrorPlugins() {
    // Tiptap copies this method into every `.extend()` of this node, where `parent` is this
    // same method: drop the inherited copy, or the editor would highlight everything twice.
    const inherited = (this.parent?.() ?? []).filter((plugin) => plugin.spec.key !== codeHighlightKey);
    return [...inherited, codeHighlightPlugin(this.name)];
  },
});
