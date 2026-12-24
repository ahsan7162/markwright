// "@" in the chat box attaches a document's text.
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { describe, expect, it, vi } from "vitest";
import { MAX_ATTACHED } from "../mentions/provider";
import plugin from "../server";

const LIST = ["README.md", "docs/plan.md", "docs/plan.markdown", "docs/PLAN 2.MD", "docs/plan.mdx", "src/plan.ts"];
const file = (path: string) => ({ path, name: path.split("/").at(-1)! });

const start = async (disk: Record<string, string> = {}) => {
  const fileContent = vi.fn(async ({ path }: { path: string }) => {
    if (!(path in disk)) throw new Error(`Path does not exist: ${path}`);
    return { content: disk[path]!, contentEncoding: disk[path] === "\0" ? "base64" : "utf8" };
  });
  const files = vi.fn(async (_: object) => ({ files: LIST.map(file), truncated: false }));
  const storageFiles = vi.fn(async (_: object) => ({ files: [file("notes/idea.md")], truncated: false }));
  const read = vi.fn(async ({ path }: { path: string }) => ({ content: disk[path], contentEncoding: "utf8" }));
  const host = createFakePluginHost({
    pluginId: "markwright",
    sdk: {
      threads: { get: async () => ({ projectId: "proj_1", environmentId: "env_1" }), storageFiles, storageLocation: async () => ({ hostId: "host_1", storageRootPath: "/bb/t" }) },
      projects: { files, fileContent },
      files: { read },
    } as never,
  });
  await plugin(host.bb);
  const [provider] = host.harness.inspection.registrations.mentionProviders;
  const search = async (query: string, where: object = { projectId: null, threadId: "t" }) => provider!.search({ trigger: "@", query, projectId: null, threadId: null, ...where });
  return { disk, files, storageFiles, fileContent, read, search, resolve: async (id: string) => (await provider!.resolve(id)).context };
};

describe("attaching a document with @", () => {
  it("offers the Markdown files of the thread's own folder and storage", async () => {
    const s = await start();
    const rows = await s.search("plan");
    expect(rows.map(({ title, subtitle }) => [title, subtitle])).toEqual([["README.md", undefined], ["plan.md", "docs"], ["plan.markdown", "docs"], ["PLAN 2.MD", "docs"], ["idea.md", "Thread storage/notes"]]);
    expect(s.files).toHaveBeenCalledWith({ projectId: "proj_1", environmentId: "env_1", query: "plan.md", limit: "50" });
    for (const [typed, query] of [["", ".md"], ["plan.", "plan.md"], ["plan.m", "plan.md"], ["plan.md", "plan.md"], ["plan.mark", "plan.md"], ["my plan", "myplan.md"], ["v1.2", "v1.2.md"]]) {
      await s.search(typed!);
      expect(s.files.mock.lastCall![0]).toMatchObject({ query });
    }
  });

  it("works before there is a thread, and when one place can't be searched", async () => {
    const s = await start();
    expect(await s.search("plan", { projectId: "proj_2" })).toHaveLength(4);
    expect(s.files).toHaveBeenLastCalledWith({ projectId: "proj_2", query: "plan.md", limit: "50" });
    expect(await s.search("plan", {})).toEqual([]);
    s.files.mockRejectedValueOnce(new Error("offline"));
    expect((await s.search("plan")).map(({ title }) => title)).toEqual(["idea.md"]);
  });

  it("doesn't let a slow place hide the other", async () => {
    vi.useFakeTimers();
    try {
      const s = await start();
      s.files.mockReturnValueOnce(new Promise(() => {}));
      const rows = s.search("plan");
      await vi.advanceTimersByTimeAsync(1900); // bb waits 2 s
      expect(await Promise.race([rows, "nothing yet"])).toMatchObject([{ title: "idea.md" }]);
      expect(await s.search("plan")).toHaveLength(5);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives the agent the text as it is when the message is sent, also after a restart", async () => {
    const [before, after] = [await start({ "docs/PLAN 2.MD": "old" }), await start({ "docs/PLAN 2.MD": "# New\n\n````md\n```js\n```\n````", "/bb/t/notes/idea.md": "Idea.\n" })];
    const rows = await before.search("plan");
    const context = await after.resolve(rows[3]!.id);
    expect(context).toContain("docs/PLAN 2.MD");
    expect(context.endsWith("\n\n`````markdown\n# New\n\n````md\n```js\n```\n````\n`````")).toBe(true);
    expect(after.fileContent).toHaveBeenCalledWith({ projectId: "proj_1", environmentId: "env_1", path: "docs/PLAN 2.MD" });
    expect(await after.resolve(rows[4]!.id)).toContain("/bb/t/notes/idea.md. This is");
    expect(after.read).toHaveBeenCalledWith({ hostId: "host_1", path: "/bb/t/notes/idea.md", rootPath: "/bb/t" });
  });

  it("cuts a very long document at the end of a line, and says so", async () => {
    const line = `${"x".repeat(98)}\n`;
    const s = await start({ "long.md": line.repeat(2000), "one-line.md": "y".repeat(MAX_ATTACHED + 5) });
    const context = await s.resolve("project=p&path=long.md");
    const kept = context.match(/^x+$/gm)!;
    expect(kept).toEqual(kept.map(() => "x".repeat(98)));
    expect(context).toContain(`${99 * 2000 - 99 * kept.length} of 198000 characters are missing. Read long.md for the rest.`);
    expect(await s.resolve("project=p&path=one-line.md")).toContain("5 of 100005 characters are missing");
  });

  it("says what is wrong instead of sending, and reads nothing but Markdown inside the folder", async () => {
    const s = await start({ "bad.md": "\0" });
    await expect(s.resolve("project=p&path=gone.md")).rejects.toThrow("Can't attach gone.md: Path does not exist: gone.md. Remove it from the message, or pick it again.");
    await expect(s.resolve("project=p&path=bad.md")).rejects.toThrow("isn't UTF-8 text");
    s.fileContent.mockClear();
    for (const id of ["", "project=p&path=.env", "project=p&path=/etc/x.md", "project=p&path=a/../../x.md", "thread=t&path=../x.md", "thread=t&path=/etc/x.md"]) await expect(s.resolve(id)).rejects.toThrow("Can't attach");
    expect(s.fileContent).not.toHaveBeenCalled();
    expect(s.read).not.toHaveBeenCalled();
  });
});
