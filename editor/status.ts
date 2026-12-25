// Words like DONE, TODO, PASS and FAIL, and ✅ ❌, shown as colored labels. Only on screen.
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { ReplaceStep } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { isTyping } from "./outside-changes";

/** Only words that are hardly ever anything but a status: OK, NO, OPEN and ERROR are mostly emphasis, or names in code. */
const KINDS = { done: "DONE|PASS(?:ED)?", failed: "FAIL(?:ED)?|BLOCKED", todo: "TODO", doing: "WIP|IN PROGRESS" };
const WORD = `(?:${Object.values(KINDS).join("|")})(?![\\p{L}\\p{N}_/-]|\\.\\p{L})`;
/** `✅ DONE` is one label. Not `TODO.md`, `EVENTUAL_FAIL` or the DONE of "not DONE". */
const LABEL = new RegExp(`[✅❌](?: ?${WORD})?|(?<![\\p{L}\\p{N}_/.-]|\\b[Nn][Oo][Tt] )${WORD}`, "gu");
const kindOf = (label: string) => (label[0] === "✅" ? "done" : label[0] === "❌" ? "failed" : Object.entries(KINDS).find(([, words]) => new RegExp(`^(?:${words})$`).test(label))![0]);

type Label = { from: number; to: number; kind: string };
const found = new WeakMap<PMNode, Label[]>();
/** Where they are in the text of `block`. */
function labelsOf(block: PMNode): Label[] {
  let labels = found.get(block);
  if (!labels) {
    // One character for each position. What is in code, or isn't text, is no word.
    const text = block.children.map((node) => (node.isText && !node.marks.some(({ type }) => type.spec.code) ? node.text! : "\uFFFC".repeat(node.nodeSize))).join("");
    labels = block.type.spec.code ? [] : Array.from(text.matchAll(LABEL), ({ 0: label, index }) => ({ from: index, to: index + label.length, kind: kindOf(label) }));
    found.set(block, labels);
  }
  return labels;
}

const decorate = (block: PMNode, start: number) => labelsOf(block).map(({ from, to, kind }) => Decoration.inline(start + from, start + to, { class: `bbmd-status bbmd-status-${kind}` }));

function drawAll(doc: PMNode): DecorationSet {
  const labels: Decoration[] = [];
  doc.descendants((node, at) => {
    if (node.isTextblock) labels.push(...decorate(node, at + 1));
    return !node.isTextblock;
  });
  return DecorationSet.create(doc, labels);
}

const pluginKey = new PluginKey<DecorationSet>("bbmdStatus");

export const StatusLabels = Extension.create({
  name: "bbmdStatus",
  addProseMirrorPlugins: () => [
    new Plugin<DecorationSet>({
      key: pluginKey,
      state: {
        init: (_, { doc }) => drawAll(doc),
        apply(tr, labels) {
          if (!tr.docChanged) return labels;
          if (!isTyping(tr)) return drawAll(tr.doc);
          const $at = tr.doc.resolve((tr.steps[0] as ReplaceStep).from);
          const moved = labels.map(tr.mapping, tr.doc);
          return moved.remove(moved.find($at.start(), $at.end())).add(tr.doc, decorate($at.parent, $at.start()));
        },
      },
      props: { decorations: (state) => pluginKey.getState(state) },
    }),
  ],
});
