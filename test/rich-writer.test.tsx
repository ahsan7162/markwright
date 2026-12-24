import { cleanup, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef, type MutableRefObject } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RichEditor } from "../editor/RichEditor";
import * as fidelity from "../fidelity/document";
import { setProofPortFactory } from "../fidelity/proof-client";
import type { Writer } from "../opener/document-session";
import { fakeWorker } from "./fake-worker";

vi.mock("../fidelity/document", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../fidelity/document")>();
  return { ...actual, openDocument: vi.fn(actual.openDocument) };
});
const opens = vi.mocked(fidelity.openDocument);

const TEXT = ["# Title", "First paragraph.", "| a | b |\n| - | - |\n| 1 | 2 |", "## Tasks", "- [ ] a task", "Last paragraph."].join("\n\n") + "\n";

afterEach(cleanup);

// Tiptap runs onCreate (where the editor adopts its baseline) on the next tick.
async function mount(text: string) {
  const opened = fidelity.openDocument(text);
  if (!opened.ok) throw new Error("gated");
  const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
  const view = render(<RichEditor text={text} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
  const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { view, writer: writer.current!, editor: dom.editor };
}

/** Type `text` at the end of the first textblock whose text starts with `prefix`. */
function typeInto(editor: Editor, prefix: string, text: string) {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock && node.textContent.startsWith(prefix)) at = pos + node.nodeSize - 1;
    return at < 0;
  });
  editor.view.dispatch(editor.state.tr.insertText(text, at));
}

describe("rich editor writer", () => {
  it("re-baselines after a save from the save's own proof, and later saves stay minimal", async () => {
    const { view, writer, editor } = await mount(TEXT);
    expect(writer.getText()).toBe(TEXT); // unedited: the original bytes

    typeInto(editor, "First", " Edited.");
    const first = writer.getText();
    expect(first).toBe(TEXT.replace("First paragraph.", "First paragraph. Edited."));
    opens.mockClear();
    writer.saved(first);
    expect(opens).toHaveBeenCalledTimes(1);
    const hints = opens.mock.calls[0]![2]!;
    expect(hints.previous).toBeDefined();
    expect(hints.parsed?.body).toBe(first); // the proof's parse is passed on, not made again

    // Saved again unchanged: the new baseline gives back exactly what was written.
    expect(writer.getText()).toBe(first);
    typeInto(editor, "Last", " Again.");
    expect(writer.getText()).toBe(first.replace("Last paragraph.", "Last paragraph. Again."));
    view.unmount();
  });

  it("saves through the proof worker, re-baselines from its proof, and later saves stay minimal", async () => {
    const worker = fakeWorker();
    const { view, writer, editor } = await mount(TEXT);
    expect(await writer.textForSave!()).toEqual({ text: TEXT, proven: true }); // unedited: the original bytes
    expect(worker.sent.filter((m) => m.type === "prove")).toHaveLength(0);

    typeInto(editor, "First", " Edited.");
    const { text: first } = await writer.textForSave!();
    expect(first).toBe(TEXT.replace("First paragraph.", "First paragraph. Edited."));
    expect(worker.workerParses).toContain(first); // proven in the worker
    expect(writer.getText()).toBe(first); // the unmount flush reuses it, no second proof
    opens.mockClear();
    writer.saved(first);
    expect(opens).toHaveBeenCalledTimes(1);
    expect(opens.mock.calls[0]![2]!.parsed?.body).toBe(first); // the worker's proof is passed on

    expect((await writer.textForSave!()).text).toBe(first);
    typeInto(editor, "Last", " Again.");
    expect((await writer.textForSave!()).text).toBe(first.replace("Last paragraph.", "Last paragraph. Again."));
    view.unmount();
    setProofPortFactory(null);
  });

  it("saving the original bytes keeps the baseline without opening anything", async () => {
    const { view, writer } = await mount(TEXT);
    opens.mockClear();
    writer.saved(writer.getText());
    expect(opens).not.toHaveBeenCalled();
    view.unmount();
  });
});
