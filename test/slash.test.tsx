// The "/" menu in the editor: what it remembers, and when it opens.
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CATALOG } from "../editor/catalog";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";
import { after } from "./edit";

// jsdom has no layout, and Node's own localStorage hides jsdom's.
installTestPluginRuntime(); // bb's Markdown component, which draws formulas
Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
const store = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) });

beforeEach(() => store.clear());
afterEach(cleanup);

async function mount(text: string) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error(opened.reason);
  const view = render(<RichEditor text={text} opened={opened} writer={createRef<Writer>() as never} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  const { editor } = dom;
  act(() => editor.view.focus());
  return {
    view,
    editor,
    at: (place: string) => act(() => void editor.commands.setTextSelection(after(editor.state.doc, place))),
    type: (typed: string) => {
      for (const letter of typed) act(() => editor.view.dispatch(editor.state.tr.insertText(letter)));
    },
    press: (key: string) => act(() => void fireEvent.keyDown(dom, { key })),
    /** The rows, with the name of their group before the first. */
    rows: () => Array.from(view.queryByRole("listbox", { name: "Insert block" })?.querySelectorAll(":scope > [role]") ?? [], (row) => (row.getAttribute("role") === "option" ? row.childNodes[1]!.textContent! : `[${row.textContent}]`)),
  };
}

it("finds a block by a slip, and has it first the next time, also in another file", async () => {
  const one = await mount("One\n");
  one.at("One");
  one.press("Enter");
  one.type("/");
  expect(one.rows().slice(0, 2)).toEqual(["[Text]", "Text"]);
  one.type("tbl");
  expect(one.rows()).toEqual(["[Advanced]", "Table"]);
  one.press("Enter");
  expect(one.editor.getHTML()).toContain("<table");
  cleanup();

  const two = await mount("Two\n");
  two.at("Two");
  two.type(" /h2");
  two.press("Enter");
  expect(two.editor.isActive("heading", { level: 2 })).toBe(true);
  two.type(" /");
  expect(two.rows().slice(0, 5)).toEqual(["[Recently used]", "Heading 2", "Table", "[Text]", "Text"]);
  two.press("Escape");
  // The button in the toolbar has them, too.
  act(() => void fireEvent.click(two.view.getByRole("button", { name: "Insert" })));
  expect(two.rows().slice(0, 3)).toEqual(["[Recently used]", "Heading 2", "Table"]);
  act(() => void fireEvent.click(two.view.getByText("Quote", { selector: "[role=option]" })));
  act(() => void fireEvent.click(two.view.getByRole("button", { name: "Insert" })));
  expect(two.rows().slice(0, 4)).toEqual(["[Recently used]", "Quote", "Heading 2", "Table"]);
});

it("keeps the last five, each once", async () => {
  const { at, type, press, rows } = await mount("One\n");
  at("One");
  for (const query of ["h1", "h2", "h3", "h4", "h5", "h6", "h4"]) {
    type(` /${query}`);
    press("Enter");
  }
  type(" /");
  expect(rows().slice(0, 7)).toEqual(["[Recently used]", "Heading 4", "Heading 6", "Heading 5", "Heading 3", "Heading 2", "[Text]"]);
});

it.each(["{", '"h1"', "null", "[1, null]", '["gone"]'])("works with a list it can't use: %s", async (kept) => {
  store.set("markwright:recent-blocks", kept);
  const { at, type, rows } = await mount("One\n");
  at("One");
  type(" /");
  expect(rows()[0]).toBe("[Text]");
});

it("gives the typed word back with ⌘Z, and leaves it alone then", async () => {
  const { editor, at, type, press, rows } = await mount("One\n");
  at("One");
  press("Enter");
  type("/tables");
  press("Enter");
  expect(editor.getHTML()).toContain("<table");
  act(() => void editor.commands.undo());
  expect(editor.getText()).toBe("One\n\n/tables");
  expect(rows()).toEqual([]);
  press("Enter");
  expect(editor.getHTML()).not.toContain("<table");
});

it.each(CATALOG.filter(({ needs }) => !needs).map((item) => [item.label, item] as const))("puts in %s as without the menu, and takes it back in one step", async (label, item) => {
  const without = await mount("One\n\nTwo\n");
  without.at("One");
  without.type(" ");
  act(() => item.run(without.editor));
  const expected = without.editor.getJSON();
  cleanup();
  const { editor, at, type, view } = await mount("One\n\nTwo\n");
  at("One");
  type(" /");
  act(() => void fireEvent.click(view.getByText(label, { selector: "[role=option]" })));
  expect(editor.getJSON()).toEqual(expected);
  act(() => void editor.commands.undo());
  expect(editor.getText()).toBe("One /\n\nTwo");
});

it("opens the form of what has one", async () => {
  const { at, type, view } = await mount("One\n\nTwo\n");
  for (const [label, field, value] of [["Footnote", "Text of the note", "Note"], ["Formula", "LaTeX", "E = mc^2"]]) {
    at("One");
    type(" /");
    act(() => void fireEvent.click(view.getByText(label!, { selector: "[role=option]" })));
    expect((view.getByLabelText(field!) as HTMLTextAreaElement).value).toBe(value);
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
  }
});

it("chooses no guess by itself after other text", async () => {
  const { editor, at, type, press, rows, view } = await mount("GET\n");
  const chosen = () => view.container.querySelector("[role=listbox] [aria-selected=true]")?.textContent;
  at("GET");
  type(" /cart");
  expect(rows()).toContain("Flowchart");
  expect(chosen()).toBeUndefined();
  press("Enter");
  expect(editor.getText()).toBe("GET /cart\n\n");
  type("or /tbl");
  press("ArrowDown");
  expect(chosen()).toContain("Table");
  press("Enter");
  expect(editor.getHTML()).toContain("<table");
  cleanup();
  const other = await mount("GET\n");
  other.at("GET");
  other.type(" /tab"); // no guess
  other.press("Enter");
  expect(other.editor.getHTML()).toContain("<table");
});

it("opens only for what is typed", async () => {
  const { editor, at, type, rows } = await mount("See /table here\n\nEnd\n");
  at("/table");
  expect(rows()).toEqual([]);
  at("End");
  act(() => editor.view.dispatch(editor.state.tr.insertText(" /table").setMeta("paste", true)));
  expect(rows()).toEqual([]);
  type(" /tab");
  expect(rows()).toEqual(["[Advanced]", "Table"]);
  at("See");
  expect(rows()).toEqual([]);
});
