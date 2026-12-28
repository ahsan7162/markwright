// Folding a section, and the outline: only the view changes, until a section is moved.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createExtensions } from "../editor/extensions";
import { Outline } from "../editor/Outline";
import { EXTERNAL } from "../editor/notes";
import { Folding, isFolded, sectionsOf, toggleFold } from "../editor/sections";
import { adoptBaseline, createCodec, openDocument, saveDocument } from "../fidelity/document";
import { after } from "./edit";

// A promise, as in new browsers.
Element.prototype.scrollIntoView = (() => Promise.resolve()) as never;
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });

let editor: Editor;
afterEach(() => {
  cleanup();
  editor?.destroy();
});
const TEXT = "Top\n\n# A\n\na1\n\n## B\n\n- b1\n\n## C\n\nc1\n\n# D\n\n* d1\n";
function open(text = TEXT) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error(opened.reason);
  editor = new Editor({ element: document.createElement("div"), extensions: [...createExtensions(), Folding], content: opened.doc.toJSON() });
  const baseline = adoptBaseline(opened, editor.state.doc)!;
  return () => saveDocument(editor.state.doc, baseline, createCodec(editor));
}
const at = (name: string) => sectionsOf(editor.state.doc).find(({ text }) => text === name)!.at;
const hidden = () => Array.from(editor.view.dom.children).filter((block) => block.classList.contains("bbmd-hidden")).map((block) => block.textContent);
const fold = (name: string) => toggleFold(editor.view, at(name));

describe("a folded section", () => {
  it("ends at the next heading of its level, and the file stays as it is", () => {
    const save = open();
    fold("B");
    expect(hidden()).toEqual(["b1"]);
    fold("A");
    expect(hidden()).toEqual(["a1", "B", "b1", "C", "c1"]);
    fold("A");
    expect(hidden()).toEqual(["b1"]);
    expect(isFolded(editor.state, at("B"))).toBe(true);
    expect(isFolded(editor.state, at("C"))).toBe(false);
    expect(isFolded(editor.state, 0)).toBeNull();
    expect(save()).toBe(TEXT);
  });

  it("takes the caret out, and opens when it comes back", () => {
    open();
    editor.commands.setTextSelection(after(editor.state.doc, "a1"));
    fold("A");
    expect(editor.state.selection.$from.parent.textContent).toBe("A");
    editor.commands.setTextSelection(after(editor.state.doc, "To"));
    expect(hidden()).toHaveLength(5);
    editor.commands.setTextSelection(after(editor.state.doc, "c1"));
    expect(hidden()).toEqual([]);
  });

  it("opens when something in it changes, and stays when something else does", () => {
    open();
    fold("B");
    fold("D");
    editor.view.dispatch(editor.state.tr.insertText("x", 1));
    expect(hidden()).toEqual(["b1", "d1"]);
    editor.view.dispatch(editor.state.tr.insertText("y", after(editor.state.doc, "d1")).setMeta(EXTERNAL, true));
    expect(hidden()).toEqual(["b1"]);
    editor.commands.setTextSelection(after(editor.state.doc, "B"));
    editor.commands.splitBlock();
    expect(hidden()).toEqual([]);
  });

  it("stays when all is selected, and copies whole", () => {
    open();
    fold("A");
    editor.commands.selectAll();
    expect(hidden()).toHaveLength(5);
    expect(editor.state.selection.content().content.textBetween(0, editor.state.selection.content().content.size, " ")).toContain("b1");
  });
});

describe("the outline", () => {
  const names = () => sectionsOf(editor.state.doc).map(({ text }) => text).join("");
  const show = () => render(<Outline editor={editor} floating={false} top={0} onClose={() => {}} />);

  it("lists the headings, and goes to one, also in a folded section", () => {
    open();
    fold("A");
    const view = show();
    expect(view.getAllByRole("button").slice(1).map(({ textContent, style }) => [textContent, style.paddingLeft])).toEqual([["A", "8px"], ["B", "20px"], ["C", "20px"], ["D", "8px"]]);
    fireEvent.click(view.getByRole("button", { name: "C" }));
    expect(editor.state.selection.$from.parent.textContent).toBe("C");
    expect(hidden()).toEqual([]);
  });

  it("follows what is typed", () => {
    vi.useFakeTimers();
    try {
      open();
      const view = show();
      act(() => editor.view.dispatch(editor.state.tr.insertText("!", after(editor.state.doc, "B"))));
      act(() => vi.advanceTimersByTime(200));
      expect(view.getByRole("button", { name: "B!" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves a section with the keys, and only those lines change places", () => {
    const save = open();
    const view = show();
    const press = (name: string, key: string) => fireEvent.keyDown(view.getByRole("button", { name }), { key, altKey: true });
    fold("C");
    press("C", "ArrowUp");
    expect(names()).toBe("ACBD");
    expect(hidden()).toEqual(["c1"]);
    expect(save()).toBe("Top\n\n# A\n\na1\n\n## C\n\nc1\n\n## B\n\n- b1\n\n# D\n\n* d1\n");
    press("C", "ArrowUp"); // the first in A
    press("B", "ArrowDown"); // the last
    expect(names()).toBe("ACBD");
    press("A", "ArrowDown");
    expect(names()).toBe("DACB");
    expect(save()).toBe("Top\n\n# D\n\n* d1\n\n# A\n\na1\n\n## C\n\nc1\n\n## B\n\n- b1\n");
    editor.commands.undo();
    editor.commands.undo();
    expect(save()).toBe(TEXT);
  });

  it("moves a section by dragging", () => {
    open();
    const view = show();
    const [a, , , d] = view.getAllByRole("button").slice(1);
    const dataTransfer = { setData: () => {}, effectAllowed: "" };
    fireEvent.dragStart(d!, { dataTransfer });
    fireEvent.dragOver(a!, { dataTransfer, clientY: -1 });
    fireEvent.drop(a!, { dataTransfer, clientY: -1 });
    expect(names()).toBe("DABC");
  });
});
