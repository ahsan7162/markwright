import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { createRef, type MutableRefObject } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import { AUTOSAVE_MS, type Writer } from "../opener/document-session";
import plugin from "../server";
import type { Suggestion } from "../suggestions/store";

afterEach(cleanup);
// jsdom has no layout: ⌘Z scrolls to the caret, and the arrows to a change.
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = vi.fn();

const words = (element: Element) => (element.matches("li[data-checked]") ? element.querySelector("div")! : element).textContent!;
/** Each suggestion in `dom`: what is there now, and what would be. */
const suggestions = (dom: Element) =>
  Array.from(dom.querySelectorAll(".bbmd-change")).map((box) => {
    const now: string[] = [];
    for (let above = box.previousElementSibling; above?.classList.contains("bbmd-old"); above = above.previousElementSibling) now.unshift(words(above));
    return `${now.join(" + ")} > ${Array.from(box.querySelector(".bbmd-new")?.children ?? []).map(words).join(" + ")}`;
  });
const press = (dom: Element, index: number, name: "Accept" | "Reject") =>
  act(() => Array.from(dom.querySelectorAll(".bbmd-change")[index]!.querySelectorAll("button")).find((button) => button.textContent === name)!.click());

const A = "# Plan\nFirst  line.\n\n* one\n* two\n\n|a|b|\n|-|-|\n|1|2|\n\nLast 2 \\* 3.\n";
/** What the agent makes of it: a paragraph edited, an item and a table changed, the last block gone. */
const B = A.replace("First  line.", "First   new line.").replace("* two\n", "* two\n* three\n").replace("|1|2|", "| 1 | 3 |").replace("\nLast 2 \\* 3.\n", "");

describe("suggestions in the editor", () => {
  const mount = async (file: string, suggestion: Partial<Suggestion> & { text: string }, unsaved = false) => {
    const opened = openDocument(file);
    if (!opened.ok) throw new Error("gated");
    const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
    const [onDirty, onSuggestion] = [vi.fn(), vi.fn()];
    const ui = (next: Suggestion | null) => <RichEditor text={file} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={onDirty} onOpenLink={() => {}} suggestion={next} onSuggestion={onSuggestion} unsaved={unsaved} />;
    const full = { id: 1, base: file, settled: [], ...suggestion };
    const view = render(ui(full));
    const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
    const { dom } = editor.view;
    return {
      view,
      editor,
      onDirty,
      onSuggestion,
      give: (next: Partial<Suggestion> | null) => act(() => view.rerender(ui(next && { ...full, ...next }))),
      marks: () => suggestions(dom),
      bar: () => view.queryByRole("region", { name: /^(Suggested changes|Changes from outside)$/ })?.querySelector("[aria-live]")?.textContent?.trim() ?? null,
      on: (index: number, name: "Accept" | "Reject") => press(dom, index, name),
      click: (name: string) => act(() => view.getByRole("button", { name }).click()),
      outside: (next: string) => act(() => void expect(writer.current!.applyExternal(next, "outside")).toBe(true)),
      choose: (next: string) => writer.current!.applyExternal(next, "chosen"),
      save: async () => {
        const { text } = await writer.current!.textForSave!();
        act(() => writer.current!.saved(text));
      },
      text: async () => {
        const saved = await writer.current!.textForSave!();
        expect(saved.proven).toBe(true);
        return saved.text;
      },
    };
  };

  it("shows them on the document without changing it", async () => {
    const s = await mount(A, { text: B });
    expect(s.marks()).toEqual(["First  line. > First   new line.", " > three", "ab12 > ab13", "Last 2 * 3. > "]);
    expect(s.bar()).toBe("4 suggested changes");
    expect(s.editor.state.doc.textContent).not.toContain("three");
    expect(await s.text()).toBe(A);
    s.click("Reject all");
    expect([s.bar(), s.marks(), await s.text()]).toEqual([null, [], A]);
    expect(s.onDirty).not.toHaveBeenCalled();
    expect(s.onSuggestion.mock.calls.map(([event]) => event)).toEqual([{ kind: "settled", settled: [0, 1, 2, 3] }, { kind: "done", lost: 0 }]);
  });

  it("puts in what is accepted, as the agent wrote it, and only that", async () => {
    const s = await mount(A, { text: B });
    s.on(2, "Accept");
    expect(s.onDirty).toHaveBeenCalledTimes(1);
    expect(await s.text()).toBe(A.replace("|1|2|", "| 1 | 3 |"));
    s.on(0, "Reject");
    s.on(0, "Accept");
    expect(await s.text()).toBe(A.replace("|1|2|", "| 1 | 3 |").replace("* two\n", "* two\n* three\n"));
    expect(s.bar()).toBe("1 suggested change");
    act(() => void s.editor.commands.undo()); // one ⌘Z, one suggestion
    expect(await s.text()).toBe(A.replace("|1|2|", "| 1 | 3 |"));
  });

  it("gives the agent's version when all are accepted", async () => {
    const s = await mount(A, { text: B });
    s.click("Accept all");
    expect(await s.text()).toBe(B);
  });

  it("is done when the user takes the file's version, which has it, over a draft", async () => {
    const s = await mount(A.replace("Last", "Draft"), { text: B, base: A }, true);
    s.onSuggestion.mockClear();
    act(() => void expect(s.choose(B)).toBe(true));
    expect([s.bar(), new Set(s.onSuggestion.mock.calls.map(([event]) => event.kind))]).toEqual([null, new Set(["done"])]);
  });

  it("counts an accepted one as settled only when the file has it", async () => {
    const s = await mount(A, { text: B });
    s.on(0, "Accept");
    expect(s.onSuggestion).not.toHaveBeenCalled();
    await s.save();
    expect(s.onSuggestion.mock.calls).toEqual([[{ kind: "settled", settled: [0] }]]);
    s.click("Accept all");
    expect(s.onSuggestion).toHaveBeenCalledTimes(1);
    await s.save();
    expect(s.onSuggestion.mock.calls.slice(1)).toEqual([[{ kind: "settled", settled: [1, 2, 3] }], [{ kind: "done", lost: 0 }]]);
  });

  it("never takes what the user wrote since for a suggestion", async () => {
    const file = A.replace("# Plan\n", "# Plan, mine\n\nMy own.\n\n").replace("* one", "* one, mine").replace("Last 2 \\* 3.", "Last 2 \\* 3, mine.");
    const s = await mount(file, { base: A, text: B });
    expect(s.marks()).toEqual(["First  line. > First   new line.", " > three", "ab12 > ab13", "Last 2 * 3, mine. > "]);
    s.on(3, "Reject");
    s.click("Accept all");
    expect(await s.text()).toBe(file.replace("First  line.", "First   new line.").replace("* two\n", "* two\n* three\n").replace("|1|2|", "| 1 | 3 |"));
  });

  it("never takes out the user's own text with the text around it", async () => {
    const base = "One.\n\nTwo is here.\n\nThree is here.\n\nFour.\n";
    for (const [name, text, file, after] of [
      ["the block it removes was replaced", base.replace("Two is here.\n\n", ""), base.replace("Two is here.", "Mine."), null],
      ["between two it removes", "One.\n\nFour.\n", base.replace("Three", "Mine.\n\nThree"), null],
      ["between two it makes one", "One.\n\nBoth here, two and three.\n\nFour.\n", base.replace("Three", "Mine.\n\nThree"), null],
      ["in a list it removes", "One.\n", "One.\n\n- a\n- mine\n- b\n", "One.\n\n- a\n- b\n"],
    ] as const) {
      const s = await mount(file, { base: after ?? base, text });
      if (s.marks().length) s.click("Accept all");
      expect([name, await s.text()]).toEqual([name, expect.stringMatching(/mine/i)]);
      s.view.unmount();
    }
  });

  it("isn't done while what was accepted is still unsaved, also after a look at the source", async () => {
    const s = await mount(B, { base: A, text: B }, true);
    expect([s.bar(), s.onSuggestion.mock.calls]).toEqual([null, []]);
    act(() => s.editor.view.dispatch(s.editor.state.tr.insertText("!", 3)));
    await s.save();
    expect(s.onSuggestion.mock.calls.at(-1)).toEqual([{ kind: "done", lost: 0 }]);
  });

  it("doesn't offer again what was settled, or what the file has already", async () => {
    const s = await mount(A.replace("* two\n", "* two\n* three\n"), { base: A, text: B, settled: [0] });
    expect(s.marks()).toEqual(["ab12 > ab13", "Last 2 * 3. > "]);
    s.give({ base: A, text: B, settled: [0, 2] }); // settled in another panel
    expect(s.marks()).toEqual(["Last 2 * 3. > "]);
    s.give(null);
    expect([s.bar(), s.marks()]).toEqual([null, []]);
  });

  it("puts a new suggestion in the place of the old one", async () => {
    const s = await mount(A, { text: B });
    s.give({ id: 2, base: A, text: A.replace("one", "One!") });
    expect(s.marks()).toEqual(["one > One!"]);
  });

  it("waits while a change from outside is marked, and finds its place again", async () => {
    const s = await mount(A, { text: B });
    const next = A.replace("# Plan\n", "# Plan\nAdded.\n\n");
    s.outside(next);
    expect(s.bar()).toBe("1 block changed outside Markwright. Suggestions come next.");
    s.click("Undo all");
    expect(s.bar()).toBe("4 suggested changes");
    expect(await s.text()).toBe(A);
    s.outside(next);
    s.click("Keep all");
    expect(s.marks()[0]).toBe("First  line. > First   new line.");
    s.click("Accept all");
    expect(await s.text()).toBe(next.replace("First  line.", "First   new line.").replace("* two\n", "* two\n* three\n").replace("|1|2|", "| 1 | 3 |").replace("\nLast 2 \\* 3.\n", ""));
  });

  it("keeps the file's line ends, and says when it can't show one", async () => {
    const crlf = (text: string) => text.replace(/\n/g, "\r\n");
    const s = await mount(crlf(A), { base: A, text: B });
    s.click("Accept all");
    expect(await s.text()).toBe(crlf(B));
    s.view.unmount();
    const t = await mount(A, { text: 'import x from "y"\n\n' + A });
    expect(t.onSuggestion).toHaveBeenCalledWith({ kind: "unreadable" });
    expect(t.bar()).toBeNull();
  });

  it("works on an empty file", async () => {
    const s = await mount("", { text: "# New\n\nText.\n" });
    expect(s.marks()).toEqual([" > New + Text."]);
    s.click("Accept all");
    expect(await s.text()).toBe("# New\n\nText.\n");
  });
});

describe("bb markwright propose", () => {
  const start = async (files: Record<string, string>, hosts = ["host_1"]) => {
    const host = createFakePluginHost({
      pluginId: "markwright",
      sdk: {
        threads: { get: async () => ({ environmentId: "env_1" }) },
        environments: { get: async () => ({ hostId: "host_1" }) },
        hosts: { list: async () => hosts.map((id) => ({ id })) },
        files: {
          read: async ({ path }: { path: string }) => {
            if (!(path in files)) throw new Error("no such file");
            return { content: files[path], contentEncoding: "utf8" };
          },
        },
      } as never,
    });
    await plugin(host.bb);
    const rpc = (name: string, input: unknown) => host.harness.behavior.callRpc(name, input) as never;
    return {
      host,
      files,
      rpc,
      run: (args: string, context: object = { cwd: "/repo/docs", threadId: "t" }) => host.harness.behavior.runCli(["propose", ...args.split(" ")], context),
      waiting: (path = "/repo/README.md") => rpc("suggestion_get", { host: "host_1", path }) as Promise<Suggestion | null>,
    };
  };
  const files = () => ({ "/repo/README.md": A, "/tmp/new.md": B, "/tmp/old.md": "# Before\n" });

  it("keeps the suggestion and leaves the file alone", async () => {
    const { run, waiting, host } = await start(files());
    const result = await run("../README.md --from /tmp/new.md");
    expect(result).toMatchObject({ exitCode: 0, stderr: "" });
    expect(result.stdout).toMatch(/^Suggested changes to \/repo\/README.md\. .*The file is unchanged until then/);
    expect(await waiting()).toMatchObject({ base: A, text: B, settled: [] });
    expect(host.harness.inspection.realtimeSignals).toHaveLength(1);
    expect((await run("/repo/README.md --from /tmp/new.md --base /tmp/old.md", {})).stdout).toContain("in place of those that were waiting"); // no thread, one machine
    expect(await waiting()).toMatchObject({ base: "# Before\n", text: B });
  });

  it("remembers what was settled, and only for that suggestion", async () => {
    const { run, waiting, rpc } = await start(files());
    await run("../README.md --from /tmp/new.md");
    const { id } = (await waiting())!;
    await rpc("suggestion_settle", { id, settled: [1] });
    await rpc("suggestion_settle", { id, settled: [1, 3] });
    expect((await waiting())!.settled).toEqual([1, 3]);
    await run("../README.md --from /tmp/new.md");
    await rpc("suggestion_settle", { id, settled: [0] });
    await rpc("suggestion_remove", { id }); // a panel that still shows the old one
    expect((await waiting())!.settled).toEqual([]);
    await rpc("suggestion_remove", { id: (await waiting())!.id });
    expect(await waiting()).toBeNull();
  });

  it("says why not", async () => {
    const all = { ...files(), "/repo/a.txt": "x", "/tmp/front.md": `---\na: 1\n---\n${A}`, "/tmp/crlf.md": A.replace(/\n/g, "\r\n"), "/tmp/big.md": "x".repeat(4 * 1024 * 1024 + 1) };
    const { run, waiting } = await start(all, ["host_1", "host_2"]);
    for (const [args, message, context] of [
      ["../a.txt --from /tmp/new.md", /for Markdown only: \.md, \.markdown, \.mdc and \.mdx/],
      ["../none.md --from /tmp/new.md", /Can't read \/repo\/none\.md: no such file/],
      ["../README.md --from /tmp/none.md", /Can't read \/tmp\/none\.md/],
      ["../README.md --from /tmp/crlf.md", /nothing to suggest/],
      ["../README.md --from /tmp/front.md", /front matter is different/],
      ["../README.md --from /tmp/big.md", /larger than 4 MB/],
      ["../README.md", /from/],
      ["README.md --from /tmp/new.md", /Pass the full path/, {}],
      ["/repo/README.md --from /tmp/new.md", /Which machine[\s\S]*--host/, {}],
    ] as const) {
      const result = await run(args, context as object | undefined);
      expect([args, result.exitCode !== 0, result.stderr]).toEqual([args, true, expect.stringMatching(message)]);
    }
    expect(await waiting()).toBeNull();
    expect((await run("/repo/README.md --from /tmp/new.md --host host_1", {})).exitCode).toBe(0);
  });

  it("goes from the command to the file only through the user", async () => {
    for (const autosave of [true, false]) {
      const { run, rpc, waiting, host } = await start(files());
      const write = vi.fn(async () => ({ outcome: "written" as const, sha256: "sha_2", sizeBytes: 1 }));
      const sdk = {
        environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) },
        files: { read: async () => ({ content: A, contentEncoding: "utf8", sha256: "sha_1", sizeBytes: 1, path: "/repo/README.md" }), write, createPreview: async () => ({ baseUrl: "http://127.0.0.1/p/" }) },
      };
      const calls = Object.fromEntries(["history_add", "history_list", "history_get", "suggestion_get", "suggestion_settle", "suggestion_remove"].map((name) => [name, (input: unknown) => rpc(name, input)]));
      const app = await loadPluginApp(() => import("../app"));
      const source = { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null } as never;
      const view = renderSlot(app.fileOpeners[0]!, { path: "README.md", source, Original: () => null, experimental_lineRange: null }, { sdk: sdk as never, settings: { autosave }, rpc: calls });
      await view.findByText("Plan");
      const dom = view.getByLabelText("Document");
      await run("../README.md --from /tmp/new.md");
      await view.emitRealtime("suggestion-changed", { host: "host_1", path: "/repo/README.md" });
      expect(await view.findByText("4 suggested changes")).toBeTruthy();
      press(dom, 0, "Reject");
      await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_MS + 200));
      expect(write).not.toHaveBeenCalled();
      expect((await waiting())!.settled).toEqual([0]);

      act(() => view.getByRole("button", { name: "Source" }).click());
      expect(view.getByText(/Switch to Rich to see them/)).toBeTruthy();
      act(() => view.getByRole("button", { name: "Rich" }).click());
      await waitFor(() => expect(view.getByText("3 suggested changes")).toBeTruthy());
      act(() => view.getByRole("button", { name: "Accept all" }).click());
      if (!autosave) {
        await act(async () => void (await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_MS + 200))));
        expect(write).not.toHaveBeenCalled();
        expect(await waiting()).not.toBeNull(); // not lost before it is saved
        act(() => view.getByRole("button", { name: "Save" }).click());
      }
      await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ content: B.replace("First   new line.", "First  line."), expectedSha256: "sha_1" })), { timeout: AUTOSAVE_MS + 2000 });
      await waitFor(async () => expect(await waiting()).toBeNull());
      view.lifecycle.unmount();
      await host.harness.lifecycle.dispose();
    }
  });
});
