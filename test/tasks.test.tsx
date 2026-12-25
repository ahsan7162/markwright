// "Send to agent" on an open task: what is sent, when, and to which task.
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, describe, expect, it, vi } from "vitest";

const drafts = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (key: string) => drafts.get(key) ?? null, setItem: (key: string, value: string) => void drafts.set(key, value), removeItem: (key: string) => void drafts.delete(key) });
// jsdom has no layout.
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = vi.fn();
document.elementFromPoint = () => null;

const FILE = "# Plan\n\n- [ ] Build  it\n  - Files: `a.ts`\n  - [ ] Test **it**\n- [x] Agree on it\n- [ ] Ship it\n\n* plain\n\n- [ ] \n";
const ASK = "Read the rest of that file first, but do only this task. When it is done and you have checked it, tick its box in the file.\n\n";
const THREAD = { kind: "thread", threadId: "thr_1" } as const;

interface Runtime {
  __bbPluginRuntime: { pluginSdkApp: { useComposer(): object } };
}
let restore = () => {};
afterEach(() => {
  cleanup();
  restore();
  drafts.clear();
});

const start = async ({ composer = {}, autosave = true, slow = false }: { composer?: object; autosave?: boolean; slow?: boolean } = {}) => {
  const disk = { content: FILE, sha256: "sha_1" };
  const log: string[] = [];
  const sdk = {
    environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) },
    files: {
      read: async () => ({ ...disk, contentEncoding: "utf8", sizeBytes: 1, path: "tasks.md" }),
      write: async ({ content }: { content: string }) => (log.push("written"), Object.assign(disk, { content, sha256: `sha_${log.length}` }), { outcome: "written" as const, sha256: disk.sha256, sizeBytes: 1 }),
      createPreview: async () => ({ baseUrl: "http://127.0.0.1/p/" }),
    },
  };
  const app = await loadPluginApp(() => import("../app"));
  // As in bb: the box can't be sent until it is drawn with its new text. And the test's box doesn't keep what it sent.
  const { pluginSdkApp } = (globalThis as unknown as Runtime).__bbPluginRuntime;
  const { useComposer } = pluginSdkApp;
  restore = () => void (pluginSdkApp.useComposer = useComposer);
  const boxes = new WeakMap<object, object>();
  let drawn = !slow;
  pluginSdkApp.useComposer = () => {
    const real = useComposer() as { text: string; submit(options: object): Promise<void>; insert(...args: unknown[]): void };
    if (!boxes.has(real))
      boxes.set(
        real,
        new Proxy(real, {
          get(target, key) {
            if (key === "isSubmittingBlocked" && !drawn) return true;
            if (key === "insert")
              return (...args: unknown[]) => {
                target.insert(...args);
                setTimeout(() => void (drawn = true), 60);
              };
            if (key === "submit")
              return async (options: object) => {
                if (!drawn) throw new Error("Type a message first.");
                const { text } = target;
                await target.submit(options);
                log.push(text);
              };
            return Reflect.get(target, key, target);
          },
        }),
      );
    return boxes.get(real)!;
  };
  const calls = Object.fromEntries(["history_add", "history_list", "history_get", "suggestion_get", "suggestion_settle", "suggestion_remove", "note_list"].map((name) => [name, async () => null]));
  const source = { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null };
  const view = renderSlot(app.fileOpeners[0]!, { path: "docs/tasks.md", source: source as never, Original: () => null, experimental_lineRange: null }, { sdk: sdk as never, settings: { autosave }, rpc: calls as never, composer: { scope: THREAD, ...composer } });
  await view.findByText("Plan");
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))));
  const button = () => view.getByTitle("Tell the agent in this chat to do this task") as HTMLButtonElement;
  const item = (word: string) => Array.from(view.container.querySelectorAll("li")).filter((li) => li.textContent!.includes(word)).at(-1)!;
  return {
    view,
    log,
    disk,
    button,
    item,
    editor: (view.getByLabelText("Document") as HTMLElement & { editor: Editor }).editor,
    point: (at: Element) => void fireEvent.mouseMove(at, { clientY: 0 }),
    press: async () => {
      fireEvent.click(button());
      await waitFor(() => expect(button().dataset.state).toMatch(/sent|added/), { timeout: 3000 });
    },
    chat: () => view.inspection.composer,
  };
};

describe("Send to agent", () => {
  it("shows on open tasks only", async () => {
    const s = await start();
    expect(s.button().hidden).toBe(true);
    for (const [word, shown] of [["Build", true], ["Files", true], ["Agree", false], ["Ship", true], ["plain", false], ["Test", true]] as const) {
      s.point(s.item(word).querySelector("p")!);
      expect([word, s.button().hidden]).toEqual([word, !shown]);
    }
    s.point(s.item("Ship"));
    const empty = Array.from(s.view.container.querySelectorAll("li[data-checked=false]")).filter((li) => !li.querySelector("p")!.textContent!.trim());
    expect(empty).toHaveLength(1);
    s.point(empty[0]!);
    expect(s.button().hidden).toBe(true);
    s.point(s.item("Ship"));
    fireEvent.mouseLeave(s.button(), { relatedTarget: document.body });
    expect(s.button().hidden).toBe(true);
  });

  it("sends one task with all below it, and doesn't get in the way of a running turn", async () => {
    const s = await start({ composer: { isRunning: true } });
    s.point(s.item("Files")); // a plain line of the task
    await s.press();
    expect(s.log).toEqual([`Do this task from \`docs/tasks.md:3-5\`:\n\n> - [ ] Build  it\n>   - Files: \`a.ts\`\n>   - [ ] Test **it**\n\n${ASK}`]);
    expect(s.chat()).toMatchObject({ text: "", submits: [{ experimental_mode: "queue-if-active" }], focusCount: 0 });
    expect(s.button().textContent).toContain("Sent");
    s.point(s.item("Test"));
    expect(s.button().textContent).toContain("Send to agent");
    await s.press();
    expect(s.log[1]).toBe(`Do this task from \`docs/tasks.md:5\`:\n\n>   - [ ] Test **it**\n\n${ASK}`);
    expect(s.disk.content).toBe(FILE);
  });

  it("waits until bb's chat box can be sent, and sends once", async () => {
    const s = await start({ slow: true });
    s.point(s.item("Ship"));
    fireEvent.click(s.button());
    await s.press();
    expect(s.log).toEqual([`Do this task from \`docs/tasks.md:7\`:\n\n> - [ ] Ship it\n\n${ASK}`]);
    expect(s.view.queryByText(/wasn't sent/)).toBeNull();
  });

  it("does nothing more on the second press of a double-click", async () => {
    for (const text of ["", "Hi"]) {
      const s = await start({ composer: { text } });
      s.point(s.item("Ship"));
      await s.press();
      fireEvent.click(s.button());
      await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
      expect([s.log.length, s.chat().text.split("Do this task").length - 1]).toEqual(text ? [0, 1] : [1, 0]);
      s.view.lifecycle.unmount();
    }
  });

  it("writes the file first", async () => {
    const s = await start();
    act(() => void s.editor.commands.insertContentAt(0, { type: "paragraph", content: [{ type: "text", text: "New." }] }));
    s.point(s.item("Ship"));
    await s.press();
    expect(s.log).toEqual(["written", expect.stringContaining("`docs/tasks.md:9`:\n\n> - [ ] Ship it")]);
  });

  it("only puts it in the chat box when more than the task would be sent, or it isn't sure where to", async () => {
    for (const composer of [{ text: "Hi" }, { attachmentCount: 1 }, { scope: { kind: "new-thread", projectId: null } }]) {
      const s = await start({ composer });
      s.point(s.item("Ship"));
      await s.press();
      expect(s.log).toEqual([]);
      expect(s.chat()).toMatchObject({ submits: [], focusCount: 1, text: `${"text" in composer ? "Hi\n\n" : ""}Do this task from \`docs/tasks.md:7\`:\n\n> - [ ] Ship it\n\n${ASK}` });
      expect(s.button().textContent).toContain("In the chat box");
      s.view.lifecycle.unmount();
    }
  });

  it("doesn't send what isn't in the file", async () => {
    const s = await start({ autosave: false });
    act(() => void s.editor.commands.insertContentAt(0, { type: "paragraph", content: [{ type: "text", text: "New." }] }));
    s.point(s.item("Ship"));
    await s.press();
    expect(s.log).toEqual([]);
    expect(s.chat().text).toContain("`docs/tasks.md:9` (not saved yet):\n\n> - [ ] Ship it");
    s.view.lifecycle.unmount();
  });

  it("keeps the task in the chat box when bb can't send it, and says why", async () => {
    const s = await start({ composer: { submittingBlockedReason: "The agent waits for your answer." } });
    s.point(s.item("Ship"));
    await s.press();
    await s.view.findByText("The task is in the chat box, but it wasn't sent: The agent waits for your answer.");
    expect(s.chat().text).toContain("> - [ ] Ship it");
    expect(s.log).toEqual([]);
  });

  it("never sends another task than the one it was shown on", async () => {
    const s = await start();
    s.point(s.item("Ship"));
    // An agent removes the task above: the button would be beside another one now.
    s.disk.content = FILE.replace("- [x] Agree on it\n", "");
    s.disk.sha256 = "sha_agent";
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(s.view.getAllByText("Agree on it")[0]!.closest(".bbmd-change-old, del, [contenteditable=false]")).toBeTruthy());
    expect(s.button().hidden).toBe(true);
    // What it removed is only shown, and isn't a task of the file.
    for (const li of Array.from(s.view.container.querySelectorAll<HTMLElement>("li[data-checked]"))) {
      li.dataset.checked = "false";
      s.point(li);
      expect([li.textContent, s.button().hidden]).toEqual([li.textContent, /Agree/.test(li.textContent!) || !li.querySelector("p")!.textContent!.trim()]);
    }
  });
});
