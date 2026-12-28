import { MAX_RICH_BYTES } from "../fidelity/document";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, fireEvent, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { describe, expect, it, vi } from "vitest";
import type { PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import plugin from "../server";
import { AUTOSAVE_MS, MISSING_MS } from "../opener/document-session";

const source: PluginFileOpenerProps["source"] = { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null };
const Original = () => <div>BB PREVIEW</div>;

function fakes(content: string, write = vi.fn(async () => ({ outcome: "written" as const, sha256: "sha_2", sizeBytes: 1 }))) {
  return {
    write,
    sdk: {
      environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) },
      files: {
        read: async () => ({ content, contentEncoding: "utf8" as const, sha256: "sha_1", sizeBytes: content.length, path: "/repo/README.md" }),
        write,
        createPreview: async () => ({ baseUrl: "http://127.0.0.1/preview/abc/" }),
      },
    },
  };
}

async function opener() {
  const app = await loadPluginApp(() => import("../app"));
  const registration = app.fileOpeners.find((entry) => entry.id === "rich-markdown");
  if (!registration) throw new Error("rich-markdown opener not registered");
  return registration;
}

describe("file opener", () => {
  it("registers for .md, .markdown, .mdc and .mdx", async () => {
    const registration = await opener();
    expect(registration.extensions).toEqual(["md", "markdown", "mdc", "mdx"]);
    expect(registration.title).toBe("Markwright");
  });

  it("opens a Markdown file in the rich editor without writing anything", async () => {
    const { sdk, write } = fakes("# Hello\n\nSome **bold** text.\n");
    const view = renderSlot(await opener(), { path: "README.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never });
    expect(await view.findByText("Hello")).toBeTruthy();
    expect(view.queryByText(/editing is off to protect it/)).toBeNull();
    expect(view.getByLabelText("Document").getAttribute("contenteditable")).toBe("true");
    expect(view.getByRole("toolbar", { name: "Formatting" })).toBeTruthy();
    expect(view.getByText("Saved")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(write).not.toHaveBeenCalled();
    view.lifecycle.unmount();
  });

  it("shows Save while there are unsaved changes without adding or removing anything in the header", async () => {
    const { sdk, write } = fakes("# Hello\n\nSome text.\n");
    const view = renderSlot(await opener(), { path: "README.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never });
    await view.findByText("Hello");
    const header = view.getByRole("group", { name: "View" }).parentElement!;
    const save = header.querySelector<HTMLButtonElement>('button[title="Save (⌘S)"]')!;
    expect(save.hidden).toBe(true);
    expect(view.queryByRole("button", { name: "Save" })).toBeNull();
    // On a long page, each element added or removed anywhere makes bb restyle the whole page.
    const changes = new MutationObserver(() => {});
    changes.observe(header, { childList: true, subtree: true });

    const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
    act(() => {
      dom.editor.view.dispatch(dom.editor.state.tr.insertText(" More.", dom.editor.state.doc.content.size - 1));
    });
    expect(await view.findByText("Unsaved")).toBeTruthy();
    expect(view.getByRole("button", { name: "Save" })).toBe(save);
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1), { timeout: AUTOSAVE_MS + 2000 });
    await waitFor(() => expect(view.getByText("Saved: 1 line changed")).toBeTruthy());
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ content: "# Hello\n\nSome text. More.\n" }));
    expect(view.queryByRole("button", { name: "Save" })).toBeNull();
    expect(save.isConnected && save.hidden).toBe(true);
    expect(changes.takeRecords().filter((record) => record.type === "childList")).toEqual([]); // 0.1.0: 2 per save
    changes.disconnect();
    view.lifecycle.unmount();
  });

  it("holds a change Markdown can't write, and lets the user undo it or save it anyway", async () => {
    // jsdom has no layout, and undo scrolls to the cursor.
    Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
    const text = "1. one\n\nMiddle\n\n1. two\n";
    const { sdk, write } = fakes(text);
    const view = renderSlot(await opener(), { path: "held.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never });
    await view.findByText("Middle");
    const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
    const clear = () => {
      let at = -1;
      editor.state.doc.descendants((node, pos) => void (node.isText && node.text === "Middle" && (at = pos)));
      act(() => editor.view.dispatch(editor.state.tr.delete(at - 1, at + 7)));
    };
    clear();
    await view.findByText(/can't be saved exactly/, undefined, { timeout: AUTOSAVE_MS + 2000 });
    expect(view.getByText("Not saved")).toBeTruthy();
    act(() => view.getByRole("button", { name: "Undo" }).click());
    await waitFor(() => expect(view.queryByText(/can't be saved exactly/)).toBeNull(), { timeout: AUTOSAVE_MS + 2000 });
    expect(write).not.toHaveBeenCalled();

    clear();
    await view.findByText(/can't be saved exactly/, undefined, { timeout: AUTOSAVE_MS + 2000 });
    act(() => view.getByRole("button", { name: "Save anyway" }).click());
    await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ content: "1. one\n\n1. two\n" })));
    await waitFor(() => expect(view.getByText("Saved: 1 line removed")).toBeTruthy());
    expect(editor.state.doc.childCount).toBe(1); // one list now, as in the file
    view.lifecycle.unmount();
  });

  it("doesn't say a change is saved when the file can't show it", async () => {
    const text = "| Name | Age |\n| --- | --- |\n| Ann | 5 |\n";
    const { sdk, write } = fakes(text);
    const view = renderSlot(await opener(), { path: "cell.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never });
    await view.findByText("Ann");
    const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
    let at = -1;
    editor.state.doc.descendants((node, pos) => void (node.text === "Ann" && (at = pos)));
    act(() => void editor.chain().setTextSelection(at).setHeading({ level: 2 }).run()); // a cell holds one line of text
    await view.findByText(/can't be saved exactly/, undefined, { timeout: AUTOSAVE_MS + 2000 });
    act(() => view.getByRole("button", { name: "Show me" }).click());
    expect(view.getByText("The file would stay as it is.")).toBeTruthy();
    act(() => view.getByRole("button", { name: "Save anyway" }).click());
    await waitFor(() => expect(view.getByText("Saved")).toBeTruthy());
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ content: text }));
    expect(editor.getJSON()).not.toMatchObject({ content: [{ content: [{}, { content: [{ content: [{ type: "heading" }] }] }] }] });
    expect(view.queryByRole("heading", { name: "Ann" })).toBeNull(); // as in the file
    view.lifecycle.unmount();
  });

  it("saves only by hand when autosave is off, with Discard beside Save", async () => {
    const { sdk, write } = fakes("# Hello\n");
    const view = renderSlot(await opener(), { path: "README.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never, settings: { autosave: false } });
    await view.findByText("Hello");
    const shown = () => view.queryAllByRole("button", { name: /^(Save|Discard)$/ }).map((button) => button.textContent);
    expect(shown()).toEqual([]);
    const type = () => {
      const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
      act(() => editor.view.dispatch(editor.state.tr.insertText(" there", 6)));
    };
    type();
    expect(shown()).toEqual(["Save", "Discard"]);
    act(() => view.getByRole("button", { name: "Discard" }).click());
    expect(await view.findByText("Hello")).toBeTruthy();
    expect(shown()).toEqual([]);
    act(() => view.getByRole("button", { name: "Bring them back" }).click());
    expect(await view.findByText("Hello there")).toBeTruthy();
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_MS + 200))));
    expect(write).not.toHaveBeenCalled();
    await act(async () => view.getByRole("button", { name: "Save" }).click());
    await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ content: "# Hello there\n" })));
    view.lifecycle.unmount();
  });

  it("goes on with a kept draft when saving by hand, and asks first when not", async () => {
    const kept = JSON.stringify({ text: "# Draft\n", baseSha: "sha_1", at: Date.now() });
    vi.stubGlobal("localStorage", { getItem: () => kept, setItem: () => {}, removeItem: () => {} });
    try {
      for (const autosave of [false, true]) {
        const { sdk, write } = fakes("# Hello\n");
        const view = renderSlot(await opener(), { path: "README.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never, settings: { autosave } });
        if (autosave) {
          expect(await view.findByText("Hello")).toBeTruthy();
          expect(view.getByRole("button", { name: "Restore" })).toBeTruthy();
        } else {
          expect(await view.findByText("Draft")).toBeTruthy();
          expect(view.getByText("Unsaved")).toBeTruthy();
          act(() => view.getByRole("button", { name: "Discard" }).click());
          expect(await view.findByText("Hello")).toBeTruthy();
          expect(view.getByRole("button", { name: "Bring them back" })).toBeTruthy();
        }
        expect(write).not.toHaveBeenCalled();
        view.lifecycle.unmount();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows the file's text in the source view after Discard", async () => {
    const { sdk, write } = fakes("# Hello\n");
    const view = renderSlot(await opener(), { path: "README.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never, settings: { autosave: false } });
    await view.findByText("Hello");
    act(() => view.getByRole("button", { name: "Source" }).click());
    const text = () => (view.getByLabelText("Markdown source") as HTMLTextAreaElement).value;
    fireEvent.change(view.getByLabelText("Markdown source"), { target: { value: "# Mine\n" } });
    act(() => view.getByRole("button", { name: "Discard" }).click());
    expect(text()).toBe("# Hello\n");
    act(() => view.getByRole("button", { name: "Bring them back" }).click());
    expect(text()).toBe("# Mine\n");
    expect(write).not.toHaveBeenCalled();
    view.lifecycle.unmount();
  });

  it("leaves the caret and the selection in the source alone while it saves", async () => {
    const { sdk, write } = fakes("# Hello\n\nText.\n");
    const view = renderSlot(await opener(), { path: "caret.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never });
    await view.findByText("Hello");
    act(() => view.getByRole("button", { name: "Source" }).click());
    const field = view.getByLabelText("Markdown source") as HTMLTextAreaElement;
    const chosen = () => [field.selectionStart, field.selectionEnd];
    fireEvent.change(field, { target: { value: "# Hello\n\nText. a\n" } });
    field.setSelectionRange(9, 13);
    await view.findByText("Unsaved");
    expect(chosen()).toEqual([9, 13]);
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1), { timeout: AUTOSAVE_MS + 2000 });
    await view.findByText(/^Saved: /);
    expect(chosen()).toEqual([9, 13]);
    view.lifecycle.unmount();
  });

  it("marks an agent's change, and saves an undo like any edit: by itself, or on Save", async () => {
    for (const autosave of [true, false]) {
      const { sdk, write } = fakes("# Hello\n\nText.\n");
      const view = renderSlot(await opener(), { path: "README.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never, settings: { autosave } });
      await view.findByText("Hello");
      const bar = view.container.querySelector<HTMLElement>('[aria-label="Changes from outside"]')!;
      expect(bar.hidden).toBe(true);
      const read = sdk.files.read;
      sdk.files.read = async () => ({ ...(await read()), content: "# Hello\n\nAgent text.\n", sha256: "sha_agent" });
      act(() => void window.dispatchEvent(new Event("focus")));
      await waitFor(() => expect(bar.hidden).toBe(false));
      expect(view.getByText("1 block changed outside Markwright")).toBeTruthy();
      await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_MS + 200));
      expect(write).not.toHaveBeenCalled(); // showing it writes nothing
      act(() => view.getByRole("button", { name: "Undo all" }).click());
      expect(bar.hidden).toBe(true);
      if (!autosave) {
        await act(async () => void (await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_MS + 200))));
        expect(write).not.toHaveBeenCalled();
        act(() => view.getByRole("button", { name: "Save" }).click());
      }
      await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ content: "# Hello\n\nText.\n", expectedSha256: "sha_agent" })), { timeout: AUTOSAVE_MS + 2000 });
      view.lifecycle.unmount();
    }
  });

  describe("earlier versions", () => {
    /** The opener with the plugin's own store behind it. */
    const open = async (versions: string[], autosave = true) => {
      const host = createFakePluginHost({ pluginId: "markwright" });
      await plugin(host.bb);
      const method = (name: string) => (input: unknown) => host.harness.behavior.callRpc(name, input) as never;
      const rpc = { history_add: vi.fn(method("history_add")), history_list: method("history_list"), history_get: method("history_get"), history_authors: method("history_authors") };
      for (const text of versions) await rpc.history_add({ host: "host_1", path: "/repo/README.md", kind: "outside", text });
      const { sdk, write } = fakes("# Now\n");
      const view = renderSlot(await opener(), { path: "README.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never, settings: { autosave }, rpc });
      await view.findByText("Now");
      act(() => view.getByRole("button", { name: "History" }).click());
      const rows = () => Array.from(view.getByRole("list", { name: "Earlier versions" }).querySelectorAll("button"));
      return { host, rpc, view, write, rows };
    };

    it("says so when there are none, and shows the first ones as they come", async () => {
      const { host, view, rows } = await open([]);
      expect(await view.findByText(/No earlier versions yet/)).toBeTruthy();
      const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
      act(() => editor.view.dispatch(editor.state.tr.insertText("!", 4)));
      await waitFor(() => expect(host.harness.inspection.realtimeSignals).toHaveLength(2), { timeout: AUTOSAVE_MS + 2000 });
      await view.emitRealtime("history-changed", { host: "host_1", path: "/repo/README.md" });
      await waitFor(() => expect(rows().map((row) => row.lastChild!.textContent)).toEqual(["Saved here", "Written outside Markwright"]));
      view.lifecycle.unmount();
    });

    it("goes back to a version, which is saved like any edit", async () => {
      const { view, write, rows, rpc } = await open(["# Old\n", "# Now\n"]);
      await waitFor(() => expect(rows()).toHaveLength(2));
      act(() => rows()[0]!.click());
      expect(await view.findByText(/same as this version/)).toBeTruthy();
      expect(view.queryByRole("button", { name: "Go back to this version" })).toBeNull();
      act(() => rows()[1]!.click());
      const back = await view.findByRole("button", { name: "Go back to this version" });
      await act(async () => back.click());
      expect(view.getByLabelText("Document").textContent).toBe("Old");
      expect(view.queryByRole("list", { name: "Earlier versions" })).toBeNull();
      await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ content: "# Old\n", expectedSha256: "sha_1" })), { timeout: AUTOSAVE_MS + 2000 });
      await waitFor(() => expect(rpc.history_add).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "restored", text: "# Old\n" })));
      view.lifecycle.unmount();
    });

    it("waits for Save when saving by hand, and Discard returns to the file", async () => {
      const { view, write, rows } = await open(["# Old\n"], false);
      await waitFor(() => expect(rows()).toHaveLength(1));
      act(() => rows()[0]!.click());
      const back = await view.findByRole("button", { name: "Go back to this version" });
      await act(async () => back.click());
      await act(async () => void (await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_MS + 200))));
      expect(view.getByText("Unsaved")).toBeTruthy();
      act(() => view.getByRole("button", { name: "Discard" }).click());
      expect(view.getByLabelText("Document").textContent).toBe("Now");
      expect(write).not.toHaveBeenCalled();
      view.lifecycle.unmount();
    });

    it("opens a version rich editing refuses in the source view, and saves exactly that", async () => {
      const big = `# Old\n\n${"x".repeat(MAX_RICH_BYTES)}\n`;
      const { view, write, rows } = await open([big]);
      await waitFor(() => expect(rows()).toHaveLength(1));
      act(() => rows()[0]!.click());
      const back = await view.findByRole("button", { name: "Go back to this version" });
      await act(async () => back.click());
      expect((view.getByLabelText("Markdown source") as HTMLTextAreaElement).value).toBe(big);
      await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ content: big })), { timeout: AUTOSAVE_MS + 2000 });
      view.lifecycle.unmount();
    });
  });

  it("restores a draft that rich editing refuses in the source view", async () => {
    const text = `# Draft\n\n${"x".repeat(MAX_RICH_BYTES)}\n`;
    const kept = JSON.stringify({ text, baseSha: "sha_1", at: Date.now() });
    vi.stubGlobal("localStorage", { getItem: () => kept, setItem: () => {}, removeItem: () => {} });
    try {
      const { sdk, write } = fakes("# Hello\n");
      const view = renderSlot(await opener(), { path: "README.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never });
      const restore = await view.findByRole("button", { name: "Restore" });
      act(() => restore.click());
      expect((view.getByLabelText("Markdown source") as HTMLTextAreaElement).value).toBe(text);
      await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ content: text })), { timeout: AUTOSAVE_MS + 2000 });
      view.lifecycle.unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("offers a copy when the file is gone, and opens it", async () => {
    const { sdk, write } = fakes("# Plan\n");
    const view = renderSlot(await opener(), { path: "docs/plan.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never });
    await view.findByText("Plan");
    sdk.files.read = async () => Promise.reject(Object.assign(new Error("HTTP 404"), { code: "ENOENT" }));
    act(() => void window.dispatchEvent(new Event("focus")));
    await view.findByText(/moved or deleted/, undefined, { timeout: MISSING_MS + 1000 });
    expect(view.getByText("File is missing")).toBeTruthy();

    act(() => view.getByRole("button", { name: "Save a copy" }).click());
    const input = view.getByLabelText("Save the copy as") as HTMLInputElement;
    expect(input.value).toBe("docs/plan-copy.md");
    const submit = async (value: string) => {
      fireEvent.change(input, { target: { value } });
      await act(async () => view.getByRole("button", { name: "Save copy" }).click());
    };
    await submit("../../out.md");
    expect(view.getByText("The file path leaves its folder.")).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
    write.mockResolvedValueOnce({ outcome: "conflict", currentSha256: "x" } as never);
    await submit("docs/other.md");
    expect(view.getByText("There is already a file with that name.")).toBeTruthy();
    await submit("notes/plan");
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ path: "/repo/notes/plan.md", rootPath: "/repo", content: "# Plan\n", expectedSha256: null }));
    expect(view.getByRole("button", { name: "notes/plan.md" })).toBeTruthy();
    view.lifecycle.unmount();
  });

  it("shows what the last save changed, and all since the file was opened", async () => {
    const { sdk } = fakes("# Hello\n\nSome text.\n");
    const view = renderSlot(await opener(), { path: "README.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never });
    await view.findByText("Hello");
    const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
    const note = view.getByText("Saved").closest("button")!;
    expect(note.disabled).toBe(true);
    const type = (text: string, at: number) => act(() => editor.view.dispatch(editor.state.tr.insertText(text, at)));
    type(" there", 6);
    await view.findByText("Saved: 1 line changed", undefined, { timeout: AUTOSAVE_MS + 2000 });
    expect(note.title).toContain("− # Hello\n+ # Hello there");
    type(" More.", editor.state.doc.content.size - 1);
    await waitFor(() => expect(note.title).toContain("− Some text.\n+ Some text. More."), { timeout: AUTOSAVE_MS + 2000 });

    expect(view.queryByRole("region", { name: "What changed" })).toBeNull();
    act(() => note.click());
    const shown = () => view.getByRole("region", { name: "What changed" }).textContent;
    expect(shown()).toContain("+Some text. More.");
    expect(shown()).not.toContain("+# Hello there");
    act(() => view.getByRole("button", { name: "Since I opened this file" }).click());
    expect(shown()).toContain("+# Hello there");
    expect(shown()).toContain("+Some text. More.");
    act(() => view.getByRole("button", { name: "Close" }).click());
    expect(view.queryByRole("region", { name: "What changed" })).toBeNull();
    view.lifecycle.unmount();
  });

  it("falls back to bb's preview for a gated file and says why", async () => {
    const { sdk, write } = fakes("x".repeat(MAX_RICH_BYTES + 1));
    const view = renderSlot(await opener(), { path: "notes.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never });
    expect(await view.findByText("BB PREVIEW")).toBeTruthy();
    expect(view.getByText(/this file is larger than 4 MB/)).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
    view.lifecycle.unmount();
  });

  it("refuses a path that climbs out of the workspace", async () => {
    const { sdk } = fakes("# x\n");
    const view = renderSlot(await opener(), { path: "../../etc/notes.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never });
    expect(await view.findByText(/leaves its folder/)).toBeTruthy();
    view.lifecycle.unmount();
  });
});
