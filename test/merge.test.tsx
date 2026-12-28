// The file changes while the user has unsaved edits: both are kept, and only text both changed is asked about.
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { createRef, type MutableRefObject } from "react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import { AUTOSAVE_MS, type Writer } from "../opener/document-session";

afterEach(() => {
  cleanup();
  drafts.clear();
});
// Node's own localStorage hides jsdom's.
const drafts = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (key: string) => drafts.get(key) ?? null, setItem: (key: string, value: string) => void drafts.set(key, value), removeItem: (key: string) => void drafts.delete(key) });
// jsdom has no layout.
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = vi.fn();

const BASE = "# Plan\n\nFirst  line.\n\nSecond line.\n\n* one\n* two\n* three\n\n|a|b|\n|-|-|\n|1|2|\n\nLast 2 \\* 3.\n";

describe("merging in the editor", () => {
  /** `mine`: what the user made of `base`. */
  const mount = async (mine: string, base = BASE) => {
    const opened = openDocument(mine);
    if (!opened.ok) throw new Error("gated");
    const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
    let [from, theirs] = [base, ""];
    const results: string[] = [];
    const merge = () => void results.push(writer.current!.merge!(from, theirs));
    const view = render(<RichEditor text={mine} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} onMerge={() => theirs && merge()} />);
    const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
    return {
      view,
      editor,
      results,
      merge: (text: string, since = base) => act(() => (([from, theirs] = [since, text]), merge())),
      click: (name: string) => act(async () => view.getByRole("button", { name }).click()),
      bar: () => view.queryByRole("region", { name: /^Change/ })?.querySelector("[aria-live]")?.textContent?.trim() ?? null,
      text: async () => {
        const saved = await writer.current!.textForSave!();
        expect(saved.proven).toBe(true);
        return saved.text;
      },
    };
  };
  const edit = (text: string, ...pairs: [string, string][]) => pairs.reduce((all, [from, to]) => (expect(all).toContain(from), all.replace(from, to)), text);

  it("keeps both without a question where they don't overlap", async () => {
    for (const [name, mine, theirs, both] of [
      ["blocks side by side", [["First  line.", "First  line, mine."]], [["Second line.", "Second line, theirs."]], null],
      ["different items of a list", [["* one\n", "* one, mine\n"]], [["* two\n", "* two, theirs\n"], ["* three\n", "* three\n* four\n"]], null],
      ["one removes, the other adds beside it", [["Second line.\n\n", ""]], [["First  line.\n", "First  line.\n\nTheirs.\n"]], null],
      ["both add at the same place: mine first", [["Second line.\n", "Second line.\n\nMine.\n"]], [["Second line.\n", "Second line.\n\nTheirs.\n"]], [["Second line.\n", "Second line.\n\nMine.\n\nTheirs.\n"]]],
      ["the same edit on both sides", [["Second line.", "Same."], ["# Plan\n", "# Plan\n\nAdded.\n"]], [["Second line.", "Same."], ["# Plan\n", "# Plan\n\nAdded.\n"]], [["Second line.", "Same."], ["# Plan\n", "# Plan\n\nAdded.\n"]]],
      ["they only write it in another way", [["|1|2|", "|1|3|"]], [["Second line.", "Theirs."], ["First  line.", "First line."]], null],
    ] as [string, [string, string][], [string, string][], [string, string][] | null][]) {
      const s = await mount(edit(BASE, ...mine));
      s.merge(edit(BASE, ...theirs));
      expect([name, s.results, await s.text()]).toEqual([name, ["merged"], edit(BASE, ...(both ?? [...mine, ...theirs]))]);
      s.view.unmount();
    }
  });

  it("marks only what they did, and ⌘Z takes back their part first, then the user's", async () => {
    const s = await mount(BASE);
    act(() => void s.editor.chain().setTextSelection(9).insertContent("My ").run());
    const { from } = s.editor.state.selection;
    s.merge(edit(BASE, ["# Plan\n", "# Plan\n\nTheirs.\n"], ["Second line.", "Second line, theirs."]));
    expect(s.editor.state.selection.from).toBe(from + "Theirs.".length + 2);
    expect(s.bar()).toBe("2 blocks changed outside Markwright");
    const both = await s.text();
    act(() => void s.editor.commands.undo());
    expect([await s.text(), s.bar()]).toEqual([both.replace("Theirs.\n\n", "").replace("line, theirs.", "line."), null]);
    expect(await s.text()).toContain("My ");
    act(() => void s.editor.commands.redo());
    expect([await s.text(), s.bar()]).toEqual([both, "2 blocks changed outside Markwright"]);
    act(() => void s.editor.commands.undo());
    act(() => void s.editor.commands.undo());
    expect(await s.text()).toBe(BASE);
  });

  it("leads back to the exact text with the user's unsaved edit", async () => {
    const s = await mount("# Plan\nFirst  line.\n\nLast 2 \\* 3.\n");
    act(() => void s.editor.chain().setTextSelection(9).insertContent("My ").run());
    const mine = await s.text();
    s.merge("# Plan\nFirst  line.\n\nNew.\n\nLast 2 \\* 3, theirs.\n", "# Plan\nFirst  line.\n\nLast 2 \\* 3.\n");
    act(() => void s.editor.commands.undo());
    expect([mine, await s.text()]).toEqual([expect.stringMatching(/^# Plan\n\S/), mine]);
  });

  it("asks only about what both changed, and changes nothing before that", async () => {
    const mine = edit(BASE, ["Second line.", "Second line, mine."], ["* two\n", "* two, mine\n"], ["Last", "My last"]);
    const theirs = edit(BASE, ["# Plan", "# Their plan"], ["Second line.", "Second line, theirs."], ["* two\n", ""], ["* one\n", "* one, theirs\n"]);
    const clean: [string, string][] = [["# Plan", "# Their plan"], ["* one\n", "* one, theirs\n"], ["Last", "My last"]];
    for (const [choose, expected] of [
      [["Keep all mine"], edit(BASE, ...clean, ["Second line.", "Second line, mine."], ["* two\n", "* two, mine\n"])],
      [["Use all theirs"], edit(BASE, ...clean, ["Second line.", "Second line, theirs."], ["* two\n", ""])],
      [["Next change", "Use theirs", "Keep mine"], edit(BASE, ...clean, ["Second line.", "Second line, theirs."], ["* two\n", "* two, mine\n"])],
    ] as const) {
      const s = await mount(mine);
      s.merge(theirs);
      expect([s.results, s.bar(), await s.text()]).toEqual([["asks"], "2 places changed by both", mine]);
      for (const name of choose) {
        const bar = s.view.getByRole("region", { name: "Changed by both" });
        await act(async () => Array.from(bar.querySelectorAll("button")).find((button) => (button.ariaLabel ?? button.textContent) === name || button.getAttribute("aria-label") === name)!.click());
      }
      expect([choose, s.results.at(-1), await s.text()]).toEqual([choose, "merged", expected]);
      s.view.unmount();
    }
  });

  it("asks when one removes what the other changed, both ways", async () => {
    const [gone, changed] = [edit(BASE, ["Second line.\n\n", ""]), edit(BASE, ["Second line.", "Second line, changed."])];
    for (const [mine, theirs] of [[gone, changed], [changed, gone]] as const)
      for (const [name, expected] of [["Keep all mine", mine], ["Use all theirs", theirs]] as const) {
        const s = await mount(mine);
        s.merge(theirs);
        expect(s.results).toEqual(["asks"]);
        await s.click(name);
        expect([name, await s.text()]).toEqual([name, expected]);
        s.view.unmount();
      }
  });

  it("asks once about text that moved to the next block, so no choice loses or doubles it", async () => {
    const base = "One two three. Four five six seven.\n\nEight nine ten.\n\nLast.\n";
    const edited = base.replace("One", "Edited one");
    for (const moved of ["One two three.\n\nFour five six seven.\n\nEight nine ten.\n\nLast.\n", "One two three. Four five six seven. Eight nine ten.\n\nLast.\n"])
      for (const [mine, theirs] of [[edited, moved], [moved, edited]] as const)
        for (const [name, expected] of [["Keep all mine", mine], ["Use all theirs", theirs]] as const) {
          const s = await mount(mine, base);
          s.merge(theirs);
          expect([s.results, s.bar()]).toEqual([["asks"], "1 place changed by both"]);
          await s.click(name);
          expect(await s.text()).toBe(expected);
          s.view.unmount();
        }
  });

  it("asks again when the user edits a place away, or the file changes once more", async () => {
    const s = await mount(edit(BASE, ["Second line.", "Second line, mine."]));
    s.merge(edit(BASE, ["Second line.", "Second line, theirs."]));
    await s.click("Keep all mine");
    expect(s.results).toEqual(["asks", "merged"]);
    s.view.unmount();

    const again = await mount(edit(BASE, ["Second line.", "Second line, mine."], ["First  line.", "First, mine."]));
    again.merge(edit(BASE, ["Second line.", "Second line, theirs."], ["First  line.", "First, theirs."]));
    await act(async () => again.view.getAllByRole("button", { name: "Keep mine" })[0]!.click());
    again.merge(edit(BASE, ["Second line.", "Second line, theirs."], ["First  line.", "First, theirs again."]));
    expect([again.results, again.bar()]).toEqual([["asks", "asks"], "2 places changed by both"]);
  });

  it("can't merge front matter both changed, and shows changes from before again after a choice", async () => {
    const front = (title: string) => `---\ntitle: ${title}\n---\n\n${BASE}`;
    const s = await mount(front("mine"), front("base"));
    s.merge(front("theirs"));
    expect([s.results, await s.text()]).toEqual([["can't"], front("mine")]);
    s.view.unmount();

    const one = await mount(front("mine"), front("base"));
    one.merge(edit(front("base"), ["First  line.", "First line, theirs."]));
    expect([one.results, await one.text()]).toEqual([["merged"], edit(front("mine"), ["First  line.", "First line, theirs."])]);
    one.view.unmount();

    const two = await mount(BASE);
    two.merge(edit(BASE, ["First  line.", "First line, theirs."]));
    expect(two.bar()).toBe("1 block changed outside Markwright");
    act(() => void two.editor.commands.insertContentAt(two.editor.state.doc.content.size - 1, " Mine."));
    const first = edit(BASE, ["First  line.", "First line, theirs."]);
    two.merge(edit(first, ["Last 2", "Their last 2"]), first);
    expect(two.bar()).toBe("1 place changed by both");
    await two.click("Keep all mine");
    expect(two.bar()).toBe("1 block changed outside Markwright");
    await two.click("Undo all");
    expect(await two.text()).toBe(edit(BASE, ["2 \\* 3.\n", "2 * 3. Mine.\n"]));
  });
});

describe("merging in the whole app", () => {
  const draftKey = "markwright:draft:host_1:/repo/README.md";
  const start = async (autosave: boolean, disk = { content: BASE, sha256: "sha_1" }) => {
    let writes = 1;
    const write = vi.fn(async ({ content, expectedSha256 }: { content: string; expectedSha256: string }) => {
      if (expectedSha256 !== disk.sha256) return { outcome: "conflict" as const, currentSha256: disk.sha256 };
      Object.assign(disk, { content, sha256: `sha_mine_${(writes += 1)}` });
      return { outcome: "written" as const, sha256: disk.sha256, sizeBytes: 1 };
    });
    const sdk = {
      environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) },
      files: { read: async () => ({ ...disk, contentEncoding: "utf8", sizeBytes: 1, path: "/repo/README.md" }), write, createPreview: async () => ({ baseUrl: "http://127.0.0.1/p/" }) },
    };
    const calls = Object.fromEntries(["history_add", "history_list", "history_get", "suggestion_get", "suggestion_settle", "suggestion_remove"].map((name) => [name, async () => null]));
    const app = await loadPluginApp(() => import("../app"));
    const source = { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null } as never;
    const view = renderSlot(app.fileOpeners[0]!, { path: "README.md", source, Original: () => null, experimental_lineRange: null }, { sdk: sdk as never, settings: { autosave }, rpc: calls });
    await view.findByText("Plan");
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
    return {
      view,
      sdk,
      disk,
      write,
      type: (text: string, at: string) =>
        act(() => {
          const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
          let pos = -1;
          editor.state.doc.descendants((node, start) => void (node.isTextblock && node.textContent.startsWith(at) && (pos = start + 1)));
          editor.view.dispatch(editor.state.tr.insertText(text, pos));
        }),
      agent: async (content: string, sha256: string) => {
        Object.assign(disk, { content, sha256 });
        await act(async () => void window.dispatchEvent(new Event("focus")));
      },
      click: (name: string) => act(async () => view.getByRole("button", { name }).click()),
      wait: (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms)))),
    };
  };

  it("merges and saves by itself, or waits for Save", async () => {
    for (const autosave of [true, false]) {
      const s = await start(autosave);
      s.type("My ", "First");
      await s.agent(BASE.replace("Second line.", "Second line, theirs."), "sha_agent");
      await waitFor(() => expect(s.view.getByText("1 block changed outside Markwright")).toBeTruthy());
      expect(s.view.queryByText(/changed on disk/)).toBeNull();
      if (!autosave) {
        await s.wait(AUTOSAVE_MS + 200);
        expect(s.write).not.toHaveBeenCalled();
        await s.click("Save");
      }
      const both = BASE.replace("Second line.", "Second line, theirs.").replace("First", "My First");
      await waitFor(() => expect(s.disk.content).toBe(both), { timeout: AUTOSAVE_MS + 2000 });
      s.view.lifecycle.unmount();
    }
  });

  it("merges after a refused save, and writes nothing while it asks", async () => {
    const s = await start(true);
    s.type("My ", "First");
    s.type("My ", "Second");
    Object.assign(s.disk, { content: BASE.replace("First", "Their First").replace("Last", "Their last"), sha256: "sha_agent" }); // found out by the save
    await waitFor(() => expect(s.view.getByText(/You and another program changed the same text/)).toBeTruthy(), { timeout: AUTOSAVE_MS + 2000 });
    const { content } = s.disk;
    await s.wait(AUTOSAVE_MS + 200);
    expect(s.disk.content).toBe(content);

    // The source view can't ask, so there the whole version is chosen. Back in Rich, it asks again.
    await s.click("Source");
    expect(s.view.getByText(/This file changed on disk while you were editing/)).toBeTruthy();
    await s.click("Rich");
    await waitFor(() => expect(s.view.getByText("1 place changed by both")).toBeTruthy());

    // Something else changes meanwhile.
    await s.agent(content.replace("# Plan", "# Their plan"), "sha_agent_2");
    await s.click("Use all theirs");
    const both = BASE.replace("# Plan", "# Their plan").replace("First", "Their First").replace("Last", "Their last").replace("Second", "My Second");
    await waitFor(() => expect(s.disk.content).toBe(both), { timeout: AUTOSAVE_MS + 2000 });
    expect(s.view.queryByText(/changed the same text/)).toBeNull();
    s.view.lifecycle.unmount();
  });

  it("saves what ⌘Z leads to: before the agent's change, or before Use theirs", async () => {
    const s = await start(true);
    const editor = () => (s.view.getByLabelText("Document") as HTMLElement & { editor: Editor }).editor;
    const theirs = BASE.replace("Second line.", "__Second__ line, theirs.");
    await s.agent(theirs, "sha_agent");
    await waitFor(() => expect(s.view.getByText("1 block changed outside Markwright")).toBeTruthy());
    act(() => void editor().commands.undo());
    expect(s.view.getByText(/You undid a change from outside Markwright/)).toBeTruthy();
    await waitFor(() => expect(s.disk.content).toBe(BASE), { timeout: AUTOSAVE_MS + 2000 });
    act(() => void editor().commands.redo());
    expect(s.view.queryByText(/You undid a change/)).toBeNull();
    expect(s.view.getByText("1 block changed outside Markwright")).toBeTruthy();
    await waitFor(() => expect(s.disk.content).toBe(theirs), { timeout: AUTOSAVE_MS + 2000 });
    await s.click("Undo all");
    act(() => void editor().commands.undo());
    act(() => void editor().commands.redo()); // does "Undo all" again: ⇧⌘Z wouldn't bring it back
    expect(editor().getText()).not.toContain("theirs");
    expect(s.view.queryByText(/You undid a change/)).toBeNull();
    await waitFor(() => expect(s.disk.content).toBe(BASE), { timeout: AUTOSAVE_MS + 2000 });
    s.view.lifecycle.unmount();

    drafts.clear();
    const draft = BASE.replace("First", "Draft First");
    localStorage.setItem(draftKey, JSON.stringify({ text: draft, baseSha: "sha_old", at: Date.now() }));
    const again = await start(true);
    await again.click("Restore");
    await again.click("Use theirs");
    const document = again.view.getByLabelText("Document") as HTMLElement & { editor: Editor };
    expect(document.textContent).not.toContain("Draft");
    await again.wait(AUTOSAVE_MS + 200);
    expect(again.write).not.toHaveBeenCalled();
    act(() => void document.editor.commands.undo());
    await waitFor(() => expect(again.disk.content).toBe(draft), { timeout: AUTOSAVE_MS + 2000 });
    again.view.lifecycle.unmount();
  });

  it("brings back what was there with the Undo of a note", async () => {
    drafts.clear();
    localStorage.setItem(draftKey, JSON.stringify({ text: BASE.replace("First", "Draft First"), baseSha: "sha_old", at: Date.now() }));
    const s = await start(true);
    await s.click("Restore");
    await s.click("Use theirs");
    const last = toast.getHistory().at(-1) as unknown as { title: string; action: { onClick(): void } };
    expect(last.title).toBe("Took the version on disk.");
    await act(async () => last.action.onClick());
    await waitFor(() => expect(s.disk.content).toBe(BASE.replace("First", "Draft First")), { timeout: AUTOSAVE_MS + 2000 });
    s.view.lifecycle.unmount();
  });

  it("goes on when the file is as it was again", async () => {
    const s = await start(true);
    s.type("My ", "First");
    await s.agent(BASE.replace("First", "Their First"), "sha_agent");
    await waitFor(() => expect(s.view.getByText("1 place changed by both")).toBeTruthy());
    await s.wait(1100); // one check a second
    await s.agent(BASE, "sha_1");
    await waitFor(() => expect(s.disk.content).toBe(BASE.replace("First", "My First")), { timeout: AUTOSAVE_MS + 2000 });
    expect(s.view.queryByText("1 place changed by both")).toBeNull();
    s.view.lifecycle.unmount();
  });

  it("doesn't merge a draft from another version of the file, also when it changes again", async () => {
    localStorage.setItem(draftKey, JSON.stringify({ text: BASE.replace("First", "Draft First"), baseSha: "sha_old", at: Date.now() }));
    const s = await start(true);
    await s.click("Restore");
    const asks = () => expect(s.view.getByText(/This file changed on disk while you were editing/)).toBeTruthy();
    asks();
    await s.agent(BASE.replace("Last", "Their last"), "sha_agent");
    await s.wait(AUTOSAVE_MS + 200);
    asks();
    expect(s.write).not.toHaveBeenCalled();
    s.view.lifecycle.unmount();

    // Closed before a choice: the draft still isn't from this version of the file.
    for (let times = 0; times < 2; times += 1) {
      const again = await start(true, s.disk);
      await again.click("Restore");
      expect(again.view.getByText(/This file changed on disk while you were editing/)).toBeTruthy();
      await again.wait(AUTOSAVE_MS + 200);
      expect(again.write).not.toHaveBeenCalled();
      again.view.lifecycle.unmount();
    }
  });

  it("keeps a draft of what is typed while it asks", async () => {
    for (const autosave of [true, false]) {
      const s = await start(autosave);
      s.type("My ", "First");
      await s.agent(BASE.replace("First", "Their First"), "sha_agent");
      await waitFor(() => expect(s.view.getByText("1 place changed by both")).toBeTruthy());
      const kept = () => JSON.parse(drafts.get(draftKey) ?? "{}");
      expect(kept()).toMatchObject({ text: BASE.replace("First", "My First"), baseSha: "sha_1" });
      s.type("More. ", "Second");
      await s.wait(AUTOSAVE_MS + 200);
      expect(kept()).toMatchObject({ text: BASE.replace("First", "My First").replace("Second", "More. Second"), baseSha: "sha_1" });
      expect(s.write).not.toHaveBeenCalled();
      s.view.lifecycle.unmount();
      drafts.clear();
    }
  });

  it("asks about the whole file again when it was gone while a draft waited", async () => {
    localStorage.setItem(draftKey, JSON.stringify({ text: BASE.replace("First", "Draft First"), baseSha: "sha_old", at: Date.now() }));
    let gone = false;
    const s = await start(true);
    const read = s.sdk.files.read;
    s.sdk.files.read = async () => (gone ? Promise.reject(Object.assign(new Error("gone"), { code: "ENOENT" })) : read());
    await s.click("Restore");
    gone = true;
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(s.view.getByText(/moved or deleted/)).toBeTruthy(), { timeout: 2000 });
    gone = false;
    await s.wait(1100);
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(s.view.getByText(/This file changed on disk while you were editing/)).toBeTruthy());
    await s.wait(AUTOSAVE_MS + 200);
    expect(s.write).not.toHaveBeenCalled();
    s.view.lifecycle.unmount();
  });
});
