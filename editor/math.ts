// Formulas drawn as math, by bb's own Markdown renderer. The source stays in the document: it is hidden while its
// formula is drawn, and shown again when the caret goes in.
import { Markdown } from "@get-bb/plugin-sdk/app";
import { Extension, type Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import type { ReplaceStep } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ReactRenderer } from "@tiptap/react";
import { createElement } from "react";
import { FORMULAS } from "./marked";
import { isTyping } from "./outside-changes";

export interface Formula {
  from: number;
  to: number;
  tex: string;
}

/**
 * `$x$` or `$n + 1$`, which mean nothing in Markdown, so the file has them as text. Only what can hardly be anything
 * but math: "$5 and $10", `$HOME/$USER` and "$USD$" are none.
 */
const PLAIN = /(?<![\w$\\])\$(?![\s$\d])([A-Za-z\d\s=+\-*/<>|(),.!':;[\]]{1,80}?)(?<!\s)\$(?![\w$])/g;
const isMath = (tex: string) => !/[A-Za-z]{3}/.test(tex) && /^[A-Za-z]$|[=+\-*/<>|(),']/.test(tex);

const found = new WeakMap<PMNode, Formula[]>();
/** The formulas in the text of `block`. */
export function formulasIn(block: PMNode): Formula[] {
  let formulas = found.get(block);
  if (!formulas) {
    formulas = [];
    if (!block.type.spec.code)
      block.forEach((node, at) => {
        if (!node.isText || !node.text!.includes("$") || node.marks.some(({ type }) => type.spec.code)) return;
        for (const { 0: all, index } of node.text!.matchAll(FORMULAS)) {
          const tex = all.replace(/^\$\$?|\$\$?$/g, "");
          // `${name}/$` is code.
          if (!/^\{\w/.test(tex)) formulas!.push({ from: at + index, to: at + index + all.length, tex });
        }
        for (const { 0: all, 1: tex, index } of node.text!.matchAll(PLAIN)) {
          const [from, to] = [at + index, at + index + all.length];
          if (isMath(tex!) && !formulas!.some((other) => other.from < to && from < other.to)) formulas!.push({ from, to, tex: tex! });
        }
      });
    found.set(block, formulas);
  }
  return formulas;
}

const texOf = (raw: string) => raw.replace(/^\s*\$\$|\$\$\s*$/g, "").trim();

/** Drawn once it is near the screen: a paper has hundreds, and each is a part of the page for React. */
const waiting = new WeakMap<Element, () => void>();
let near: IntersectionObserver | null = null;
function whenNear(element: Element, draw: () => void) {
  if (typeof IntersectionObserver === "undefined") return draw();
  near ??= new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        near!.unobserve(target);
        waiting.get(target)?.();
      }
    },
    { rootMargin: "600px" },
  );
  waiting.set(element, draw);
  near.observe(element);
}

const Drawing = ({ tex, block }: { tex: string; block: boolean }) => createElement(Markdown, { content: block ? `$$\n${tex}\n$$` : `$$${tex}$$` });

const pictures = new WeakMap<globalThis.Node, ReactRenderer>();

function draw(editor: Editor, at: number, tex: string, block: boolean, onEdit: (at: number) => void) {
  return Decoration.widget(
    at,
    (_, getPos) => {
      const box = document.createElement(block ? "div" : "span");
      box.className = block ? "bbmd-math bbmd-math-block" : "bbmd-math";
      box.setAttribute("contenteditable", "false");
      box.setAttribute("role", "img");
      box.setAttribute("aria-label", tex);
      box.title = "Click to edit";
      box.textContent = tex; // until it is drawn
      box.addEventListener("mousedown", (event) => {
        event.preventDefault();
        const now = getPos();
        if (now !== undefined && (event as MouseEvent).button === 0 && editor.isEditable) onEdit(now);
      });
      whenNear(box, () => {
        if (editor.isDestroyed) return;
        const picture = new ReactRenderer(Drawing, { editor, props: { tex, block }, as: block ? "div" : "span" });
        pictures.set(box, picture);
        box.replaceChildren(picture.element);
      });
      return box;
    },
    {
      side: -1,
      key: `${block ? "block" : "line"} ${tex}`,
      ignoreSelection: true,
      stopEvent: () => true,
      destroy: (box) => {
        near?.unobserve(box as Element);
        pictures.get(box)?.destroy();
      },
    },
  );
}

interface State {
  all: DecorationSet;
  shown: DecorationSet;
}
const pluginKey = new PluginKey<State>("bbmdMath");

/** `onEdit`: a block of math at this position was clicked. */
export const MathDrawings = Extension.create<{ onEdit(at: number): void }>({
  name: "bbmdMath",
  addOptions: () => ({ onEdit: () => {} }),
  addProseMirrorPlugins() {
    const { editor, options } = this;
    const inLine = (at: number) => {
      editor.view.focus();
      editor.commands.setTextSelection(at + 1);
    };
    const inBlock = (block: PMNode, start: number) =>
      formulasIn(block).flatMap(({ from, to, tex }) => [draw(editor, start + from, tex, false, inLine), Decoration.inline(start + from, start + to, { class: "bbmd-math-source" }, { formula: true })]);
    const drawAll = (doc: PMNode) => {
      const marks: Decoration[] = [];
      doc.descendants((node, at) => {
        if (node.isTextblock) marks.push(...inBlock(node, at + 1));
        else if (node.attrs.kind === "math" && texOf(node.attrs.raw)) marks.push(draw(editor, at, texOf(node.attrs.raw), true, options.onEdit), Decoration.node(at, at + node.nodeSize, { class: "bbmd-math-source" }));
        return !node.isTextblock;
      });
      return DecorationSet.create(doc, marks);
    };
    /** The ones the caret is at show their source instead. The drawing stays: making all in this block again would flicker. */
    const show = (all: DecorationSet, { doc, selection: { anchor, head } }: EditorState) => {
      const open = [anchor, head].flatMap((at) => all.find(at, at, (spec) => !!spec.formula));
      return open.length ? all.add(doc, open.map(({ from, to }) => Decoration.inline(from, to, { class: "bbmd-math-open" }))) : all;
    };
    return [
      new Plugin<State>({
        key: pluginKey,
        state: {
          init: (_, state) => {
            const all = drawAll(state.doc);
            return { all, shown: all };
          },
          apply(tr, state, _before, now) {
            if (!tr.docChanged) return tr.selectionSet && state.all !== DecorationSet.empty ? { all: state.all, shown: show(state.all, now) } : state;
            let { all } = state;
            if (isTyping(tr)) {
              const $at = tr.doc.resolve((tr.steps[0] as ReplaceStep).from);
              all = all.map(tr.mapping, tr.doc);
              const old = all.find($at.start(), $at.end());
              const next = inBlock($at.parent, $at.start());
              if (old.length || next.length) all = all.remove(old).add(tr.doc, next);
            } else all = drawAll(tr.doc);
            return { all, shown: show(all, now) };
          },
        },
        props: { decorations: (state) => pluginKey.getState(state)?.shown },
      }),
    ];
  },
});
