// When the session reads the file to notice outside edits. 0.1.0 read it every 3 s
// for as long as the window was visible: about 100 full reads per 5 idle minutes,
// with the panel closed, and for files it only previewed.
import { MAX_RICH_BYTES } from "../fidelity/document";
import { act, fireEvent, renderHook, screen } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTOSAVE_MS, LIVE_POLL_MS, MAX_POLL_MS, NUDGE_MS, POLL_MS, useDocumentSession, type WatchOptions, type Writer } from "../opener/document-session";
import type { ResolvedFile } from "../opener/resolve-file";

const file: ResolvedFile = {
  hostId: "host_1",
  absPath: "/repo/README.md",
  rootPath: "/repo",
  dir: "/repo",
  target: { kind: "workspace", environmentId: "env_1", path: "README.md" },
};

const GATED = `Text.\n\n${"x".repeat(MAX_RICH_BYTES)}\n`; // too large for rich editing
const FIVE_MINUTES = 5 * 60_000;

type Listener = (event: unknown) => void;

function threadEvent(eventTypes: string[] | undefined, extra: { projectId?: string; changes?: string[] } = {}) {
  return {
    type: "changed",
    entity: "thread",
    id: "thread_1",
    changes: extra.changes ?? ["events-appended"],
    metadata: { ...(eventTypes ? { eventTypes } : {}), ...(extra.projectId ? { projectId: extra.projectId } : {}) },
  };
}

function setup(initial = "# Doc\n", watch: WatchOptions = {}, options: { realtime?: boolean } = {}) {
  let disk = { content: initial, sha256: "sha_1" };
  let writes = 0;
  const reads: number[] = []; // when each read started
  let open = 0;
  let mostOpen = 0;
  let delay = 0;
  const read = vi.fn(async () => {
    reads.push(Date.now());
    open += 1;
    mostOpen = Math.max(mostOpen, open);
    const snapshot = { ...disk };
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    open -= 1;
    return { ...snapshot, contentEncoding: "utf8" as const, sizeBytes: snapshot.content.length, path: file.absPath };
  });
  const write = vi.fn(async (args: { content: string; expectedSha256?: string | null }) => {
    if (args.expectedSha256 !== disk.sha256) return { outcome: "conflict" as const, currentSha256: disk.sha256 };
    disk = { content: args.content, sha256: `sha_w${++writes}` };
    return { outcome: "written" as const, sha256: disk.sha256, sizeBytes: args.content.length };
  });
  const listeners = new Set<Listener>();
  const subscribe = vi.fn((args: { event: string; callback: Listener }) => {
    listeners.add(args.callback);
    return () => listeners.delete(args.callback);
  });
  const sdk = (options.realtime === false ? { files: { read, write } } : { files: { read, write }, subscribe }) as never;
  let text = initial;
  const writer: Writer = {
    getText: () => text,
    applyExternal: vi.fn((next: string) => {
      text = next;
      return true;
    }),
    saved: vi.fn(),
  };
  const hook = renderHook((props: WatchOptions) => useDocumentSession(sdk, file, true, props), { initialProps: watch });
  let agent = 0;
  return {
    hook,
    reads,
    write,
    writer,
    type: (next: string) => {
      text = next;
      act(() => hook.result.current.markDirty());
    },
    listeners,
    subscribe,
    mostOpen: () => mostOpen,
    slowReads: (ms: number) => {
      delay = ms;
    },
    agentWrites: (content: string) => {
      disk = { content, sha256: `sha_agent_${++agent}` };
    },
    emit: (event: unknown) => {
      act(() => {
        for (const listener of [...listeners]) listener(event);
      });
    },
  };
}

const elapse = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

/** Wait for the first read, attach the writer the editor would register, and forget that read. */
async function ready(s: ReturnType<typeof setup>, withWriter = true) {
  await elapse(0);
  expect(s.hook.result.current.phase.kind).toBe("ready");
  if (withWriter) s.hook.result.current.writer.current = s.writer;
  s.reads.length = 0;
}

const gaps = (times: number[], from: number) => times.map((time, index) => time - (index === 0 ? from : times[index - 1]!));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("checking the disk for outside edits", () => {
  it("waits longer after each check that finds nothing, up to 10 s", async () => {
    const s = setup();
    await ready(s);
    const start = Date.now();
    await elapse(FIVE_MINUTES);
    expect(MAX_POLL_MS).toBe(10_000); // the longest an outside edit can go unseen; it was 30 s
    expect(gaps(s.reads, start).slice(0, 6)).toEqual([POLL_MS, 2 * POLL_MS, MAX_POLL_MS, MAX_POLL_MS, MAX_POLL_MS, MAX_POLL_MS]);
    expect(s.reads.length).toBe(31); // 0.1.0: 100
  });

  it("never lets an outside edit go unseen for more than 10 s", async () => {
    const s = setup();
    await ready(s);
    await elapse(FIVE_MINUTES);
    for (const after of [0, 1234, 4321, 9999]) {
      await elapse(after);
      const content = `# Doc\n\nOutside, ${after}.\n`;
      s.agentWrites(content);
      const at = Date.now();
      await elapse(10_000);
      expect(s.writer.applyExternal).toHaveBeenLastCalledWith(content, "outside");
      expect(s.reads.at(-1)! - at).toBeLessThanOrEqual(10_000);
      await elapse(FIVE_MINUTES); // idle again
    }
  });

  it("goes back to every 3 s once something changes", async () => {
    const s = setup();
    await ready(s);
    await elapse(2 * 60_000); // reads at 3, 9, 19, 29 … 119 s; the next is at 129 s
    s.agentWrites("# Doc\n\nFrom an agent.\n");
    const before = s.reads.length;
    await elapse(MAX_POLL_MS);
    expect(s.reads.length).toBe(before + 1);
    expect(s.writer.applyExternal).toHaveBeenCalledWith("# Doc\n\nFrom an agent.\n", "outside");
    const found = s.reads.at(-1)!;
    await elapse(POLL_MS);
    expect(s.reads.length).toBe(before + 2);
    expect(s.reads.at(-1)! - found).toBe(POLL_MS);
  });

  it("window focus checks at once and resets the wait", async () => {
    const s = setup();
    await ready(s);
    await elapse(2 * 60_000);
    s.reads.length = 0;
    const focusedAt = Date.now();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(s.reads).toEqual([focusedAt]);
    await elapse(POLL_MS);
    expect(s.reads).toEqual([focusedAt, focusedAt + POLL_MS]);
  });

  it("reads nothing while the tab is hidden, then checks once when it shows", async () => {
    const s = setup();
    await ready(s);
    s.hook.rerender({ visible: false });
    await elapse(FIVE_MINUTES);
    window.dispatchEvent(new Event("focus"));
    await elapse(0);
    expect(s.reads).toEqual([]);
    expect(s.listeners.size).toBe(0); // no agent events either

    s.agentWrites("# Doc\n\nWhile hidden.\n");
    s.hook.rerender({ visible: true });
    await elapse(0);
    expect(s.reads.length).toBe(1);
    expect(s.writer.applyExternal).toHaveBeenCalledWith("# Doc\n\nWhile hidden.\n", "outside");
    await elapse(POLL_MS);
    expect(s.reads.length).toBe(2);
  });

  it("gives a file rich editing refused no timer, but checks on focus", async () => {
    const s = setup(GATED);
    await ready(s, false);
    expect(s.hook.result.current.phase).toMatchObject({ kind: "ready", gate: "too-large" });
    await elapse(FIVE_MINUTES);
    expect(s.reads).toEqual([]);

    s.agentWrites("# Now plain\n");
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(s.reads.length).toBe(1);
    expect(s.hook.result.current.phase).toMatchObject({ kind: "ready", text: "# Now plain\n", gate: null });
    await elapse(POLL_MS); // editable now, so the timer is back
    expect(s.reads.length).toBe(2);
  });

  it("keeps the timer for a refused file open in the source view", async () => {
    const s = setup(GATED, { editingSource: true });
    await ready(s);
    await elapse(POLL_MS);
    expect(s.reads.length).toBe(1);
  });

  it("checks at once when the pointer comes back onto the panel, at most once a second", async () => {
    const s = setup();
    await ready(s);
    await elapse(2 * 60_000); // idle: the timer is at its longest wait
    s.reads.length = 0;
    s.agentWrites("# Doc\n\nEdited in another app.\n");
    const back = Date.now();
    await act(async () => {
      s.hook.result.current.look();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(s.reads).toEqual([back]);
    expect(s.writer.applyExternal).toHaveBeenCalledWith("# Doc\n\nEdited in another app.\n", "outside");

    for (let index = 0; index < 10; index += 1) {
      act(() => s.hook.result.current.look()); // the pointer going in and out
      await elapse(50);
    }
    expect(s.reads).toEqual([back]);
    await elapse(NUDGE_MS);
    act(() => s.hook.result.current.look());
    await elapse(0);
    expect(s.reads.length).toBe(2);
    expect(s.reads.at(-1)! - s.reads[0]!).toBeLessThan(POLL_MS); // before the timer's next check

    s.hook.rerender({ visible: false });
    act(() => s.hook.result.current.look());
    await elapse(NUDGE_MS);
    expect(s.reads.length).toBe(2); // nothing while the tab is hidden
  });

  it("checks a file rich editing refused when the pointer comes onto it", async () => {
    const s = setup(GATED);
    await ready(s, false);
    await elapse(FIVE_MINUTES);
    expect(s.reads).toEqual([]);
    s.agentWrites("# Now plain\n");
    await act(async () => {
      s.hook.result.current.look();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(s.reads.length).toBe(1);
    expect(s.hook.result.current.phase).toMatchObject({ kind: "ready", text: "# Now plain\n", gate: null });
  });

  it("checks right after an agent reports a file change, at most once a second", async () => {
    const s = setup("# Doc\n", { projectId: "project_1" });
    await ready(s);
    expect(s.subscribe).toHaveBeenCalledTimes(1);
    expect(s.subscribe.mock.calls[0]![0]).toMatchObject({ event: "thread:changed" });
    expect(s.subscribe.mock.calls[0]![0]).not.toHaveProperty("threadId");

    s.emit(threadEvent(["item/agentMessage/delta", "item/reasoning/textDelta"]));
    s.emit(threadEvent(undefined));
    s.emit(threadEvent(["turn/diff/updated"], { projectId: "project_2" }));
    await elapse(100);
    expect(s.reads).toEqual([]); // not a file change, or another project's

    s.agentWrites("# Doc\n\nAgent.\n");
    const first = Date.now();
    s.emit(threadEvent(["item/fileChange/outputDelta"], { projectId: "project_1" }));
    await elapse(0);
    expect(s.reads).toEqual([first]);
    expect(s.writer.applyExternal).toHaveBeenCalledWith("# Doc\n\nAgent.\n", "outside");

    for (let index = 0; index < 20; index += 1) {
      s.emit(threadEvent(["item/fileChange/outputDelta"]));
      await elapse(25);
    }
    s.agentWrites("# Doc\n\nAgent, done.\n");
    s.emit(threadEvent(["turn/diff/updated", "item/completed"]));
    await elapse(NUDGE_MS);
    expect(s.reads).toEqual([first, first + NUDGE_MS]); // the burst became one trailing check
    expect(s.writer.applyExternal).toHaveBeenLastCalledWith("# Doc\n\nAgent, done.\n", "outside");

    s.emit(threadEvent(undefined, { changes: ["storage-changed"] }));
    await elapse(NUDGE_MS);
    expect(s.reads.length).toBe(3);

    s.hook.unmount();
    expect(s.listeners.size).toBe(0);
  });

  it("still polls on a host without realtime events", async () => {
    const s = setup("# Doc\n", {}, { realtime: false });
    await ready(s);
    await elapse(POLL_MS);
    expect(s.reads.length).toBe(1);
  });

  it("never has two reads in flight, and a check asked for meanwhile runs after", async () => {
    const s = setup();
    await ready(s);
    s.slowReads(2000);
    await elapse(POLL_MS); // a poll starts and takes 2 s
    expect(s.reads.length).toBe(1);
    s.agentWrites("# Doc\n\nNewer.\n");
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("focus"));
      s.emit(threadEvent(["turn/diff/updated"]));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(s.reads.length).toBe(1);
    await elapse(2000); // the first read ends; one more runs
    expect(s.reads.length).toBe(2);
    await elapse(2000);
    expect(s.mostOpen()).toBe(1);
    expect(s.writer.applyExternal).toHaveBeenLastCalledWith("# Doc\n\nNewer.\n", "outside");
  });
});

describe("a file the server watches", () => {
  const tell = async (s: ReturnType<typeof setup>) => {
    act(() => s.hook.result.current.fileChanged());
    await elapse(0);
  };

  it("shows each change at once, and is otherwise read once a minute", async () => {
    const s = setup("# Doc\n", { live: true });
    await ready(s);
    await elapse(FIVE_MINUTES);
    expect(s.reads.length).toBe(8); // 31 without the watch
    expect(s.subscribe).not.toHaveBeenCalled(); // an agent's own reports add nothing

    s.agentWrites("# Doc\n\nOne.\n");
    await tell(s);
    expect(s.writer.applyExternal).toHaveBeenLastCalledWith("# Doc\n\nOne.\n", "outside");
    s.agentWrites("# Doc\n\nTwo.\n"); // no wait between two
    await tell(s);
    expect(s.writer.applyExternal).toHaveBeenLastCalledWith("# Doc\n\nTwo.\n", "outside");

    // The server's word was lost: the timer finds it.
    await elapse(FIVE_MINUTES);
    s.agentWrites("# Doc\n\nThree.\n");
    await elapse(LIVE_POLL_MS);
    expect(s.writer.applyExternal).toHaveBeenLastCalledWith("# Doc\n\nThree.\n", "outside");
  });

  it("looks once when the watch begins or ends, and then checks as often as before", async () => {
    const s = setup();
    await ready(s);
    s.agentWrites("# Doc\n\nBefore the watch.\n");
    s.hook.rerender({ live: true });
    await elapse(0);
    expect(s.writer.applyExternal).toHaveBeenLastCalledWith("# Doc\n\nBefore the watch.\n", "outside");
    await elapse(FIVE_MINUTES);

    s.agentWrites("# Doc\n\nThe connection is gone.\n");
    s.hook.rerender({ live: false });
    await elapse(0);
    expect(s.writer.applyExternal).toHaveBeenLastCalledWith("# Doc\n\nThe connection is gone.\n", "outside");
    s.reads.length = 0;
    await elapse(FIVE_MINUTES);
    expect(s.reads.length).toBe(31);
    expect(s.subscribe).toHaveBeenCalled();
  });

  it("finds a change told of during a save, soon after it", async () => {
    const s = setup("# Doc\n", { live: true });
    await ready(s);
    await elapse(FIVE_MINUTES);
    let resolve = () => {};
    const promise = new Promise<void>((done) => (resolve = done));
    s.write.mockImplementationOnce(async () => {
      await promise;
      return { outcome: "written", sha256: "sha_mine", sizeBytes: 1 };
    });
    s.type("# Doc\n\nMine.\n");
    await elapse(AUTOSAVE_MS);
    s.agentWrites("# Doc\n\nMine.\n\nAgent.\n"); // right after the write, before its answer
    await tell(s);
    resolve();
    await elapse(POLL_MS);
    expect(s.writer.applyExternal).toHaveBeenLastCalledWith("# Doc\n\nMine.\n\nAgent.\n", "outside");
  });

  it("waits while the tab or the window is hidden, and looks when it shows again", async () => {
    const s = setup("# Doc\n", { live: true });
    await ready(s);
    await elapse(FIVE_MINUTES);
    s.reads.length = 0;
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    s.agentWrites("# Doc\n\nWindow hidden.\n");
    await tell(s);
    expect(s.reads).toEqual([]);
    hidden.mockRestore();
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await elapse(0);
    expect(s.writer.applyExternal).toHaveBeenLastCalledWith("# Doc\n\nWindow hidden.\n", "outside");

    s.hook.rerender({ visible: false, live: false });
    await elapse(0);
    s.reads.length = 0;
    await tell(s);
    expect(s.reads).toEqual([]);
  });

  it("updates a file rich editing refused, still without a timer", async () => {
    const s = setup(GATED, { live: true });
    await ready(s, false);
    await elapse(POLL_MS);
    s.reads.length = 0;
    await elapse(FIVE_MINUTES);
    expect(s.reads).toEqual([]);
    s.agentWrites("# Now plain\n");
    await tell(s);
    expect(s.hook.result.current.phase).toMatchObject({ kind: "ready", text: "# Now plain\n", gate: null });
  });
});

describe("a check that overlaps a save", () => {
  it("is dropped, so it can't put the old text back", async () => {
    const s = setup();
    await ready(s);
    s.slowReads(2000);
    await elapse(POLL_MS - 500);
    s.type("# Doc\n\nMine.\n"); // autosave in 800 ms
    await elapse(500); // the poll starts reading the old text; it ends in 2 s
    expect(s.reads.length).toBe(1);
    await elapse(3000); // the save writes first, then the old read lands
    expect(s.write).toHaveBeenCalledTimes(1);
    expect(s.writer.applyExternal).not.toHaveBeenCalled();
    expect(s.hook.result.current.status).toBe("saved");

    s.type("# Doc\n\nMine, more.\n");
    await elapse(AUTOSAVE_MS);
    expect(s.write).toHaveBeenCalledTimes(2);
    expect(s.write.mock.calls[1]![0]).toMatchObject({ expectedSha256: "sha_w1", content: "# Doc\n\nMine, more.\n" });
    expect(s.hook.result.current.conflict).toBeNull();
    expect(s.hook.result.current.status).toBe("saved");
  });
});

describe("the opener's watch settings", () => {
  const source: PluginFileOpenerProps["source"] = { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null };
  const Original = () => <div>BB PREVIEW</div>;

  /** Only checks of the file itself count, not the one for the last commit (`ref`, use-committed.ts). */
  const onDisk = (read: () => Promise<unknown>) => async ({ ref }: { ref?: string }) => {
    if (ref) throw new Error("not a git repository");
    return read();
  };

  async function openWith(content: string, tabVisible: boolean, pointerComesBack = false) {
    const read = vi.fn(async () => ({ content, contentEncoding: "utf8" as const, sha256: "sha_1", sizeBytes: content.length, path: "/repo/README.md" }));
    const sdk = {
      environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) },
      files: { read: onDisk(read), write: vi.fn(), createPreview: async () => ({ baseUrl: "http://127.0.0.1/preview/abc/" }) },
    };
    const app = await loadPluginApp(() => import("../app"));
    const registration = app.fileOpeners.find((entry) => entry.id === "rich-markdown")!;
    const view = renderSlot(registration, { path: "README.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never, tabVisible });
    await act(async () => {
      for (let step = 0; step < 50 && read.mock.calls.length === 0; step += 1) await vi.advanceTimersByTimeAsync(10);
      await vi.advanceTimersByTimeAsync(100);
    });
    const opened = read.mock.calls.length;
    await elapse(FIVE_MINUTES);
    if (pointerComesBack) {
      await elapse(MAX_POLL_MS / 2); // halfway to the timer's next check
      await act(async () => {
        fireEvent.pointerEnter(screen.getByRole("group", { name: "View" }));
        await vi.advanceTimersByTimeAsync(0);
      });
    }
    view.lifecycle.unmount();
    return read.mock.calls.length - opened;
  }

  it("polls only while its tab is showing, and never for bb's read-only preview", async () => {
    expect(await openWith("# Hello\n", true)).toBe(31);
    expect(await openWith("# Hello\n", false)).toBe(0);
    expect(await openWith(GATED, true)).toBe(0);
  });

  it("hears of a change to its own file from the server", async () => {
    let content = "# Hello\n";
    const read = vi.fn(async () => ({ content, contentEncoding: "utf8" as const, sha256: content, sizeBytes: content.length, path: "/repo/README.md" }));
    const sdk = {
      environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) },
      files: { read: onDisk(read), write: vi.fn(), createPreview: async () => ({ baseUrl: "http://127.0.0.1/preview/abc/" }) },
    };
    const app = await loadPluginApp(() => import("../app"));
    const registration = app.fileOpeners.find((entry) => entry.id === "rich-markdown")!;
    const watched = vi.fn(() => ({ live: true }));
    const view = renderSlot(registration, { path: "README.md", source, Original, experimental_lineRange: null }, { sdk: sdk as never, tabVisible: true, rpc: { file_watch: watched } as never });
    await elapse(1000);
    expect(watched).toHaveBeenCalledTimes(1);
    expect(watched.mock.calls[0]).toEqual([{ host: "host_1", path: "/repo/README.md" }]);
    await elapse(FIVE_MINUTES);
    read.mockClear();
    content = "# Hello\n\nFrom an agent.\n";
    await view.behavior.emitRealtime("file-changed", { host: "host_2", path: "/repo/README.md" });
    await elapse(0);
    expect(read).not.toHaveBeenCalled();
    await view.behavior.emitRealtime("file-changed", { host: "host_1", path: "/repo/README.md" });
    await elapse(0);
    expect(screen.getByText("From an agent.")).toBeTruthy();

    // Without the connection nobody can tell: back to every 10 s.
    await view.behavior.setRealtimeConnectionState("reconnecting");
    await elapse(FIVE_MINUTES);
    read.mockClear();
    await elapse(60_000);
    expect(read).toHaveBeenCalledTimes(6);
    view.lifecycle.unmount();
  });

  it("checks the disk when the pointer moves onto the panel", async () => {
    expect(await openWith("# Hello\n", true, true)).toBe(31 + 1);
  });
});
