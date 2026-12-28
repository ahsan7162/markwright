import { Editor } from "@tiptap/core";
import { lift, wrapIn } from "@tiptap/pm/commands";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CALLOUT_MARKER, calloutsKey, calloutsPlugin } from "../editor/callouts";
import { createExtensions } from "../editor/extensions";
import { sharedCodec } from "../fidelity/document";

const codec = sharedCodec();
const { schema } = codec;
const stateOf = (markdown: string) => EditorState.create({ doc: codec.parse(markdown), plugins: [calloutsPlugin()] });

const SAMPLE = [
  "# Callouts",
  "> [!NOTE]\n> A top-level note.",
  "> [!tip] lower case\n> still a callout",
  "> A plain quote.",
  "> First paragraph.\n>\n> [!WARNING] not the first paragraph",
  "- an item\n\n  > [!CAUTION]\n  > inside a list",
  "> > [!NOTE]\n> > inside a plain quote",
  "> [!IMPORTANT]\n> > [!NOTE]\n> > inside a callout",
  "Closing paragraph.",
].join("\n\n");

type Span = string;
type Drawn = { inline: boolean; type: { attrs: { class: string } } };
const spans = (decorations: readonly Decoration[]): Span[] =>
  decorations
    .map((d) => {
      const { inline, type } = d as unknown as Drawn;
      return `${d.from}-${d.to} ${inline ? "inline" : "node"} ${type.attrs.class}`;
    })
    .sort();
const shown = (state: EditorState) => spans(calloutsKey.getState(state)!.find());

/** What Markwright 0.1.0 computed for the whole document on every view update. */
function original(doc: PMNode): Span[] {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "blockquote") return true;
    const first = node.firstChild;
    const match = first?.type.name === "paragraph" ? CALLOUT_MARKER.exec(first.textContent) : null;
    if (match) {
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: `bbmd-callout bbmd-callout-${match[1]!.toLowerCase()}` }));
      decorations.push(Decoration.inline(pos + 2, pos + 2 + match[0].length, { class: "bbmd-callout-marker" }));
    }
    return false;
  });
  return spans(DecorationSet.create(doc, decorations).find());
}

/** Counts walks over inline content (a paragraph's text), apart from reading a blockquote's marker. */
function countTextWalks() {
  const inline = (fragment: Fragment) => fragment.firstChild?.isInline === true;
  const walks = [vi.spyOn(Fragment.prototype, "nodesBetween"), vi.spyOn(Fragment.prototype, "forEach")];
  const markers = vi.spyOn(CALLOUT_MARKER, "exec");
  return {
    walks: () => walks.reduce((sum, spy) => sum + spy.mock.contexts.filter((fragment) => inline(fragment as Fragment)).length, 0),
    markers: () => markers.mock.calls.length,
  };
}

function bigDocument(sections: number): string {
  const parts: string[] = [];
  for (let i = 0; i < sections; i += 1) {
    parts.push(`## Section ${i}`, `Paragraph ${i} with **bold** and \`code\`.`, `- item ${i}\n- another`);
    if (i % 10 === 0) parts.push(`> [!NOTE]\n> Callout ${i}`);
  }
  return parts.join("\n\n");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("callouts", () => {
  it("decorates exactly what Markwright 0.1.0 decorated", () => {
    const state = stateOf(SAMPLE);
    // NOTE, tip, the one in a list and IMPORTANT: a node and a marker each.
    expect(shown(state)).toHaveLength(8);
    expect(shown(state)).toEqual(original(state.doc));
  });

  it("keeps its decorations while the cursor moves", () => {
    const state = stateOf(SAMPLE);
    const moved = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 5)));
    expect(calloutsKey.getState(moved)).toBe(calloutsKey.getState(state));
  });

  it("reads no paragraph text to open a document, apart from each blockquote's first", () => {
    const state = stateOf(bigDocument(300));
    const counts = countTextWalks();
    const decorations = calloutsPlugin().spec.state!.init({ schema }, state);
    expect(counts.markers()).toBe(30);
    // Per blockquote: its marker, and DecorationSet placing the marker. 0.1.0 walked every textblock (1,200).
    expect(counts.walks()).toBeLessThanOrEqual(60);
    expect(decorations.find()).toHaveLength(60);
  });

  it("looks only at the block an edit touched", () => {
    let state = stateOf(bigDocument(300));
    const counts = countTextWalks();
    const type = (pos: number, text: string) => {
      const tr = state.tr.insertText(text, pos);
      const before = { walks: counts.walks(), markers: counts.markers() };
      state = state.apply(tr);
      const done = { walks: counts.walks() - before.walks, markers: counts.markers() - before.markers };
      expect(shown(state)).toEqual(original(state.doc));
      return done;
    };
    // Typing in a paragraph between callouts: no blockquote to check, no text walked.
    // The plugin of 0.1.0 walked every paragraph and checked all 30 callouts, on every update.
    let paragraph = 0;
    state.doc.forEach((node, offset, index) => {
      if (!paragraph && index >= 400 && node.type.name === "paragraph") paragraph = offset + 1;
    });
    expect(paragraph).toBeGreaterThan(0);
    expect(type(paragraph, "x")).toEqual({ walks: 0, markers: 0 });
    // Typing in a callout: that one blockquote is checked again.
    let callout = 0;
    state.doc.forEach((node, offset) => {
      if (!callout && offset > paragraph && node.type.name === "blockquote") callout = offset;
    });
    expect(type(callout + 2 + "[!NOTE]".length, " more").markers).toBe(1);
  });

  it("follows markers as they are typed, broken and removed", () => {
    let state = stateOf("> [!NOTE]\n> body\n\n> plain");
    const apply = (tr: Transaction) => {
      state = state.apply(tr);
      expect(shown(state)).toEqual(original(state.doc));
    };
    apply(state.tr.insertText("X", 4)); // [!NXOTE]: no longer a callout
    expect(shown(state)).toEqual([]);
    apply(state.tr.delete(4, 5)); // a callout again
    expect(shown(state)).toHaveLength(2);
    // Turn the plain quote into a warning.
    let plain = 0;
    state.doc.forEach((node, offset) => {
      if (node.textContent === "plain") plain = offset;
    });
    apply(state.tr.insertText("[!WARNING] ", plain + 2));
    expect(shown(state)).toHaveLength(4);
  });

  it("matches the original after any sequence of edits", () => {
    let seed = 11;
    const next = (below: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed >>> 8) % below; // the low bits of this generator repeat quickly
    };
    let state = stateOf([SAMPLE, SAMPLE, bigDocument(4)].join("\n\n"));
    const textblocks = () => {
      const found: number[] = [];
      state.doc.descendants((node, pos) => {
        if (node.isTextblock) found.push(pos);
        return !node.isTextblock;
      });
      return found;
    };
    const markers = ["[!NOTE] ", "[!tip]", "[!", "x", "]", "\n"];
    const applied = new Set<number>();
    for (let round = 0; round < 300; round += 1) {
      const blocks = textblocks();
      const at = blocks[next(blocks.length)]!;
      const node = state.doc.nodeAt(at)!;
      const inside = at + 1 + next(node.content.size + 1);
      const tr = state.tr;
      const kind = next(8);
      if (kind === 0) {
        tr.insertText(markers[next(markers.length)]!, at + 1);
      } else if (kind === 1) {
        tr.insertText(markers[next(markers.length)]!, inside);
      } else if (kind === 2 && node.content.size > 1) {
        const from = at + 1 + next(node.content.size - 1);
        tr.delete(from, from + 1 + next(3));
      } else if (kind === 3) {
        // Enter: split the paragraph (and in a quote, stay in the quote).
        tr.split(inside);
      } else if (kind === 4) {
        // Backspace at the start of a block: join it with what comes before.
        if (at > 1) tr.delete(at - 1, at + 1);
      } else if (kind === 5) {
        // Wrap in a blockquote, or lift out of one.
        const selected = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at + 1)));
        const command = next(2) === 0 ? wrapIn(schema.nodes.blockquote!) : lift;
        command(selected, (wrapped) => {
          for (const step of wrapped.steps) tr.step(step);
        });
      } else if (kind === 6) {
        // Select across blocks and type over the selection.
        const end = Math.min(state.doc.content.size - 1, inside + 3 + next(40));
        tr.setSelection(TextSelection.create(tr.doc, inside, end)).insertText("over");
      } else {
        tr.insert(at, schema.nodes.paragraph!.create(null, schema.text("[!CAUTION] fresh")));
      }
      if (!tr.docChanged) continue;
      applied.add(kind);
      state = state.apply(tr);
      expect(shown(state)).toEqual(original(state.doc));
    }
    expect([...applied].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(shown(state).length).toBeGreaterThan(0);
  });

  it("shows the marker as it is written while the caret is in it", () => {
    const plugin = calloutsPlugin();
    const state = EditorState.create({ doc: codec.parse("Text\n\n> [!NOTE]\n> More"), plugins: [plugin] });
    const open = (pos: number) => {
      const now = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)));
      return spans((plugin.props.decorations!.call(plugin, now) as DecorationSet).find()).filter((span) => span.includes("bbmd-callout-open"));
    };
    expect([2, 8, 12, 15, 17].map((pos) => open(pos).length)).toEqual([0, 1, 1, 1, 0]);
    expect(open(12)).toEqual(["8-15 inline bbmd-callout-open"]);
  });

  it("draws callouts in a mounted editor and checks none of them on a keystroke elsewhere", () => {
    const editor = new Editor({ element: document.createElement("div"), extensions: createExtensions() });
    editor.commands.setContent(codec.parse(bigDocument(100)).toJSON());
    const dom = editor.view.dom;
    expect(dom.querySelectorAll("blockquote.bbmd-callout.bbmd-callout-note")).toHaveLength(10);
    expect(dom.querySelectorAll(".bbmd-callout-marker")).toHaveLength(10);
    const markers = vi.spyOn(CALLOUT_MARKER, "exec");
    editor.view.dispatch(editor.state.tr.insertText("typed", 3));
    // 0.1.0 checked all 10 blockquotes again on this update (and on every cursor move).
    expect(markers).not.toHaveBeenCalled();
    expect(dom.querySelectorAll("blockquote.bbmd-callout")).toHaveLength(10);
    editor.destroy();
  });
});
