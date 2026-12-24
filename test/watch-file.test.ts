// @vitest-environment node
// The server's watch on a file, with real files on the disk.
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { describe, expect, it, vi, type TestContext } from "vitest";
import plugin from "../server";
import { LOOK_MS, watchFile } from "../watch/server";

function setup({ onTestFinished }: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "markwright-watch-"));
  mkdirSync(join(root, "docs"));
  const file = join(root, "docs", "plan.md");
  writeFileSync(file, "# Plan\n");
  const stop = new AbortController();
  const changed = vi.fn();
  let ended = Promise.resolve();
  const end = () => {
    stop.abort();
    return ended;
  };
  onTestFinished(async () => {
    await end();
    rmSync(root, { recursive: true });
  });
  return {
    root,
    file,
    changed,
    end,
    start: async (path = file) => {
      ended = watchFile(path, changed, stop.signal);
      await vi.waitFor(() => expect(changed).toHaveBeenCalled());
      await sleep(600); // it rests after telling
    },
    /** How many changes `act` caused. A fast one comes well before the next timed look. */
    after: async (act: () => void, wait = LOOK_MS / 2) => {
      changed.mockClear();
      act();
      const until = Date.now() + wait;
      while (!changed.mock.calls.length && Date.now() < until) await sleep(10);
      await sleep(600);
      return changed.mock.calls.length;
    },
  };
}

// One after another: on a Mac, starting a watch can lose the events of the others in the process.
describe("the watch on a file", { timeout: 15_000 }, () => {
  it("tells of each change at once, however the file is written", async (context) => {
    const { root, file, start, after } = setup(context);
    await start();
    expect(await after(() => writeFileSync(file, "# In place\n"))).toBe(1);
    expect(
      await after(() => {
        writeFileSync(`${file}.tmp`, "# Replaced\n");
        renameSync(`${file}.tmp`, file);
      }),
    ).toBe(1);
    expect(await after(() => writeFileSync(file, "# Again\n"))).toBe(1); // the new file is watched, too
    expect(await after(() => unlinkSync(file))).toBe(1);
    expect(await after(() => writeFileSync(file, "# Back\n"))).toBe(1);
    expect(await after(() => writeFileSync(join(root, "docs", "other.md"), "x"))).toBe(0);
  });

  it("waits for a program to finish writing, but not for ever", async (context) => {
    const { root, file, changed, start, after } = setup(context);
    await start();
    changed.mockClear();
    for (let i = 0; i < 6; i += 1) {
      writeFileSync(file, "line\n".repeat(i));
      await sleep(20);
    }
    expect(changed).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    await sleep(600);

    const noise = setInterval(() => writeFileSync(join(root, "docs", "log.txt"), String(Math.random())), 20);
    try {
      expect(await after(() => writeFileSync(file, "# In the noise\n"))).toBe(1);
    } finally {
      clearInterval(noise);
    }
  });

  it("tells of a file that is written all the time about twice a second, and of the last write", async (context) => {
    const { file, changed, start } = setup(context);
    await start();
    changed.mockClear();
    for (let i = 0; i < 20; i += 1) {
      writeFileSync(file, "line\n".repeat(i));
      await sleep(100);
    }
    const during = changed.mock.calls.length;
    expect(during).toBeGreaterThan(1);
    expect(during).toBeLessThan(6);
    writeFileSync(file, "# The end\n");
    await sleep(LOOK_MS / 2);
    expect(changed.mock.calls.length).toBeGreaterThan(during);
  });

  it("follows a link, and finds a folder that was made anew", async (context) => {
    const { root, file, start, after } = setup(context);
    const link = join(root, "linked.md");
    symlinkSync(file, link);
    await start(link);
    expect(await after(() => writeFileSync(file, "# Through the link\n"))).toBe(1);

    rmSync(join(root, "docs"), { recursive: true });
    await sleep(LOOK_MS + 300);
    mkdirSync(join(root, "docs"));
    expect(await after(() => writeFileSync(file, "# New folder\n"), LOOK_MS + 300)).toBe(1); // the timed look
    expect(await after(() => writeFileSync(file, "# At once again\n"))).toBe(1);
  });

  it("says nothing more once it is stopped", async (context) => {
    const { file, start, end, after } = setup(context);
    await start();
    await end();
    expect(await after(() => writeFileSync(file, "# Later\n"))).toBe(0);
  });

  it("watches Markdown files on bb's own machine, while a page has them open", async (context) => {
    const { root, file } = setup(context);
    const host = createFakePluginHost({ pluginId: "markwright", sdk: { system: { config: async () => ({ primaryHostId: "host_1" }) } } as never });
    await plugin(host.bb);
    const live = (of: { host: string; path: string }) => host.harness.behavior.callRpc("file_watch", of);
    expect(await live({ host: "host_1", path: file })).toEqual({ live: true });
    expect(await live({ host: "host_2", path: file })).toEqual({ live: false }); // another machine
    expect(await live({ host: "host_1", path: join(root, "secret.env") })).toEqual({ live: false });
    expect(await live({ host: "host_1", path: "docs/plan.md" })).toEqual({ live: false });

    const told = () => host.harness.inspection.realtimeSignals.filter(({ channel }) => channel === "file-changed").map(({ payload }) => payload);
    const close = host.harness.behavior.experimental_watchRpc("file_watch", { input: { host: "host_1", path: file } });
    const closeOther = host.harness.behavior.experimental_watchRpc("file_watch", { input: { host: "host_2", path: file } });
    await vi.waitFor(() => expect(told()).toHaveLength(1));
    await sleep(150);
    writeFileSync(file, "# Changed\n");
    await vi.waitFor(() => expect(told()).toEqual([{ host: "host_1", path: file }, { host: "host_1", path: file }]));
    close();
    closeOther();
    await sleep(150);
    writeFileSync(file, "# Closed\n");
    await sleep(LOOK_MS / 4);
    expect(told()).toHaveLength(2);
    await host.harness.lifecycle.dispose();
  });
});
