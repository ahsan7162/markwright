// DONE, TODO, PASS, FAIL and ✅ ❌ as colored labels.
import { act, cleanup, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef, type MutableRefObject } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";

Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = vi.fn();
afterEach(cleanup);

async function mount(text: string, compact = false) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error("gated");
  const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
  const onDirty = vi.fn();
  const view = render(<RichEditor text={text} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={onDirty} onOpenLink={() => {}} compact={compact} />);
  const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
  const labels = () => Array.from(editor.view.dom.querySelectorAll(".bbmd-status"), (label) => `${label.className.replace("bbmd-status bbmd-status-", "")}: ${label.textContent}`);
  return { editor, writer: writer.current!, onDirty, labels };
}

it.each([
  ["## Step 2: DONE, really", ["done: DONE"]],
  ["| Check | Result |\n|---|---|\n| types | PASS |\n| tests | FAILED |", ["done: PASS", "failed: FAILED"]],
  ["- [ ] TODO: write it\n- [x] **DONE**\n- WIP (IN PROGRESS)", ["todo: TODO", "done: DONE", "doing: WIP", "doing: IN PROGRESS"]],
  ["✅ DONE and ❌ FAIL, ✅ checked, ❌", ["done: ✅ DONE", "failed: ❌ FAIL", "done: ✅", "failed: ❌"]],
  ["Ends with BLOCKED.\n\n[PASS](https://ci.example) \"TODO\"", ["failed: BLOCKED", "done: PASS", "todo: TODO"]],
  // On just its own letters, after what isn't text.
  ["![i](x.png) TODO &nbsp; DONE\\\nPASS `x` FAIL", ["todo: TODO", "done: DONE", "done: PASS", "failed: FAIL"]],
  ["Done, todo, pass. OK, NO, OPEN, ERROR.", []],
  ["`TODO` TODO.md docs/TODO EVENTUAL_FAIL PASS-through PASS/FAIL TODOS x**DONE** DONE`x`y", ["done: DONE"]],
  ["Not DONE, NOT DONE, not PASSED", []],
  ["```\nTODO DONE\n```\n\n<b>TODO</b>", ["todo: TODO"]],
])("%j", async (source, expected) => {
  const text = `${source}\n`;
  const s = await mount(text);
  expect(s.labels()).toEqual(expected);
  expect([await s.writer.textForSave!(), s.onDirty.mock.calls.length]).toEqual([expect.objectContaining({ text, proven: true }), 0]);
});

it.each([false, true])("follows each edit (card: %s)", async (compact) => {
  const s = await mount("It is DON now, PASS.\n\n- FAIL\n", compact);
  const type = (at: number, text: string) => act(() => void s.editor.view.dispatch(s.editor.state.tr.insertText(text, at)));
  type(10, "E");
  expect(s.labels()).toEqual(["done: DONE", "done: PASS", "failed: FAIL"]);
  type(11, "x");
  expect(s.labels()).toEqual(["done: PASS", "failed: FAIL"]);
  act(() => void s.editor.commands.deleteRange({ from: 11, to: 12 }));
  type(1, "Yes. "); // what is after it moves along
  expect(s.labels()).toEqual(["done: DONE", "done: PASS", "failed: FAIL"]);
  act(() => void s.editor.chain().setTextSelection({ from: 12, to: 16 }).toggleCode().run());
  expect(s.labels()).toEqual(["done: PASS", "failed: FAIL"]);
  act(() => void s.editor.commands.undo());
  expect(s.labels()).toEqual(["done: DONE", "done: PASS", "failed: FAIL"]);
  act(() => void s.writer.applyExternal("It is DONE.\n\n- FAIL\n- TODO\n", "outside"));
  expect(s.labels()).toEqual(["done: DONE", "failed: FAIL", "todo: TODO"]);
});
