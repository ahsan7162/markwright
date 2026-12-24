// @vitest-environment node
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BIG_CUT, MAX_AGE_MS, MAX_SIZE, MAX_VERSIONS, MERGE_MS, type Version, type VersionKind } from "../history/store";
import plugin from "../server";

describe("earlier versions", () => {
  let host: ReturnType<typeof createFakePluginHost>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    host = createFakePluginHost({ pluginId: "markwright" });
    await plugin(host.bb);
  });
  afterEach(async () => {
    vi.useRealTimers();
    await host.harness.lifecycle.dispose();
  });
  const call = (method: string, input: unknown) => host.harness.behavior.callRpc(method, input);
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
  const add = (kind: VersionKind, text: string, path = "/a.md") => call("history_add", { host: "h", path, kind, text });
  const list = async (path = "/a.md") => (await call("history_list", { host: "h", path })) as Version[];
  const texts = async (path?: string) => Promise.all((await list(path)).map(async ({ id }) => ((await call("history_get", { id })) as { text: string }).text));

  it("keeps versions newest first, each file on its own, and skips a text it just kept", async () => {
    await add("outside", "one");
    await add("outside", "one");
    await add("you", "two");
    await add("you", "other", "/b.md");
    expect(await texts()).toEqual(["two", "one"]);
    expect((await list()).map((version) => version.kind)).toEqual(["you", "outside"]);
    expect(await texts("/b.md")).toEqual(["other"]);
    expect(await call("history_get", { id: 99 })).toEqual({ text: null });
  });

  it("makes one version of saves close together, counted from the first", async () => {
    await add("you", "a");
    later(MERGE_MS / 2);
    await add("you", "ab");
    expect(await texts()).toEqual(["ab"]);
    expect((await list())[0]!.at).toBe(Date.now());
    later(MERGE_MS / 2);
    await add("you", "abc");
    expect(await texts()).toEqual(["abc", "ab"]);
  });

  it("keeps the text before a big cut", async () => {
    const long = "x".repeat(BIG_CUT);
    await add("you", long);
    await add("you", "");
    expect(await texts()).toEqual(["", long]);
  });

  it("never replaces a version that isn't the user's own save", async () => {
    const kinds: VersionKind[] = ["you", "restored", "you", "outside", "you", "unsaved", "restored"];
    for (const [i, kind] of kinds.entries()) await add(kind, `v${i}`);
    expect((await list()).map((version) => version.kind)).toEqual([...kinds].reverse());
  });

  it("keeps the text before a change only if no version has it", async () => {
    const before = (text: string) => call("history_add", { host: "h", path: "/a.md", kind: "outside", text, before: true });
    await before("one");
    await add("outside", "two");
    await before("one"); // a second panel, that had not seen "two" yet
    expect(await texts()).toEqual(["two", "one"]);
    await add("outside", "one"); // really put back
    expect(await texts()).toEqual(["one", "two", "one"]);
  });

  it("lets old versions go, by number, size and age", async () => {
    await add("outside", "in another file", "/b.md");
    for (let i = 0; i < MAX_VERSIONS + 5; i += 1) await add("outside", `v${i}`);
    expect(await list()).toHaveLength(MAX_VERSIONS);
    expect((await texts())[0]).toBe(`v${MAX_VERSIONS + 4}`);
    await add("outside", "y".repeat(MAX_SIZE - 3));
    expect((await texts()).map((text) => text.length)).toEqual([MAX_SIZE - 3]);
    await add("outside", "z".repeat(MAX_SIZE + 1)); // the newest always stays
    expect(await list()).toHaveLength(1);
    later(MAX_AGE_MS + 1);
    expect([await texts(), await texts("/b.md")]).toEqual([[], []]);
  });

  it("refuses input that isn't a version", async () => {
    await expect(add("agent" as never, "x")).rejects.toThrow();
    expect(await list()).toEqual([]);
  });
});
