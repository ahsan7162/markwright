// Syntax colours for code blocks, drawn as ProseMirror decorations.
//
// Tiptap's lowlight plugin highlights every code block in the file again whenever the
// cursor is in one, so each keystroke in a code block cost one highlight per code block.
// This plugin keeps the decorations it has and highlights only the code blocks a change
// touched. The colours are the same: the same lowlight classes on the same ranges.
import CodeBlock from "@tiptap/extension-code-block";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { createLowlight } from "lowlight";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import shell from "highlight.js/lib/languages/shell";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

export const lowlight = createLowlight({
  bash, c, cpp, csharp, css, diff, dockerfile, go, ini, java, javascript, json, kotlin,
  markdown, php, python, ruby, rust, shell, sql, swift, typescript, xml, yaml,
});
lowlight.registerAlias({ bash: ["sh", "zsh"], javascript: ["js", "jsx"], typescript: ["ts", "tsx"], xml: ["html"], yaml: ["yml"], ini: ["toml"] });

interface Hast {
  value?: string;
  children?: Hast[];
  properties?: { className?: string[] };
}

/** The decorations for the code block `node` at `pos`: a known language, or a guess. */
export function highlightBlock(node: PMNode, pos: number): Decoration[] {
  const code = node.textContent;
  const language = (node.attrs.language as string | null) || null;
  const tree = language && lowlight.registered(language) ? lowlight.highlight(language, code) : lowlight.highlightAuto(code);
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

/** Every code block's decorations, for a whole document. */
export function highlightAll(doc: PMNode, name = "codeBlock"): Decoration[] {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === name) for (const decoration of highlightBlock(node, pos)) decorations.push(decoration);
    return !node.isTextblock;
  });
  return decorations;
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

export const codeHighlightKey = new PluginKey<DecorationSet>("bbmdCodeHighlight");

export function codeHighlightPlugin(name = "codeBlock"): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: codeHighlightKey,
    state: {
      init: (_, { doc }) => DecorationSet.create(doc, highlightAll(doc, name)),
      apply(tr, decorations) {
        if (!tr.docChanged) return decorations;
        const mapped = decorations.map(tr.mapping, tr.doc);
        const changed = changedCodeBlocks(tr, name);
        if (changed.size === 0) return mapped;
        const stale: Decoration[] = [];
        const fresh: Decoration[] = [];
        for (const [pos, node] of changed) {
          for (const decoration of mapped.find(pos + 1, pos + node.nodeSize - 1)) stale.push(decoration);
          for (const decoration of highlightBlock(node, pos)) fresh.push(decoration);
        }
        return mapped.remove(stale).add(tr.doc, fresh);
      },
    },
    props: {
      decorations: (state) => codeHighlightKey.getState(state),
    },
  });
}

/** Tiptap's code block (same schema, Markdown and keys) with the highlighting above. */
export const HighlightedCodeBlock = CodeBlock.extend({
  addProseMirrorPlugins() {
    // Tiptap copies this method into every `.extend()` of this node, where `parent` is this
    // same method: drop the inherited copy, or the editor would highlight everything twice.
    const inherited = (this.parent?.() ?? []).filter((plugin) => plugin.spec.key !== codeHighlightKey);
    return [...inherited, codeHighlightPlugin(this.name)];
  },
});
