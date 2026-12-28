// What changed since the last commit: marked beside the text, shown, and put back as it was written there.
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";
import type { Editor } from "@tiptap/core";
import { createRef } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { commitChangeAt, putBack } from "../editor/committed";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";
import { useCommitted } from "../opener/use-committed";

Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
document.elementFromPoint = () => null;
beforeAll(() => void installTestPluginRuntime());
afterEach(cleanup);
const rest = (ms = 20) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

async function mount(text: string, committed: string | null) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error(opened.reason);
  const writer = createRef<Writer>();
  const view = render(<RichEditor text={text} opened={opened} committed={committed} writer={writer as never} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
  await rest();
  const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  const marks = () => Array.from(editor.view.dom.children).flatMap((block) => Array.from(block.classList).filter((name) => name.startsWith("bbmd-git-")).map((name) => `${name.slice(9)}: ${block.textContent}`));
  return { view, editor, marks };
}

describe("changes since the last commit", () => {
  it("are marked, and follow what is typed", async () => {
    const { editor, marks, view } = await mount("# A\n\nnew\n\none two three\n\nend\n", "# A\n\none two\n\ngone\n\nend\n");
    expect(marks()).toEqual(["new: new", "changed: one two three", "gone: one two three"]);
    act(() => editor.view.dispatch(editor.state.tr.insertText("x", 2)));
    await rest(350);
    expect(marks()).toContain("changed: Ax");
    act(() => view.getByRole("button", { name: "Mark what changed since the last commit" }).click());
    expect(marks()).toEqual([]);
    act(() => view.getByRole("button", { name: "Mark what changed since the last commit" }).click());
    await rest();
    expect(marks()).toContain("changed: Ax");
  });

  it("are none without a commit, or when nothing differs", async () => {
    const same = await mount("# A\n\n* x\n", "# A\n\n* x\n");
    expect(same.marks()).toEqual([]);
    cleanup();
    const { view, marks } = await mount("# A\n", null);
    expect(marks()).toEqual([]);
    expect(view.queryByRole("button", { name: /last commit/ })).toBeNull();
  });
});

describe("putting back what was there", () => {
  it.each<[string, string, string, string]>([
    ["a changed block, as it was written", "A\n\n*   x y z more\n\nB\n", "A\n\n*   x y z\n\nB\n", "x y z more"],
    ["a new block", "A\n\nnew\n\nB\n", "A\n\nB\n", "new"],
    ["a deleted block", "A\n\nB\n", "A\n\n__gone__\n\nB\n", "A"],
    ["the first one", "B\n", "__gone__\n\nB\n", "B"],
  ])("%s", async (_, text, committed, block) => {
    const { editor, marks } = await mount(text, committed);
    let at = -1;
    editor.state.doc.forEach((node, pos) => void (node.textContent === block && (at = pos)));
    const old = openDocument(committed);
    if (!old.ok) throw new Error(old.reason);
    const nodes = old.baseline.segments.flatMap((segment) => segment.nodes).map((node) => editor.schema.nodeFromJSON(node.toJSON()));
    act(() => editor.view.dispatch(putBack(editor.state.tr, commitChangeAt(editor.state, at)!, nodes)));
    await rest(350);
    expect(marks()).toEqual([]);
    expect(editor.state.doc.textContent).toBe(old.doc.textContent);
  });
});

it("reads the file of the last commit, once where there is none", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const file = { hostId: "h", absPath: "/r/a.md", rootPath: "/r", dir: "/r", target: { kind: "workspace" } } as never;
    const read = vi.fn(async (_: object) => ({ content: "old", contentEncoding: "utf8" }));
    const hook = renderHook(({ sdk }) => useCommitted(sdk, file, true), { initialProps: { sdk: { files: { read } } as never } });
    await waitFor(() => expect(hook.result.current).toBe("old"));
    expect(read).toHaveBeenCalledWith({ hostId: "h", path: "/r/a.md", rootPath: "/r", ref: "HEAD" });
    read.mockResolvedValue({ content: "newer", contentEncoding: "utf8" });
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    expect(hook.result.current).toBe("newer");
    const fails = vi.fn(async () => Promise.reject(new Error("not a repository")));
    hook.rerender({ sdk: { files: { read: fails } } as never });
    await act(() => vi.advanceTimersByTimeAsync(100_000));
    expect([hook.result.current, fails.mock.calls.length]).toEqual([null, 1]);
  } finally {
    vi.useRealTimers();
  }
});
