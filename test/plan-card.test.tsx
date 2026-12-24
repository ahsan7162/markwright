// A document in an agent's reply, to read, tick and edit, also while it is open in a tab.
import { act, cleanup, waitFor, within } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import plugin from "../server";
import { AUTOSAVE_MS } from "../opener/document-session";
import { findFile } from "../opener/PlanCard";

const drafts = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (key: string) => drafts.get(key) ?? null, setItem: (key: string, value: string) => void drafts.set(key, value), removeItem: (key: string) => void drafts.delete(key) });
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = vi.fn();

/** What the page would tell about each card. */
let screens: ((shown: boolean) => void)[] = [];
beforeEach(() => {
  screens = [];
  drafts.clear();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(tell: (entries: { isIntersecting: boolean }[]) => void) {
      screens.push((isIntersecting) => tell([{ isIntersecting }]));
    }
    observe() {}
    disconnect() {}
  });
});
afterEach(cleanup);
let host: Awaited<ReturnType<typeof createFakePluginHost>>;
beforeEach(async () => {
  host = await createFakePluginHost({ pluginId: "markwright" });
  await plugin(host.bb);
});

const PLAN = "# The  plan\n\n* [ ] one\n* [ ] two\n\nLast 2 \\* 3.\n";
let files = 0;

const start = async (options: { autosave?: boolean; content?: string | null } = {}) => {
  const name = `plan-${++files}.md`; // what is known of a file outlives an editor
  const disk = { content: options.content === undefined ? PLAN : options.content, version: 0 };
  let slow: Promise<unknown> | null = null;
  const sha = () => `${name}-${disk.content}`; // the same text has the same hash again
  const read = vi.fn(async () => {
    if (disk.content === null) throw Object.assign(new Error("no such file"), { code: "ENOENT" });
    return { content: disk.content, sha256: sha(), contentEncoding: "utf8", sizeBytes: 1, path: name };
  });
  const write = vi.fn(async ({ content, expectedSha256 }: { content: string; expectedSha256: string | null }) => {
    await slow;
    if (expectedSha256 !== sha()) return { outcome: "conflict" as const, currentSha256: sha() };
    Object.assign(disk, { content, version: disk.version + 1 });
    return { outcome: "written" as const, sha256: sha(), sizeBytes: 1 };
  });
  const sdk = {
    threads: { get: async () => ({ environmentId: "env_1" }), storageLocation: async () => ({ hostId: "host_1", storageRootPath: "/bb/storage/t" }) },
    environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) },
    files: { read, write, createPreview: async () => ({ baseUrl: "http://127.0.0.1/p/" }) },
  };
  const rpc = (method: string) => (input: unknown) => host.harness.behavior.callRpc(method, input);
  const calls = Object.fromEntries(["history_add", "history_list", "history_get", "suggestion_get", "note_list"].map((method) => [method, vi.fn(rpc(method))]));
  const app = await loadPluginApp(() => import("../app"));
  const common = { sdk: sdk as never, settings: { autosave: options.autosave ?? true }, rpc: calls as never };
  const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))));
  const helpers = (view: ReturnType<typeof renderSlot>) => ({
    view,
    own: within(view.container), // both views are on the page
    boxes: () => Array.from(view.container.querySelectorAll<HTMLInputElement>("li input")).filter((input) => !input.closest(".bbmd-change")).map((input) => input.checked),
    tick: (index: number) => act(() => view.container.querySelectorAll<HTMLInputElement>("li input")[index]!.click()),
    editor: () => (view.container.querySelector("[aria-label=Document]") as HTMLElement & { editor: Editor }).editor,
    marks: () => view.container.querySelectorAll(".bbmd-change").length,
    click: (label: string) => act(async () => within(view.container).getByRole("button", { name: label }).click()),
  });
  return {
    name,
    disk,
    /** Texts a session took for someone else's, apart from what was there first. */
    outside: () => calls.history_add!.mock.calls.map(([input]) => input as { kind: string; before: boolean; text: string }).filter(({ kind, before }) => kind === "outside" && !before),
    history: async () => ((await rpc("history_list")({ host: "host_1", path: `/repo/${name}` })) as { kind: string }[]).map(({ kind }) => kind).reverse(),
    read,
    write,
    settle,
    hold: () => {
      let go = () => {};
      slow = new Promise<void>((resolve) => (go = resolve));
      return () => go();
    },
    agent: async (content: string) => {
      Object.assign(disk, { content, version: disk.version + 1 });
      await act(async () => void window.dispatchEvent(new Event("focus")));
      await settle();
    },
    card: async (path = name, shown = true) => {
      const view = renderSlot(app.messageDirectives[0]!, { attributes: path ? { path } : {}, source: "", message: { id: "m", threadId: "t", turnId: null, projectId: null }, openWorkspaceFile: null } as never, common);
      const show = screens.at(-1)!;
      if (shown) act(() => show(true));
      await settle();
      return { ...helpers(view), show: (now: boolean) => act(() => show(now)) };
    },
    tab: async () => {
      const view = renderSlot(app.fileOpeners[0]!, { path: name, source: { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null } as never, Original: () => null, experimental_lineRange: null }, common);
      await settle();
      return helpers(view);
    },
  };
};

describe("the plan card", () => {
  it("is the directive's, and a tick changes only its line", async () => {
    const s = await start();
    const card = await s.card();
    expect(card.boxes()).toEqual([false, false]);
    expect(card.own.queryByRole("button", { name: "History" })?.hidden ?? true).toBe(true);
    card.tick(1);
    await waitFor(() => expect(s.disk.content).toBe(PLAN.replace("[ ] two", "[x] two")), { timeout: AUTOSAVE_MS * 3 });
    expect(card.own.getByText(/^Saved: 1 line changed/)).toBeTruthy();
    await card.click("Open in tab");
    expect(card.view.inspection.navigateCalls.at(-1)).toMatchObject({ method: "experimental_openFilePreview" });
    expect(JSON.stringify(card.view.inspection.navigateCalls.at(-1))).toContain(s.name);
  });

  it("reads nothing before it is on the screen, and nothing more after it left", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const s = await start();
      const card = await s.card(s.name, false);
      expect(s.read).not.toHaveBeenCalled();
      card.show(true);
      await s.settle();
      expect(card.boxes()).toEqual([false, false]);
      const reads = s.read.mock.calls.length;
      await act(async () => vi.advanceTimersByTimeAsync(4000));
      expect(s.read.mock.calls.length).toBeGreaterThan(reads); // bb says a card is in no visible tab, but it is here
      card.show(false);
      await s.settle();
      const last = s.read.mock.calls.length;
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(s.read.mock.calls.length).toBe(last);
      card.view.lifecycle.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shares the file with a tab: what the user does in one isn't a change from outside in the other", async () => {
    const s = await start();
    const [tab, card] = [await s.tab(), await s.card()];
    card.tick(0);
    await waitFor(() => expect(tab.boxes()).toEqual([true, false]), { timeout: AUTOSAVE_MS * 3 });
    expect(tab.marks()).toBe(0);
    tab.tick(1);
    await waitFor(() => expect(card.boxes()).toEqual([true, true]), { timeout: AUTOSAVE_MS * 3 });
    tab.tick(1);
    await waitFor(() => expect(card.boxes()).toEqual([true, false]), { timeout: AUTOSAVE_MS * 3 });

    expect(s.outside()).toEqual([]);
    expect(await s.history()).toEqual(["outside", "you"]); // the plan as it was, and what the user made of it

    // The text is one Markwright wrote before, but this time an agent did.
    await s.agent(s.disk.content!.replace("[ ] two", "[x] two"));
    expect([tab.boxes(), tab.marks()]).toEqual([[true, true], 1]);
    await tab.click("Keep");

    // An agent's change is marked in the tab, and only shown in the card.
    await s.agent(s.disk.content!.replace("The  plan", "A new plan"));
    expect([tab.marks(), card.marks()]).toEqual([1, 0]);
    expect(card.view.container.textContent).toContain("A new plan");
  });

  it("marks what an agent puts back, and what it then does again", async () => {
    const s = await start();
    const [tab, card] = [await s.tab(), await s.card()];
    card.tick(0);
    await waitFor(() => expect(tab.boxes()).toEqual([true, false]), { timeout: AUTOSAVE_MS * 3 });
    const ticked = s.disk.content!;
    for (const text of [PLAN, ticked]) {
      await s.agent(text);
      expect([tab.boxes()[0], tab.marks()]).toEqual([text === ticked, 1]);
      await tab.click("Keep");
    }
  });

  it("still marks in the tab what an agent wrote before a save from the card", async () => {
    const s = await start();
    const card = await s.card();
    const tab = await s.tab();
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden"); // neither looks
    Object.assign(s.disk, { content: PLAN.replace("The  plan", "A new plan"), version: 1 });
    card.tick(0); // its save finds the agent's version, and merges
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_MS * 2.5))));
    hidden.mockRestore();
    expect(s.disk.content).toBe(PLAN.replace("The  plan", "A new plan").replace("[ ] one", "[x] one"));
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await s.settle();
    expect(tab.boxes()).toEqual([true, false]);
    expect(tab.marks()).toBeGreaterThan(0);
  });

  it("has what was ticked when bb takes the message away at once and brings it back", async () => {
    const s = await start();
    const card = await s.card();
    const go = s.hold();
    card.tick(0);
    card.view.lifecycle.unmount();
    const again = await s.card();
    expect(again.boxes()).toEqual([]); // waits for the save
    go();
    await waitFor(() => expect(again.boxes()).toEqual([true, false]));
    expect(again.own.queryByText(/earlier session/)).toBeNull();
    expect(s.disk.content).toContain("[x] one");
  });

  it("leaves no draft behind when it is closed right after a tick", async () => {
    const s = await start();
    const card = await s.card();
    const go = s.hold();
    card.tick(0);
    card.view.lifecycle.unmount();
    expect(drafts.size).toBe(1); // until the save is done
    await s.settle(); // the editor is gone before the save ends
    go();
    await waitFor(() => expect(s.disk.content).toContain("[x] one"));
    await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_MS + 100)); // nor a second save
    expect(drafts.size).toBe(0);
    expect(s.write).toHaveBeenCalledTimes(1);
  });

  it("writes nothing by itself when the user saves by hand, and the tab goes on with the edit", async () => {
    const s = await start({ autosave: false });
    const card = await s.card();
    card.tick(0);
    await card.click("Open in tab");
    const tab = await s.tab();
    await s.settle();
    expect(tab.boxes()).toEqual([true, false]);
    expect(s.write).not.toHaveBeenCalled();
    await tab.click("Save");
    await waitFor(() => expect(s.disk.content).toContain("[x] one"));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_MS + 100))));
    expect(card.own.getByRole("button", { name: /^Saved/ })).toBeTruthy();
    expect(drafts.size).toBe(0);
  });

  it("lets the user choose where both changed the same text", async () => {
    const s = await start();
    const card = await s.card();
    act(() => void card.editor().commands.insertContentAt(1, "Mine: "));
    await s.agent(PLAN.replace("The  plan", "Another plan"));
    expect(card.own.getByRole("alert").textContent).toContain("You and another program changed the same text.");
    await card.click("Use theirs");
    await waitFor(() => expect(card.own.queryByRole("alert")).toBeNull());
    expect(s.disk.content).toContain("# Another plan");
  });

  it("says quietly what is wrong, and tries again", async () => {
    const s = await start({ content: null });
    const card = await s.card();
    expect(card.own.getByRole("status").textContent).toBe(`${s.name}: The file isn't there. It may have been moved or deleted.Try again`);
    s.disk.content = PLAN;
    await card.click("Try again");
    await waitFor(() => expect(card.boxes()).toEqual([false, false]));

    for (const [path, text] of [["", "didn't say which file"], ["a.txt", "Only .md"], ["../secret.md", "leaves its folder"], ["/etc/notes.md", "outside of the workspace"]] as const) {
      const reads = s.read.mock.calls.length;
      const other = await s.card(path);
      expect(other.own.getByRole("status").textContent).toContain(text);
      expect(s.read.mock.calls.length).toBe(reads);
      if (path.startsWith("/")) {
        await other.click("Open in tab");
        expect(JSON.stringify(other.view.inspection.navigateCalls.at(-1))).toContain('"path":"/etc/notes.md"');
      }
    }
  });
});

it("finds the file in the workspace or in the thread's own storage", async () => {
  const sdk = {
    threads: { get: async () => ({ environmentId: "env_1" }), storageLocation: async () => ({ hostId: "host_1", storageRootPath: "/bb/storage/t" }) },
    environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo/" }) },
  } as never;
  const find = async (path: string) => {
    const { source, path: found, outside } = await findFile(sdk, path, { id: "m", threadId: "t", turnId: null, projectId: null });
    return [source.kind, found, outside];
  };
  expect(await find("docs/plan.md")).toEqual(["workspace", "docs/plan.md", false]);
  expect(await find("./docs/../plan.md")).toEqual(["workspace", "plan.md", false]);
  expect(await find("/repo/docs/plan.md")).toEqual(["workspace", "docs/plan.md", false]);
  expect(await find("/repo/../repository/plan.md")).toEqual(["host", "/repository/plan.md", true]);
  expect(await find("/bb/storage/t/plan.md")).toEqual(["thread-storage", "plan.md", false]);
});
