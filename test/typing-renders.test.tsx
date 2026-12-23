// Typing plain text must not re-render the editor's shell, and a re-render must not make
// Tiptap apply its options again: both cost time in proportion to the whole document.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef, Profiler, type MutableRefObject } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";

const TEXT = ["# Title", "First paragraph.", "See [the docs](./docs.md) here.", "Last paragraph."].join("\n\n") + "\n";

afterEach(cleanup);

function mount() {
  const opened = openDocument(TEXT);
  if (!opened.ok) throw new Error("gated");
  const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
  const commits = vi.fn();
  // The parent passes new callbacks on every render, like a save status change does.
  const element = () => (
    <Profiler id="editor" onRender={commits}>
      <RichEditor text={TEXT} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />
    </Profiler>
  );
  const view = render(element());
  const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  // jsdom has no layout.
  vi.spyOn(dom.editor.view, "coordsAtPos").mockReturnValue({ left: 0, right: 0, top: 0, bottom: 0 });
  return { view, editor: dom.editor, dom, commits, rerender: () => view.rerender(element()) };
}

const caretIn = (editor: Editor, text: string) => {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text!.includes(text)) at = pos + node.text!.indexOf(text) + 2;
    return at < 0;
  });
  act(() => {
    editor.commands.setTextSelection(at);
  });
};
const type = (editor: Editor, text: string) => {
  for (const key of text) act(() => editor.view.dispatch(editor.state.tr.insertText(key)));
};

describe("typing", () => {
  it("in plain text re-renders nothing after the first key", () => {
    const { editor, commits } = mount();
    caretIn(editor, "First");
    type(editor, "a"); // Undo becomes available
    commits.mockClear();
    type(editor, "bcdef");
    expect(commits).not.toHaveBeenCalled();
    expect(editor.state.doc.child(1).textContent).toBe("Fiabcdefrst paragraph.");
  });

  it("in a link still moves the link bubble along", () => {
    const { editor, commits } = mount();
    act(() => {
      editor.commands.focus();
    });
    caretIn(editor, "the docs");
    commits.mockClear();
    type(editor, "xy");
    expect(commits.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe("a re-render", () => {
  it("gives Tiptap no new options, and the keys still reach the latest render", () => {
    const { view, editor, dom, rerender } = mount();
    const setOptions = vi.spyOn(editor, "setOptions");
    const updateState = vi.spyOn(editor.view, "updateState");
    rerender();
    rerender();
    expect(setOptions).not.toHaveBeenCalled();
    expect(updateState).not.toHaveBeenCalled();
    fireEvent.keyDown(dom, { key: "k", metaKey: true });
    expect(view.getByPlaceholderText("https://… or ./other.md or #heading")).toBeTruthy();
  });
});
