// The glow on what just changed.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef, type MutableRefObject } from "react";
import { afterEach, expect, it } from "vitest";
import { GLOW_MS } from "../editor/glow";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";
import { after } from "./edit";

Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
document.elementFromPoint = () => null;
window.scrollBy = () => {};
afterEach(cleanup);

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function mount(text: string, before: string | null = null) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error(opened.reason);
  const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
  const view = render(<RichEditor text={text} opened={opened} before={{ current: before }} writer={writer} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
  const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  await wait(20);
  const glows = () => Array.from(editor.view.dom.querySelectorAll(".bbmd-glow")).map((element) => element.textContent!.replace(/^Task item checkbox for \w*?(?=\w$)/, ""));
  return { editor, view, writer: writer.current!, glows };
}

const TEXT = "# Plan\n\nOne.\n\nTwo.\n\n- [ ] a\n- [ ] b\n\n| x | y |\n|---|---|\n| 1 | 2 |\n\nEnd.\n";

it("glows for a moment on the blocks and items an agent changed, not on those it left", async () => {
  const { writer, glows } = await mount(TEXT);
  act(() => void writer.applyExternal(TEXT.replace("Two.", "Two, more.").replace("- [ ] b", "- [ ] b\n- [ ] c").replace("End.", "New.\n\nEnd."), "outside"));
  expect(glows()).toEqual(["Two, more.", "c", "New."]);
  await wait(GLOW_MS + 50);
  expect(glows()).toEqual([]);
});

it("glows on what a restored draft changes, and on nothing when a file is opened", async () => {
  expect((await mount(TEXT)).glows()).toEqual([]);
  cleanup();
  expect((await mount(TEXT.replace("One.", "Mine."), TEXT)).glows()).toEqual(["Mine."]);
});

it("glows on a new row, but not on typing or a new line", async () => {
  const { editor, view, glows } = await mount(TEXT.replace("| 1 | 2 |", "| 1 | 2 |\n| 3 | 4 |"));
  act(() => void editor.chain().setTextSelection(after(editor.state.doc, "End")).insertContent("x").splitBlock().run());
  expect(glows()).toEqual([]);
  act(() => void editor.commands.setTextSelection(after(editor.state.doc, "1")));
  await wait(20);
  fireEvent.click(view.getByRole("button", { name: "Insert row below" }));
  expect(glows()).toEqual([""]);
});

it("glows where ⌘Z went only when that was off the screen", async () => {
  const { editor, glows } = await mount(TEXT);
  let top = 10;
  act(() => editor.view.focus());
  editor.view.coordsAtPos = () => ({ top, bottom: top + 10, left: 0, right: 0 });
  act(() => void editor.chain().setTextSelection(after(editor.state.doc, "One")).insertContent("x").run());
  await act(async () => void editor.commands.undo());
  expect(glows()).toEqual([]);
  top = 5000;
  await act(async () => void editor.commands.redo());
  expect(glows()).toEqual(["Onex."]);
});
