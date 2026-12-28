// The table toolbar's alignment and sorting, how little of the file they change, and cells copied as text.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { CellSelection } from "@tiptap/pm/tables";
import { createRef } from "react";
import { afterEach, expect, it } from "vitest";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";
import { after } from "./edit";

Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
document.elementFromPoint = () => null;
afterEach(cleanup);

async function mount(text: string) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error(opened.reason);
  const writer = createRef<Writer>();
  const view = render(<RichEditor text={text} opened={opened} writer={writer as never} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
  await act(() => new Promise((resolve) => setTimeout(resolve, 20))); // until it takes over the file
  const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  const button = (name: string) => view.getByRole("button", { name });
  return {
    editor, button,
    at: (find: string) => act(() => void editor.commands.setTextSelection(after(editor.state.doc, find))),
    cells: (from: number, to: number) => {
      const all: number[] = [];
      editor.state.doc.descendants((node, pos) => void (/^table(Cell|Header)$/.test(node.type.name) && all.push(pos)));
      act(() => editor.view.dispatch(editor.state.tr.setSelection(CellSelection.create(editor.state.doc, all.at(from)!, all.at(to)!))));
      return editor.view.serializeForClipboard(editor.state.selection.content());
    },
    click: (name: string) => act(() => void fireEvent.click(button(name))),
    saved: async () => { const { text: now, proven } = await writer.current!.textForSave!(); expect(proven).toBe(true); return now; },
  };
}

it("aligns a column, and changes only the line below the header", async () => {
  const rows = ["a  | bb |c", "1|  2 | 3 ", "x|y|z"];
  const { button, at, click, cells, saved } = await mount(`${rows[0]}\n-- | ---- |:-:\n${rows[1]}\n${rows[2]}\n`);
  const file = (line: string) => `${rows[0]}\n${line}\n${rows[1]}\n${rows[2]}\n`;
  at("y");
  click("Align column right");
  expect(button("Align column right").getAttribute("aria-pressed")).toBe("true");
  expect(await saved()).toBe(file("-- | ---: |:-:"));
  click("Align column right");
  expect(await saved()).toBe(file("-- | ---- |:-:"));
  cells(0, 1);
  click("Align column center");
  expect(await saved()).toBe(file(":-: | :--: |:-:"));
  at("z");
  click("Align column center");
  expect(await saved()).toBe(file(":-: | :--: |---"));
});

it("changes the alignment and a cell in one save", async () => {
  const { editor, at, click, saved } = await mount("- x\n\n  | a | b |\n  |---|---|\n  | 1 | 2 |\n  | 3 | 4 |\n");
  at("4");
  click("Align column left");
  act(() => void editor.commands.insertContent("!"));
  expect(await saved()).toBe("- x\n\n  | a | b |\n  |---|:--|\n  | 1 | 2 |\n  | 3 | 4! |\n");
});

const table = (...rows: string[]) => `| n | v |\n|---|--:|\n${rows.map((row) => `| ${row} |\n`).join("")}`;

it.each([
  ["numbers by size", ["a | 10", "b | 9", "c |  ", "d | -1.5", "e | 1,200"], "dbaec"],
  ["money and percent", ["a | $30", "b | $4.50", "c | 12%"], "bca"],
  ["words, whatever their case", ["a | pear", "b | Apple", "c | file 10", "d | file 9"], "bdca"],
  ["equal ones as they were", ["a | x", "b | X", "c | a"], "cab"],
])("sorts %s", async (_, rows, order) => {
  const { editor, at, click, saved } = await mount(table(...rows));
  const by = (names: string) => table(...Array.from(names, (name) => rows.find((row) => row.startsWith(name))!));
  const caret = rows[0]!.split(" | ")[1]!;
  at(caret);
  click("Sort by this column, A to Z");
  expect(await saved()).toBe(by(order));
  expect(editor.state.selection.$from.parent.textContent).toBe(caret);
  act(() => void editor.commands.undo());
  expect(await saved()).toBe(table(...rows));
});

it("moves sorted rows as they are in the file, also when one is edited", async () => {
  const { editor, at, click, saved } = await mount("a|b\n-|-\nz|  1\nz|  1\nb  |2\n a|3|\n");
  at("z");
  click("Sort by this column, A to Z");
  expect(await saved()).toBe("a|b\n-|-\n a|3|\nb  |2\nz|  1\nz|  1\n");
  at("3");
  act(() => void editor.commands.insertContent("!"));
  expect(await saved()).toMatch(/^a\|b\n-\|-\n.*3!.*\nb  \|2\nz\|  1\nz\|  1\n$/);
});

it("sorts the other way with empty cells still last, and from the header", async () => {
  const { at, click, saved } = await mount(table("a | 1", "b |  ", "c | 2"));
  at("v");
  click("Sort by this column, Z to A");
  expect(await saved()).toBe(table("c | 2", "a | 1", "b |  "));
});

it("copies cells as a spreadsheet has them", async () => {
  const { editor, cells } = await mount('| a | b |\n|---|--:|\n| **x** | 1<br>2 |\n| say "hi" | `z` |\n\nend\n');
  expect(cells(0, -1).text).toBe('a\tb\nx\t"1\n2"\n"say ""hi"""\tz');
  const { text, dom } = cells(2, 4);
  expect(text).toBe('x\n"say ""hi"""');
  expect(dom.querySelectorAll("table td")).toHaveLength(2);
  act(() => void editor.commands.selectAll());
  expect(editor.view.serializeForClipboard(editor.state.selection.content()).text).toMatch(/\n\nend$/);
});
