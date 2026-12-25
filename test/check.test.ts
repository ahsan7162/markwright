// @vitest-environment node
// `bb markwright check` runs on bb's server, where there is no page.
import { readdirSync, readFileSync } from "node:fs";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { describe, expect, it, vi } from "vitest";
import { keptParts } from "../agents/check";
import { openDocument } from "../fidelity/document";
import plugin from "../server";

const start = async (files: Record<string, string>, hosts = ["host_1"]) => {
  const write = vi.fn();
  const read = vi.fn(async ({ path }: { path: string }) => {
    if (!(path in files)) throw new Error("no such file");
    return files[path] === "\0" ? { content: "Y2Fm6Qo=", contentEncoding: "base64" } : { content: files[path], contentEncoding: "utf8" };
  });
  const host = createFakePluginHost({
    pluginId: "markwright",
    sdk: { threads: { get: async () => ({ environmentId: "env_1" }) }, environments: { get: async () => ({ hostId: "host_9" }) }, hosts: { list: async () => hosts.map((id) => ({ id })) }, files: { read, write } } as never,
  });
  await plugin(host.bb);
  return { read, write, check: (args: string, context: object = { cwd: "/repo/docs", threadId: "t" }) => host.harness.behavior.runCli(["check", ...args.split(" ")], context) };
};
const say = async (text: string) => {
  const { exitCode, stdout } = await (await start({ "/repo/docs/a.md": text })).check("a.md");
  return [exitCode, stdout];
};

describe("bb markwright check", () => {
  it("runs without a page, reads the thread's file, and writes nothing", async () => {
    expect(typeof document).toBe("undefined");
    const { check, read, write } = await start({ "/repo/plan.md": "# Plan\n\n- [ ] one\n" });
    expect(await check("../plan.md")).toMatchObject({ exitCode: 0, stdout: "/repo/plan.md opens for visual editing.\n", stderr: "" });
    expect(read).toHaveBeenCalledWith({ hostId: "host_9", path: "/repo/plan.md" });
    await check("/repo/plan.md --host host_2");
    expect(read).toHaveBeenLastCalledWith({ hostId: "host_2", path: "/repo/plan.md" });
    expect(write).not.toHaveBeenCalled();
    expect((await say(""))[0]).toBe(0);
  });

  it("says why a file opens read-only, with the code it was told by", async () => {
    expect(await say("# Doc\n\n```jsx\n<Demo a={1} />\n```\n\n- see <Chart title='x'\n  data={rows} />\n")).toEqual([
      1,
      "/repo/docs/a.md opens read-only, because this file contains MDX/JSX, at: <Chart title='x' data={\nPut the code in a code block, or write the tag without {…}.\nWithout a change, the user can edit it only as source.\n",
    ]);
    expect((await say("import {\n  Tabs,\n} from '@/components'\n\nText.\n"))[1]).toContain("at: import { Tabs, } from '@/components'\n");
    expect((await say(`export const a = 1\n\n${"x".repeat(2 * 1024 * 1024)}`))[1]).toMatch(/larger than 2 MB\nSplit it into smaller files\./);
    expect(await say("\0")).toEqual([1, "/repo/docs/a.md doesn't open in Markwright: it isn't UTF-8 text.\n"]);
    expect(await say("```jsx\n<Demo a={1} />\n```\n")).toEqual([0, "/repo/docs/a.md opens for visual editing.\n"]);
  });

  const MIXED = [
    "---", "title: x", "---", "", // 1-4
    "# Doc &copy; <kbd>K</kbd> and <kbd>L</kbd>", "", // 5
    "- one", "", "  <div>", "  hi", "  </div>", "", // 7-12
    "- [two][ref] and [^1]", "", // 13
    "[ref]: https://example.com", "", // 15
    "[^1]: Foot.", "", // 17
    "$$", "x", "$$", // 19
  ];
  it.each(["\n", "\r\n"])("lists what can't be edited there, on its line in the file (%j)", async (end) => {
    expect(await say(MIXED.join(end) + end)).toEqual([
      0,
      [
        "/repo/docs/a.md opens for visual editing.",
        "These parts show as source, and a save keeps them as they are. Fine to leave, unless the user has to edit them:",
        "- front matter: line 1",
        "- raw HTML: lines 5, 9",
        "- links by name ([text][name] and [name]: url; write [text](url) instead): lines 13, 15",
        "- footnotes: lines 13, 17",
        "- math blocks: line 19",
        "",
      ].join("\n"),
    ]);
  });

  it("keeps a long list short", async () => {
    expect((await say("a <b>x</b>\n\n".repeat(25)))[1]).toMatch(/raw HTML: lines 1, 3, .*, 39 and 5 more\n$/);
  });

  it("gives lines that have that part, in every sample file", () => {
    const has: [RegExp, RegExp][] = [[/HTML/, /</], [/by name/, /\[/], [/footnotes/, /\[\^/], [/math/, /\$\$/], [/front/, /^---/]];
    let lines = 0;
    for (const name of readdirSync("test/corpus").filter((file) => file.endsWith(".md"))) {
      const text = readFileSync(`test/corpus/${name}`, "utf8");
      const opened = openDocument(text);
      if (!opened.ok) continue;
      for (const [part, at] of keptParts(opened)) {
        for (const line of at) {
          lines += 1;
          expect([name, part, text.split(/\r\n?|\n/)[line - 1]]).toEqual([name, part, expect.stringMatching(has.find(([kind]) => kind.test(part))?.[1] ?? /\S/)]);
        }
      }
    }
    expect(lines).toBeGreaterThan(10);
  });

  it("fails clearly when it can't check", async () => {
    const { check } = await start({}, ["host_1", "host_2"]);
    for (const [args, message, context] of [
      ["none.md", /Can't read \/repo\/docs\/none\.md: no such file/],
      ["a.txt", /only \.md, \.markdown and \.mdc/],
      ["a.md", /Pass the full path/, {}],
      ["/repo/a.md", /Which machine[\s\S]*--host/, {}],
    ] as const) {
      const { exitCode, stdout, stderr } = await check(args, context as object | undefined);
      expect([exitCode, stdout, stderr]).toEqual([1, "", expect.stringMatching(message)]);
    }
  });
});
