// GitHub alerts (`> [!NOTE]` …) stay plain blockquotes in the document, so they
// round-trip untouched; this only decorates them so they look like callouts.
//
// The marker shows as a picture and a word, and as it is written while the caret is in it.
//
// The decorations live in the plugin state: moving the cursor costs nothing, and an edit
// maps them and looks again only at the top-level blocks it touched. Paragraph text is never
// walked, except the first paragraph of a blockquote, for its marker.
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const CALLOUT_MARKER = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i;

/** Adds the decorations for the outermost callout blockquotes in `node`, which starts at `pos`. */
function decorate(node: PMNode, pos: number, into: Decoration[]): void {
  if (node.type.name === "blockquote") {
    const first = node.firstChild;
    const match = first?.type.name === "paragraph" ? CALLOUT_MARKER.exec(first.textContent) : null;
    if (match) {
      into.push(Decoration.node(pos, pos + node.nodeSize, { class: `bbmd-callout bbmd-callout-${match[1]!.toLowerCase()}` }));
      // pos + 2: inside the blockquote, then inside its first paragraph.
      into.push(Decoration.inline(pos + 2, pos + 2 + match[0].length, { class: "bbmd-callout-marker" }, { marker: true }));
    }
    return; // a blockquote inside a blockquote is just a quote
  }
  if (node.isTextblock) return; // inline content holds no blocks
  node.forEach((child, offset) => decorate(child, pos + 1 + offset, into));
}

/** Every callout decoration in a document. */
export function calloutDecorations(doc: PMNode): Decoration[] {
  const decorations: Decoration[] = [];
  doc.forEach((block, offset) => decorate(block, offset, decorations));
  return decorations;
}

/** With more steps than this (Replace all), one look at the whole document is faster than following each step. */
export const MANY_STEPS = 1000;

/** The top-level blocks (position → node, in the new document) that a transaction touched. */
function touchedBlocks(tr: Transaction): Map<number, PMNode> {
  const blocks = new Map<number, PMNode>();
  const size = tr.doc.content.size;
  tr.steps.forEach((step, index) => {
    const later = tr.mapping.slice(index + 1);
    step.getMap().forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      // One position wider, so the blocks that start or end right at the change count too.
      const from = Math.max(0, later.map(newStart, -1) - 1);
      const to = Math.min(size, later.map(newEnd, 1) + 1);
      tr.doc.nodesBetween(from, to, (node, pos) => {
        blocks.set(pos, node);
        return false;
      });
    });
  });
  return blocks;
}

export const calloutsKey = new PluginKey<DecorationSet>("bbmdCallouts");

export function calloutsPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: calloutsKey,
    state: {
      init: (_, { doc }) => DecorationSet.create(doc, calloutDecorations(doc)),
      apply(tr, decorations) {
        if (!tr.docChanged) return decorations;
        if (tr.steps.length > MANY_STEPS) return DecorationSet.create(tr.doc, calloutDecorations(tr.doc));
        // A top-level block the transaction did not touch is the same node, so its callouts
        // only moved. Those it touched get theirs again, in place of whatever mapped onto them.
        const mapped = decorations.map(tr.mapping, tr.doc);
        const stale: Decoration[] = [];
        const fresh: Decoration[] = [];
        for (const [pos, block] of touchedBlocks(tr)) {
          const end = pos + block.nodeSize;
          for (const decoration of mapped.find(pos, end)) {
            if (decoration.from < end && decoration.to > pos) stale.push(decoration);
          }
          decorate(block, pos, fresh);
        }
        return mapped.remove(stale).add(tr.doc, fresh);
      },
    },
    props: {
      decorations(state) {
        const all = calloutsKey.getState(state)!;
        const { head } = state.selection;
        const [marker] = all.find(head, head, (spec) => spec.marker);
        return marker ? all.add(state.doc, [Decoration.inline(marker.from, marker.to, { class: "bbmd-callout-open" })]) : all;
      },
    },
  });
}

export const Callouts = Extension.create({
  name: "bbmdCallouts",
  addProseMirrorPlugins() {
    return [calloutsPlugin()];
  },
});
