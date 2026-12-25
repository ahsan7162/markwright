// The lines beside the text that show who changed each block last.
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { createRef, type MutableRefObject } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FileAuthors } from "../editor/authors";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import { AUTOSAVE_MS, type Writer } from "../opener/document-session";
import plugin from "../server";

const stored = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value), removeItem: (key: string) => void stored.delete(key) });
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = vi.fn();
afterEach(() => {
  cleanup();
  stored.clear();
});

const shown = (dom: Element) => Array.from(dom.querySelectorAll(".bbmd-by-you, .bbmd-by-outside")).map((block) => `${block.classList.contains("bbmd-by-you") ? "you" : "outside"}: ${block.textContent}`);
const wait = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));

describe("who changed what, in the editor", () => {
  const TEXT = `---
title: x
---

# Plan

Some text
over two lines.

1. [link](a.md)

   More of it.
2. two
   - inner *one*
   - inner two

- [ ] open
- [x] done

> [!NOTE]
> A callout.
>
> - in it

> A quote
> goes on.

| a | b |
|---|---|
| 1 | 2 |

\`\`\`js
code();

more();
\`\`\`

Setext
===
`;
  /** `changed`: words in the lines something outside changed. */
  const authorsOf = (text: string, ...changed: string[]): FileAuthors => ({ text, lines: text.split("\n").map((line) => (changed.some((word) => line.includes(word)) ? 0 : -1)), changes: [{ who: "outside", at: 0, after: false }] });
  const mount = async (text: string, authors: FileAuthors | null | undefined, file = text) => {
    const opened = openDocument(text);
    if (!opened.ok) throw new Error("gated");
    const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
    const onDirty = vi.fn();
    const ui = (next: typeof authors) => <RichEditor text={text} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={onDirty} onOpenLink={() => {}} unsaved={text !== file} authors={next} />;
    const view = render(ui(authors));
    const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
    await wait(20);
    return { view, editor, writer: writer.current!, onDirty, lines: () => shown(editor.view.dom), give: async (next: typeof authors) => (view.rerender(ui(next)), wait(20)) };
  };

  it("is on just the block, or the item, that has the line", async () => {
    for (const [word, block] of [
      ["Plan", "Plan"],
      ["over two", "Some text over two lines."],
      ["[link]", "link"],
      ["More of", "More of it."],
      ["2. two", "two"],
      ["inner *one*", "inner one"],
      ["inner two", "inner two"],
      ["[x] done", "done"],
      ["A callout", "[!NOTE]\nA callout."],
      ["- in it", "in it"],
      ["goes on", "A quote goes on."],
      ["| 1", "ab12"],
      ["more()", "code();\n\nmore();"],
      ["===", "Setext"],
      ["title", null], // front matter isn't in the document
    ] as const) {
      const s = await mount(TEXT, authorsOf(TEXT, word));
      expect([word, s.lines().map((line) => line.replace(/\n(?=over|goes)/g, " ").replace(/^outside: (JavaScript|.*Copy)?(?=code)/, "outside: "))]).toEqual([word, block ? [expect.stringContaining(`outside: ${block}`)] : []]);
      expect([await s.writer.textForSave!(), s.onDirty.mock.calls.length]).toEqual([expect.objectContaining({ text: TEXT, proven: true }), 0]);
      s.view.unmount();
    }
  });

  it("turns to the user when they change something, and back when they undo that", async () => {
    const text = "One.\n\nTwo.\n\n- [ ] a\n- [ ] b\n";
    const s = await mount(text, authorsOf(text, "One", "a", "b"));
    expect(s.lines()).toEqual(["outside: One.", "outside: a", "outside: b"]);
    act(() => void s.editor.commands.insertContentAt(1, "My "));
    let item = -1;
    s.editor.state.doc.descendants((node, pos) => void (node.type.name === "taskItem" && item < 0 && (item = pos)));
    act(() => s.editor.view.dispatch(s.editor.state.tr.setNodeAttribute(item, "checked", true)));
    act(() => void s.editor.commands.insertContentAt(s.editor.state.doc.content.size, "<p>End.</p><p></p>"));
    await wait(350);
    expect(s.lines()).toEqual(["you: My One.", "you: a", "outside: b", "you: End."]);
    expect(s.editor.view.dom.querySelector("p")!.title).toMatch(/^Last changed by you, .*20\d\d/);
    for (let i = 0; i < 3; i += 1) act(() => void s.editor.commands.undo());
    await wait(350);
    expect(s.lines()).toEqual(["outside: One.", "outside: a", "outside: b"]);
    await s.give(undefined); // asked again: what is there stays
    expect(s.lines()).toHaveLength(3);
    await s.give(null);
    expect(s.lines()).toEqual([]);
    s.view.unmount();
  });

  it("shows what a restored draft has more than the file as the user's", async () => {
    const file = "One.\n\nTwo.\n\nThree.\n";
    const s = await mount("One.\n\nMine.\n\nTwo.\n\nThree.\n", authorsOf(file, "Two"), file);
    expect(s.lines()).toEqual(["you: Mine.", "outside: Two."]);
    s.view.unmount();
  });
});

describe("who changed what, in the app", () => {
  it("knows it from the history, also what changed while the file was closed", async () => {
    const host = createFakePluginHost({ pluginId: "markwright" });
    await plugin(host.bb);
    const names = ["history_add", "history_list", "history_get", "history_authors"];
    const rpc = Object.fromEntries(names.map((name) => [name, vi.fn((input: unknown) => host.harness.behavior.callRpc(name, input) as never)]));
    const disk = { content: "# Plan\n\n- one\n- two\n- three\n", sha256: "sha_1" };
    await rpc.history_add!({ host: "host_1", path: "/repo/README.md", kind: "outside", text: disk.content.replace("two", "2") });
    const sdk = {
      environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) },
      files: {
        read: async () => ({ ...disk, contentEncoding: "utf8", sizeBytes: 1, path: "/repo/README.md" }),
        write: async ({ content }: { content: string }) => (Object.assign(disk, { content, sha256: `sha_${content.length}` }), { outcome: "written" as const, sha256: disk.sha256, sizeBytes: 1 }),
        createPreview: async () => ({ baseUrl: "http://127.0.0.1/p/" }),
      },
    };
    const app = await loadPluginApp(() => import("../app"));
    const source = { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null } as never;
    const open = async () => {
      const view = renderSlot(app.fileOpeners[0]!, { path: "README.md", source, Original: () => null, experimental_lineRange: null }, { sdk: sdk as never, settings: { autosave: true }, rpc });
      await view.findByText(/Plan/);
      await wait(30);
      return { view, dom: () => view.getByLabelText("Document") as HTMLElement & { editor: Editor }, click: (name: string) => act(async () => view.getByRole("button", { name }).click()) };
    };

    const s = await open();
    expect([shown(s.dom()), rpc.history_authors!.mock.calls.length]).toEqual([[], 0]); // off, until it is asked for
    await s.click("History");
    await s.click("Who changed what");
    await waitFor(() => expect(shown(s.dom())).toEqual(["outside: two"]));
    expect(s.dom().querySelector<HTMLElement>(".bbmd-by-outside")!.title).toMatch(/^Last changed outside Markwright, after /);

    act(() => void s.dom().editor.commands.insertContentAt(1, "My "));
    await waitFor(() => expect(disk.content).toContain("# My Plan"), { timeout: AUTOSAVE_MS + 2000 });
    expect(shown(s.dom())).toEqual(["you: My Plan", "outside: two"]);
    // Something else writes: never the user's, not even for a moment.
    Object.assign(disk, { content: disk.content.replace("three", "three, theirs"), sha256: "sha_agent" });
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => {
      expect(shown(s.dom()).filter((line) => line.startsWith("you"))).toEqual(["you: My Plan"]);
      expect(shown(s.dom())).toContain("outside: three, theirs");
    });
    s.view.lifecycle.unmount();

    const again = await open(); // still on
    await waitFor(() => expect(shown(again.dom())).toEqual(["you: My Plan", "outside: two", "outside: three, theirs"]));
    await again.click("Source");
    expect(again.view.queryByText(/Who changed it last/)).toBeNull();
    await again.click("Rich");
    await waitFor(() => expect(shown(again.dom())).toHaveLength(3));
    await again.click("Hide");
    expect([shown(again.dom()), stored.size]).toEqual([[], 0]);
    again.view.lifecycle.unmount();
    await host.harness.lifecycle.dispose();
  });
});
