// Focus mode: what fades, by the rules in editor.css, and when.
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, type RenderResult } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { GapCursor } from "@tiptap/pm/gapcursor";
import type { Node as PMNode } from "@tiptap/pm/model";
import { AllSelection, NodeSelection, type Selection } from "@tiptap/pm/state";
import { createRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RichEditor, type RichEditorProps } from "../editor/RichEditor";
import { goToChange, keepChanges, markChanges, outsideChanges, undoChanges } from "../editor/outside-changes";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";
import { after } from "./edit";

const FADES = /((?:^\.bbmd-focus[^{]*?,\n)*^\.bbmd-focus[^{,]*(?:\([^)]*\)[^{,]*)*) \{ opacity/m.exec(readFileSync("editor/editor.css", "utf8"))![1]!;
const FILE = "# Title\n\nSome text.\n\n- [ ] one\n  - [ ] inner\n  - [x] other\n\n  more\n- [ ] two\n\n1. first\n   - deep\n     - deeper\n2. second\n\n> quote\n>\n> of two\n\n| a | b |\n|---|---|\n| cell | d |\n\n```js\ncode\n```\n\nEnd\n";

// Node's own localStorage hides jsdom's.
const store = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) });
beforeEach(() => store.clear());
// jsdom has no layout, so nothing to scroll to.
Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
afterEach(cleanup);

async function mount(props: Partial<RichEditorProps> = {}) {
  const opened = openDocument(FILE);
  if (!opened.ok) throw new Error(opened.reason);
  const view = render(<RichEditor text={FILE} opened={opened} writer={createRef<Writer>() as never} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} {...props} />);
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  return { view, dom, editor: dom.editor };
}
const button = (view: RenderResult) => view.getByLabelText(/^Focus mode/, { selector: "[role=toolbar] button" });
// Tiptap puts the caret back into the text a frame later.
const press = (view: RenderResult) => act(async () => (fireEvent.click(button(view)), await new Promise<unknown>(requestAnimationFrame)));

/** The text that is as clear as ever. */
function clear(dom: HTMLElement): string {
  const lines = Array.from(dom.querySelectorAll<HTMLElement>("h1, p, pre code"));
  return lines.filter((line) => !line.closest(FADES)).map((line) => line.textContent!.trim()).join(" ");
}
const ALL = "Title Some text. one inner other more two first deep deeper second quote of two a b cell d code End";

it("fades all but the block with the caret", async () => {
  const { view, dom, editor } = await mount();
  expect(clear(dom)).toBe(ALL);
  await press(view);
  expect(dom.contains(document.activeElement)).toBe(true);
  expect(button(view).getAttribute("aria-pressed")).toBe("true");
  const at = (text: string) => (editor.commands.setTextSelection(after(editor.state.doc, text)), clear(dom));
  expect(at("Title")).toBe("Title");
  expect(at("Some")).toBe("Some text.");
  // An item with all that is in it, but not the item it is in.
  expect(at("one")).toBe("one inner other more");
  expect(at("inner")).toBe("inner");
  expect(at("more")).toBe("one inner other more");
  expect(at("two")).toBe("two");
  expect(at("deep")).toBe("deep deeper");
  expect(at("deeper")).toBe("deeper");
  expect(at("of two")).toBe("quote of two");
  expect(at("cell")).toBe("a b cell d");
  expect(at("code")).toBe("code");
  // A box beside a faded text is faded, too, and that of the block isn't.
  at("inner");
  expect(Array.from(dom.querySelectorAll("label")).map((label) => !label.closest(FADES))).toEqual([false, true, false, false]);
  await press(view);
  expect(clear(dom)).toBe(ALL);
});

it("follows what is typed, and doesn't touch the file or what ⌘Z does", async () => {
  const { view, dom, editor } = await mount();
  editor.commands.setTextSelection(after(editor.state.doc, "Some text."));
  await press(view);
  const { doc } = editor.state;
  expect(editor.can().undo()).toBe(false);
  const { tr, selection } = editor.state;
  editor.view.dispatch(tr.split(selection.from).insertText("New"));
  expect(clear(dom)).toBe("New");
  editor.commands.undo();
  expect(editor.state.doc.eq(doc)).toBe(true);
  expect(clear(dom)).toBe("Some text.");
});

it("fades nothing while the user reads", async () => {
  const { view, dom, editor } = await mount();
  editor.commands.setTextSelection(after(editor.state.doc, "Some"));
  await press(view);
  // Selected: one block, or more.
  editor.commands.setTextSelection({ from: after(editor.state.doc, "Some"), to: after(editor.state.doc, "text.") });
  expect(clear(dom)).toBe("Some text.");
  editor.commands.setTextSelection({ from: after(editor.state.doc, "Some"), to: after(editor.state.doc, "one") });
  expect(clear(dom)).toBe(ALL);
  editor.commands.setTextSelection(after(editor.state.doc, "Some"));
  // Elsewhere, as in the chat box.
  dom.blur();
  expect(clear(dom)).toBe(ALL);
  dom.focus();
  expect(clear(dom)).toBe("Some text.");
});

it("shows an agent's change that the arrows go to", async () => {
  const { view, dom, editor } = await mount();
  editor.commands.setTextSelection(after(editor.state.doc, "Some"));
  await press(view);
  const before = editor.state.doc;
  const tr = editor.state.tr.insertText("!", after(before, "End"));
  markChanges(tr, before);
  editor.view.dispatch(tr);
  expect(clear(dom)).toBe("Some text.");
  goToChange(editor.view, 0);
  expect(clear(dom)).toContain("End!");
  expect(clear(dom)).toContain("Title");
  keepChanges(editor.view);
  expect(clear(dom)).toContain("Title");
  editor.view.dispatch(editor.state.tr.insertText("x")); // the user goes on
  expect(clear(dom)).toBe("Somex text.");
});

it("stays clear while changes are undone or come in, until the user goes on", async () => {
  const { view, dom, editor } = await mount();
  const change = (...places: string[]) => {
    const { tr, doc } = editor.state;
    for (const place of places) tr.insertText("!", tr.mapping.map(after(doc, place)));
    markChanges(tr, doc);
    editor.view.dispatch(tr);
  };
  editor.commands.setTextSelection(after(editor.state.doc, "Some"));
  await press(view);
  change("of two", "End");
  goToChange(editor.view, 0);
  undoChanges(editor.view, [outsideChanges(editor.state)[0]!.id]);
  expect(outsideChanges(editor.state)).toHaveLength(1);
  expect(clear(dom)).toContain("End!");
  change("second");
  expect(clear(dom)).toContain("second!");
  const { from } = editor.state.selection;
  editor.view.dispatch(editor.state.tr.insertText("x", from, from)); // as a browser may type: only the text
  expect(clear(dom)).toBe("Somex text.");
  // Undone without a look at them first, while the user writes.
  undoChanges(editor.view);
  expect(clear(dom)).toBe("Somex text.");
});

it("takes any selection", async () => {
  const { view, dom, editor } = await mount();
  await press(view);
  const select = (make: (doc: PMNode) => Selection) => (editor.view.dispatch(editor.state.tr.setSelection(make(editor.state.doc))), clear(dom));
  expect(select((doc) => new GapCursor(doc.resolve(0)))).toBe("Title");
  expect(select((doc) => new GapCursor(doc.resolve(doc.content.size)))).toBe("End");
  expect(select((doc) => new AllSelection(doc))).toBe(ALL);
  let code = 0;
  editor.state.doc.forEach((node, at) => void (node.type.name === "codeBlock" && (code = at)));
  expect(select((doc) => new GapCursor(doc.resolve(code)))).toBe("code");
  expect(select((doc) => NodeSelection.create(doc, code))).toBe("code");
  editor.commands.clearContent();
  expect(clear(dom)).toBe("");
});

it("stays on for the next file, but not in a card in the chat", async () => {
  const first = await mount();
  await press(first.view);
  cleanup();
  const next = await mount();
  expect(clear(next.dom)).toBe(ALL); // the user isn't in it yet
  next.dom.focus();
  expect(clear(next.dom)).toBe("Title");
  cleanup();
  const card = await mount({ compact: true });
  card.dom.focus();
  expect(clear(card.dom)).toBe(ALL);
  cleanup();
  await press((await mount()).view);
  cleanup();
  const last = await mount();
  last.dom.focus();
  expect(clear(last.dom)).toBe(ALL);
});
