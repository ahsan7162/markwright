import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTOSAVE_MS, MISSING_MS, useDocumentSession, type Writer } from "../opener/document-session";
import type { ResolvedFile } from "../opener/resolve-file";

const file: ResolvedFile = {
  hostId: "host_1",
  absPath: "/repo/README.md",
  rootPath: "/repo",
  dir: "/repo",
  target: { kind: "workspace", environmentId: "env_1", path: "README.md" },
};

function setup(initial = "# Doc\n", autosave = true) {
  let disk: { content: string; sha256: string } | null = { content: initial, sha256: "sha_1" };
  const read = vi.fn(async () => {
    if (!disk) throw Object.assign(new Error("HTTP 404: Path does not exist"), { code: "ENOENT", status: 404 });
    return { ...disk, contentEncoding: "utf8" as const, sizeBytes: disk.content.length, path: file.absPath };
  });
  const write = vi.fn(async (args: { content: string; expectedSha256?: string | null }) => {
    if (args.expectedSha256 !== (disk?.sha256 ?? null)) return { outcome: "conflict" as const, currentSha256: disk?.sha256 ?? null };
    disk = { content: args.content, sha256: `sha_${write.mock.calls.length + 1}` };
    return { outcome: "written" as const, sha256: disk.sha256, sizeBytes: args.content.length };
  });
  const sdk = { files: { read, write } } as never;
  let text = initial;
  const writer: Writer = { getText: () => text, applyExternal: vi.fn(() => true), saved: vi.fn() };
  const keepVersion = vi.fn(async (_file: ResolvedFile, _text: string, _kind: string, _before: boolean): Promise<unknown> => null);
  const hook = renderHook((props: { file: ResolvedFile; autosave: boolean }) => useDocumentSession(sdk, props.file, props.autosave, { keepVersion }), { initialProps: { file, autosave } });
  return {
    hook,
    keepVersion,
    kept: () => keepVersion.mock.calls.map(([, text, kind]) => `${kind}: ${text.trim()}`),
    read,
    write,
    writer,
    type: (next: string) => {
      text = next;
      act(() => hook.result.current.markDirty());
    },
    agentWrites: (content: string, sha256 = "sha_agent") => {
      disk = { content, sha256 };
    },
    remove: () => {
      disk = null;
    },
  };
}

async function ready(s: ReturnType<typeof setup>) {
  await waitFor(() => expect(s.hook.result.current.phase.kind).toBe("ready"));
  s.hook.result.current.writer.current = s.writer;
}

// Node's own empty localStorage hides jsdom's here.
const store = new Map<string, string>();
const setItem = vi.fn((key: string, value: string) => void store.set(key, value));
beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem, removeItem: (key: string) => void store.delete(key) });
});
afterEach(() => vi.unstubAllGlobals());

const draft = () => JSON.parse([...store.values()][0] ?? "null")?.text;

describe("document session", () => {
  it("autosaves with compare-and-swap on the sha it loaded", async () => {
    const s = setup();
    await ready(s);
    s.type("# Doc\n\nEdited.\n");
    expect(s.hook.result.current.status).toBe("unsaved");
    await waitFor(() => expect(s.write).toHaveBeenCalledTimes(1), { timeout: AUTOSAVE_MS + 1000 });
    expect(s.write.mock.calls[0]![0]).toMatchObject({ hostId: "host_1", path: "/repo/README.md", rootPath: "/repo", expectedSha256: "sha_1", content: "# Doc\n\nEdited.\n" });
    await waitFor(() => expect(s.hook.result.current.status).toBe("saved"));
    expect(s.writer.saved).toHaveBeenCalledWith("# Doc\n\nEdited.\n");
  });

  it("knows the text at opening and before the last save, whoever changes the file", async () => {
    const s = setup();
    await ready(s);
    const history = () => s.hook.result.current.history;
    expect(history()).toEqual({ opened: "# Doc\n", beforeSave: null, now: "# Doc\n" });
    s.type("# Doc 1\n");
    await act(async () => s.hook.result.current.save());
    s.type("# Doc 2\n");
    await act(async () => s.hook.result.current.save());
    expect(history()).toEqual({ opened: "# Doc\n", beforeSave: "# Doc 1\n", now: "# Doc 2\n" });
    s.agentWrites("# Agent\n");
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(history()).toEqual({ opened: "# Doc\n", beforeSave: null, now: "# Agent\n" }));

    // Kept over an agent's version: that is what the save changed.
    s.agentWrites("# Agent 2\n", "sha_agent_2");
    s.type("# Mine\n");
    await act(async () => s.hook.result.current.save());
    await act(async () => s.hook.result.current.keepMine());
    await waitFor(() => expect(history()).toEqual({ opened: "# Doc\n", beforeSave: "# Agent 2\n", now: "# Mine\n" }));
  });

  it("never overwrites an agent's change: conflict pauses autosave until the user picks", async () => {
    const s = setup();
    await ready(s);
    s.agentWrites("# Doc\n\nAgent text.\n");
    s.type("# Doc\n\nMine.\n");
    await waitFor(() => expect(s.hook.result.current.status).toBe("conflict"), { timeout: AUTOSAVE_MS + 1000 });
    expect(s.hook.result.current.conflict).toMatchObject({ diskText: "# Doc\n\nAgent text.\n", diskSha: "sha_agent", mine: "# Doc\n\nMine.\n" });
    const writes = s.write.mock.calls.length;
    s.type("# Doc\n\nMine, still typing.\n");
    await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_MS + 200));
    expect(s.write.mock.calls.length).toBe(writes); // paused

    await act(async () => s.hook.result.current.keepMine());
    await waitFor(() => expect(s.hook.result.current.status).toBe("saved"));
    expect(s.write.mock.calls.at(-1)![0]).toMatchObject({ expectedSha256: "sha_agent", content: "# Doc\n\nMine, still typing.\n" });
  });

  it("use theirs shows the disk version, as a step to undo, and clears the conflict", async () => {
    const s = setup();
    await ready(s);
    s.agentWrites("# From agent\n");
    s.type("# Mine\n");
    await waitFor(() => expect(s.hook.result.current.status).toBe("conflict"), { timeout: AUTOSAVE_MS + 1000 });
    act(() => s.hook.result.current.takeTheirs());
    expect(s.hook.result.current.conflict).toBeNull();
    expect(s.writer.applyExternal).toHaveBeenLastCalledWith("# From agent\n", "chosen");
    expect(s.hook.result.current.status).toBe("saved");
  });

  it("loads the disk version anew when the editor can't take it as a step", async () => {
    const s = setup();
    await ready(s);
    s.agentWrites("# From agent\n");
    s.type("# Mine\n");
    await waitFor(() => expect(s.hook.result.current.status).toBe("conflict"), { timeout: AUTOSAVE_MS + 1000 });
    vi.mocked(s.writer.applyExternal).mockReturnValue(false);
    act(() => s.hook.result.current.takeTheirs());
    expect(s.hook.result.current.phase).toMatchObject({ kind: "ready", text: "# From agent\n" });
  });

  it("writes nothing until the text's proof has passed", async () => {
    const s = setup();
    await ready(s);
    let pass!: (saved: { text: string; proven: boolean }) => void;
    s.writer.textForSave = vi.fn(() => new Promise<{ text: string; proven: boolean }>((resolve) => (pass = resolve)));
    s.type("# Doc\n\nEdited.\n");
    await waitFor(() => expect(s.writer.textForSave).toHaveBeenCalledTimes(1), { timeout: AUTOSAVE_MS + 1000 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(s.write).not.toHaveBeenCalled(); // the proof is still running
    await act(async () => pass({ text: "# Doc\n\nEdited.\n", proven: true }));
    await waitFor(() => expect(s.write).toHaveBeenCalledTimes(1));
    expect(s.write.mock.calls[0]![0]).toMatchObject({ content: "# Doc\n\nEdited.\n", expectedSha256: "sha_1" });
    await waitFor(() => expect(s.hook.result.current.status).toBe("saved"));
  });

  it("drops a text still being proven when the user picks the disk's version", async () => {
    const s = setup();
    await ready(s);
    s.agentWrites("# From agent\n");
    s.type("# Mine\n");
    await waitFor(() => expect(s.hook.result.current.status).toBe("conflict"), { timeout: AUTOSAVE_MS + 1000 });
    const writes = s.write.mock.calls.length;
    let pass!: (saved: { text: string; proven: boolean }) => void;
    s.writer.textForSave = vi.fn(() => new Promise<{ text: string; proven: boolean }>((resolve) => (pass = resolve)));
    act(() => s.hook.result.current.keepMine());
    await waitFor(() => expect(s.writer.textForSave).toHaveBeenCalledTimes(1));
    act(() => s.hook.result.current.takeTheirs());
    await act(async () => pass({ text: "# Mine\n", proven: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(s.write.mock.calls.length).toBe(writes); // "keep mine" was overruled before its text was ready
    expect(s.writer.applyExternal).toHaveBeenLastCalledWith("# From agent\n", "chosen");
    expect(s.hook.result.current.status).toBe("saved");
  });

  describe("a file that was moved or deleted", () => {
    const look = () => act(() => void window.dispatchEvent(new Event("focus")));
    const wait = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
    const missing = { diskText: null, diskSha: null };
    const copyTo = { ...file, absPath: "/repo/copy.md" };

    it("is noticed with nothing unsaved, stops saving, and can be put back", async () => {
      const s = setup();
      await ready(s);
      s.remove();
      look();
      await waitFor(() => expect(s.hook.result.current.conflict).toMatchObject({ ...missing, mine: "# Doc\n" }), { timeout: MISSING_MS + 1000 });
      expect(s.hook.result.current.status).toBe("conflict");
      s.type("# Doc\n\nMore.\n");
      await wait(AUTOSAVE_MS + 200);
      expect(s.write).not.toHaveBeenCalled();
      await act(async () => s.hook.result.current.keepMine());
      await waitFor(() => expect(s.hook.result.current.status).toBe("saved"));
      expect(s.write.mock.lastCall![0]).toMatchObject({ path: "/repo/README.md", content: "# Doc\n\nMore.\n", expectedSha256: null, createParents: true });
      expect(s.hook.result.current.conflict).toBeNull();
    });

    it("isn't called missing while a program replaces it, or while the connection is down", async () => {
      const s = setup();
      await ready(s);
      s.remove();
      look();
      await wait(MISSING_MS / 2);
      s.agentWrites("# New\n");
      await waitFor(() => expect(s.writer.applyExternal).toHaveBeenCalledWith("# New\n", "outside"), { timeout: MISSING_MS + 1000 });
      expect(s.hook.result.current.conflict).toBeNull();
      s.read.mockRejectedValue(new Error("Failed to fetch"));
      look();
      await wait(MISSING_MS + 1000);
      expect(s.hook.result.current.conflict).toBeNull();
    });

    it("isn't said of another file opened meanwhile", async () => {
      const s = setup();
      await ready(s);
      s.remove();
      look();
      await wait(50);
      s.agentWrites("# Other\n");
      s.hook.rerender({ file: copyTo, autosave: true });
      await wait(50);
      s.remove();
      await wait(MISSING_MS);
      expect(s.hook.result.current.phase).toMatchObject({ kind: "ready", text: "# Other\n" });
      expect(s.hook.result.current.conflict).toBeNull();
    });

    it("goes on by itself when the file comes back, with the edits made meanwhile", async () => {
      const s = setup();
      await ready(s);
      s.remove();
      s.type("# Doc\n\nMine.\n");
      await waitFor(() => expect(s.hook.result.current.conflict).toMatchObject(missing), { timeout: AUTOSAVE_MS + 1000 }); // the save found out
      expect(await act(async () => s.hook.result.current.saveCopy(copyTo, false))).toBe("saved");
      s.agentWrites("# Doc\n", "sha_1"); // the test's one disk held the copy
      look();
      await waitFor(() => expect(s.hook.result.current.conflict).toBeNull());
      await waitFor(() => expect(s.hook.result.current.status).toBe("saved"), { timeout: AUTOSAVE_MS + 1000 });
      expect(s.write.mock.lastCall![0]).toMatchObject({ path: "/repo/README.md", content: "# Doc\n\nMine.\n", expectedSha256: "sha_1" });
    });

    it("copies the text to a new file, never over another, and asks before a copy that isn't exact", async () => {
      const s = setup();
      await ready(s);
      const copy = (anyway = false) => act(async () => s.hook.result.current.saveCopy(copyTo, anyway));
      expect(await copy()).toBe("exists");
      s.remove();
      s.writer.textForSave = async () => ({ text: "# Odd\n", proven: false });
      const writes = s.write.mock.calls.length;
      expect(await copy()).toBe("inexact");
      expect(s.write.mock.calls.length).toBe(writes);
      expect(await copy(true)).toBe("saved");
      expect(s.write.mock.lastCall![0]).toMatchObject({ path: "/repo/copy.md", content: "# Odd\n", expectedSha256: null, createParents: true });
    });

    it("is put back by a copy with its own name", async () => {
      const s = setup();
      await ready(s);
      s.remove();
      s.type("# Mine\n");
      await waitFor(() => expect(s.hook.result.current.conflict).toMatchObject(missing), { timeout: AUTOSAVE_MS + 1000 });
      expect(await act(async () => s.hook.result.current.saveCopy(file, false))).toBe("saved");
      look();
      await wait(100);
      expect(s.hook.result.current).toMatchObject({ status: "saved", conflict: null }); // not "changed on disk"
    });

    it("is noticed when its folder is gone, too", async () => {
      const s = setup();
      await ready(s);
      s.write.mockRejectedValueOnce(Object.assign(new Error("HTTP 404"), { code: "ENOENT" }));
      s.type("# Doc\n\nMine.\n");
      await waitFor(() => expect(s.hook.result.current.conflict).toMatchObject(missing), { timeout: AUTOSAVE_MS + 1000 });
      expect(s.hook.result.current.status).toBe("conflict");
    });
  });

  describe("earlier versions", () => {
    const save = (s: ReturnType<typeof setup>) => act(async () => s.hook.result.current.save());

    it("keeps nothing of a file that is only read, and the text before and after each save", async () => {
      const s = setup();
      await ready(s);
      expect(s.kept()).toEqual([]);
      s.type("# Doc 1\n");
      await save(s);
      s.type("# Doc 2\n");
      await save(s);
      await waitFor(() => expect(s.kept()).toEqual(["outside: # Doc", "you: # Doc 1", "you: # Doc 2"]));
      s.type("# Doc 3\n");
      s.hook.unmount();
      await waitFor(() => expect(s.kept().at(-1)).toBe("you: # Doc 3"));
      expect(s.keepVersion.mock.calls.every(([of]) => of === file)).toBe(true);
    });

    it("keeps an agent's version, also when the user picks a side", async () => {
      const s = setup();
      await ready(s);
      s.agentWrites("# Agent 1\n", "sha_a1");
      act(() => void window.dispatchEvent(new Event("focus")));
      await waitFor(() => expect(s.kept()).toEqual(["outside: # Doc", "outside: # Agent 1"]));
      s.agentWrites("# Agent 2\n", "sha_a2");
      s.type("# Mine\n");
      await save(s);
      expect(s.hook.result.current.status).toBe("conflict");
      await act(async () => s.hook.result.current.keepMine());
      await waitFor(() => expect(s.kept().slice(2)).toEqual(["outside: # Agent 2", "you: # Mine"]));
      // Every version an agent writes while the user decides, not just the last one.
      s.agentWrites("# Agent 3\n", "sha_a3");
      s.type("# Mine 2\n");
      await save(s);
      s.agentWrites("# Agent 4\n", "sha_a4");
      act(() => void window.dispatchEvent(new Event("focus")));
      await waitFor(() => expect(s.hook.result.current.conflict?.diskText).toBe("# Agent 4\n"));
      act(() => s.hook.result.current.takeTheirs());
      const last = s.keepVersion.mock.calls.slice(4).filter(([, , , before]) => !before);
      await waitFor(() => expect(s.kept().slice(-2)).toEqual(["unsaved: # Mine 2", "outside: # Agent 4"]));
      expect(last.map(([, text]) => text.trim())).toEqual(["# Agent 3", "# Agent 4"]);
      expect(s.keepVersion.mock.calls.filter(([, , , before]) => before).map(([, text]) => text.trim())).toEqual(["# Doc", "# Mine"]);
    });

    it("goes back to a version, and keeps the unsaved text it replaces", async () => {
      const s = setup();
      await ready(s);
      s.type("# Unsaved\n");
      await act(async () => s.hook.result.current.restoreVersion("# Old\n"));
      expect(s.hook.result.current).toMatchObject({ status: "unsaved", phase: { text: "# Old\n" } });
      s.writer.getText = () => "# Old\n"; // what the new editor says
      await save(s);
      expect(s.write.mock.lastCall![0]).toMatchObject({ content: "# Old\n", expectedSha256: "sha_1" });
      s.writer.getText = () => "# Next\n";
      act(() => s.hook.result.current.markDirty());
      await save(s);
      await waitFor(() => expect(s.kept()).toEqual(["outside: # Doc", "unsaved: # Unsaved", "outside: # Doc", "restored: # Old", "you: # Next"]));
    });

    it("saves all the same when the history fails", async () => {
      const s = setup();
      await ready(s);
      s.keepVersion.mockImplementation(() => {
        throw new Error("no database");
      });
      s.type("# Doc 1\n");
      await save(s);
      expect(s.hook.result.current.status).toBe("saved");
      s.keepVersion.mockReturnValue(new Promise(() => {})); // never answers
      s.type("# Doc 2\n");
      await save(s);
      expect([s.hook.result.current.status, s.write.mock.lastCall![0].content]).toEqual(["saved", "# Doc 2\n"]);
    });
  });

  describe("saving by hand", () => {
    const pause = (ms = AUTOSAVE_MS + 200) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
    const byHand = async () => {
      const s = setup("# Doc\n", false);
      await ready(s);
      return s;
    };

    it("never writes the file by itself, and keeps a draft instead", async () => {
      const s = await byHand();
      s.type("# Doc 1\n");
      await pause();
      expect(draft()).toBe("# Doc 1\n");
      s.type("# Doc 2\n");
      act(() => void window.dispatchEvent(new Event("blur")));
      await pause(50);
      expect(draft()).toBe("# Doc 2\n");
      expect(s.hook.result.current.status).toBe("unsaved");
      s.type("# Doc 3\n");
      s.hook.unmount();
      await pause(50);
      expect(draft()).toBe("# Doc 3\n");
      expect(s.write).not.toHaveBeenCalled();
    });

    it("writes on Save, and on turning autosave on", async () => {
      const s = await byHand();
      s.type("# Doc 1\n");
      await pause();
      await act(async () => s.hook.result.current.save());
      expect(s.write.mock.lastCall![0]).toMatchObject({ content: "# Doc 1\n", expectedSha256: "sha_1" });
      expect([s.hook.result.current.status, draft()]).toEqual(["saved", undefined]);
      s.type("# Doc 2\n");
      s.hook.rerender({ file, autosave: true });
      await pause();
      expect(s.write.mock.lastCall![0]).toMatchObject({ content: "# Doc 2\n" });
    });

    it("throws unsaved changes away, and can bring them back until the next edit", async () => {
      const s = await byHand();
      s.type("# Doc 1\n");
      await pause();
      act(() => s.hook.result.current.discard());
      expect(s.hook.result.current).toMatchObject({ status: "saved", phase: { text: "# Doc\n" }, draft: { text: "# Doc 1\n", discarded: true } });
      expect(draft()).toBeUndefined();
      act(() => s.hook.result.current.restoreDraft());
      expect(s.hook.result.current).toMatchObject({ status: "unsaved", phase: { text: "# Doc 1\n" }, draft: null });
      act(() => s.hook.result.current.discard());
      s.type("# Doc 2\n");
      expect(s.hook.result.current.draft).toBeNull();
      await pause();
      s.hook.unmount();
      expect(s.write).not.toHaveBeenCalled();
    });

    it("doesn't write a save that was still being checked when it was thrown away", async () => {
      const s = await byHand();
      let pass!: (value: { text: string; proven: boolean }) => void;
      s.type("# Doc 1\n");
      s.writer.textForSave = () => new Promise((resolve) => (pass = resolve));
      act(() => void s.hook.result.current.save());
      act(() => s.hook.result.current.discard());
      await act(async () => pass({ text: "# Doc 1\n", proven: true }));
      await pause();
      expect(s.write).not.toHaveBeenCalled();
      expect(s.hook.result.current.status).toBe("saved");
    });

    it("lets go of a held save at the next edit", async () => {
      const s = await byHand();
      s.writer.textForSave = async () => ({ text: s.writer.getText(), proven: false });
      s.type("# Odd\n");
      await act(async () => s.hook.result.current.save());
      expect(s.hook.result.current.status).toBe("held");
      s.type("# Fine\n");
      expect(s.hook.result.current).toMatchObject({ status: "unsaved", held: null });
    });
  });

  describe("a text that reads back differently", () => {
    const BAD = "# Doc\n\nBad.\n";
    async function held() {
      const s = setup();
      await ready(s);
      s.writer.textForSave = async () => ({ text: s.writer.getText(), proven: s.writer.getText() !== BAD });
      s.type(BAD);
      await waitFor(() => expect(s.hook.result.current.status).toBe("held"), { timeout: AUTOSAVE_MS + 1000 });
      return s;
    }
    it("doesn't offer a draft that says what the file says", async () => {
      const key = "markwright:draft:host_1:/repo/README.md";
      store.set(key, JSON.stringify({ text: "# Doc\n", baseSha: "sha_1", at: Date.now() }));
      const s = setup();
      await ready(s);
      expect(s.hook.result.current.draft).toBeNull();
      expect(store.size).toBe(0);
    });

    it("isn't written, and is kept as a draft", async () => {
      const s = await held();
      expect(s.hook.result.current.held).toEqual({ text: BAD, before: "# Doc\n" });
      expect(s.hook.result.current.draftKept).toBe(true);
      expect(draft()).toBe(BAD);
      await act(async () => s.hook.result.current.save()); // ⌘S doesn't get around it
      await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_MS + 200));
      expect(s.write).not.toHaveBeenCalled();
      s.hook.unmount();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(s.write).not.toHaveBeenCalled(); // nor does closing the tab
      expect(draft()).toBe(BAD);
    });

    it("saves by itself once an edit makes it fine", async () => {
      const s = await held();
      s.type("# Doc\n\nGood.\n");
      expect(s.hook.result.current.status).toBe("held"); // no flicker while typing
      await waitFor(() => expect(s.hook.result.current.status).toBe("saved"), { timeout: AUTOSAVE_MS + 1000 });
      expect(s.write).toHaveBeenCalledTimes(1);
      expect(s.hook.result.current.held).toBeNull();
      expect(draft()).toBeUndefined();
    });

    it("is written when the user says so, and the editor then shows what the file says", async () => {
      const s = await held();
      await act(async () => s.hook.result.current.saveAnyway());
      await waitFor(() => expect(s.hook.result.current.status).toBe("saved"));
      expect(s.write.mock.calls[0]![0]).toMatchObject({ content: BAD, expectedSha256: "sha_1" });
      expect(s.writer.applyExternal).toHaveBeenCalledWith(BAD);
      expect(s.hook.result.current.held).toBeNull();
    });

    it("never goes over an agent's change unseen", async () => {
      const s = await held();
      s.agentWrites("# From agent\n");
      await act(async () => s.hook.result.current.saveAnyway());
      await waitFor(() => expect(s.hook.result.current.status).toBe("conflict"));
      await act(async () => s.hook.result.current.keepMine());
      await waitFor(() => expect(s.hook.result.current.status).toBe("held"));
      await act(async () => {
        window.dispatchEvent(new Event("focus")); // the disk check finds the same conflict
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(s.hook.result.current.status).toBe("held");
      await act(async () => s.hook.result.current.saveAnyway());
      await waitFor(() => expect(s.hook.result.current.status).toBe("saved"));
      expect(s.write.mock.calls.at(-1)![0]).toMatchObject({ content: BAD, expectedSha256: "sha_agent" });
    });

    it("is written on close when there is no room for a draft, rather than lost", async () => {
      const s = await held();
      setItem.mockImplementationOnce(() => {
        throw new Error("full");
      });
      s.hook.unmount();
      await waitFor(() => expect(s.write).toHaveBeenCalledTimes(1));
    });
  });

  it("applies an outside edit to a clean editor in place", async () => {
    const s = setup();
    await ready(s);
    s.agentWrites("# Doc\n\nAdded by agent.\n");
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    await waitFor(() => expect(s.writer.applyExternal).toHaveBeenCalledWith("# Doc\n\nAdded by agent.\n", "outside"));
    expect(s.write).not.toHaveBeenCalled();
  });
});
