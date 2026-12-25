// @vitest-environment node
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BIG_CUT, MAX_AGE_MS, MAX_SIZE, MAX_VERSIONS, MERGE_MS, type Version, type VersionKind } from "../history/store";
import type { Authors } from "../history/authors";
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

  it("knows who changed each line last, and when", async () => {
    const who = async (text: string) => {
      const { lines, changes } = (await call("history_authors", { host: "h", path: "/a.md", text })) as Authors;
      return text.split("\n").map((line, i) => `${line}: ${lines[i]! < 0 ? "-" : `${changes[lines[i]!]!.after ? "after " : ""}${changes[lines[i]!]!.who} ${changes[lines[i]!]!.at - start}`}`);
    };
    const start = Date.now();
    expect(await who("a\nb")).toEqual(["a: -", "b: -"]); // nothing kept yet
    await add("outside", "a\nb\nc\nd"); // as it was: nobody's
    later(1);
    await add("you", "a\nmine\nc\nd");
    later(1);
    await add("outside", "new\na\nmine\nc\ntheirs\n");
    expect(await who("new\na\nmine\nc\ntheirs\n")).toEqual(["new: outside 2", "a: -", "mine: you 1", "c: -", "theirs: outside 2", ": outside 2"]);
    // While no editor was open. Another kind of line end is no change.
    expect(await who("new\r\na\r\nmine\r\nclosed\r\ntheirs\r\n")).toEqual(["new\r: outside 2", "a\r: -", "mine\r: you 1", "closed\r: after outside 2", "theirs\r: outside 2", ": outside 2"]);

    later(1);
    await add("unsaved", "never in the file");
    await add("restored", "a\nmine\nc\nd"); // gone back: each line is by who wrote it
    expect(await who("a\nmine\nc\nd")).toEqual(["a: -", "mine: you 1", "c: -", "d: -"]);
    later(1);
    await add("you", "a\nmine\nc\nd2");
    expect(await who("a\nmine\nc\nd2")).toEqual(["a: -", "mine: you 1", "c: -", "d2: you 4"]);
  });

  it("doesn't take what the user undid and what they type next for one change", async () => {
    await add("outside", "a\nb\nc\nd");
    await add("outside", "a2\nb2\nc\nd");
    await add("you", "a\nb\nc\nd"); // ⌘Z
    await add("you", "a\nb\nc\nd, mine");
    await add("you", "a\nb\nc\nd, mine too");
    expect(await list()).toHaveLength(4);
    const { lines, changes } = (await call("history_authors", { host: "h", path: "/a.md", text: "a\nb\nc\nd, mine too" })) as Authors;
    expect([lines, changes.map(({ who }) => who)]).toEqual([[-1, -1, -1, 0], ["you"]]);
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
