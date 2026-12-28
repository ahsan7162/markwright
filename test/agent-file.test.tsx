// Files that steer agents: what is said about them, and the files they import.
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { agentFileAt, factsOf, fieldsOf, importedFile, importsOf } from "../opener/agent-file";
import { fileAt, type ResolvedFile } from "../opener/resolve-file";

Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = vi.fn();
afterEach(cleanup);

const lines = (count: number) => "A rule.\n".repeat(count);

describe("what is said about a file for agents", () => {
  it("goes by the exact name", () => {
    const names = ["/a/CLAUDE.md", "/a/CLAUDE.local.md", "/a/AGENTS.md", "/a/SKILL.md", "/a/.cursor/rules/x.mdc", "/a/docs/agents.md", "/a/MY-CLAUDE.md", "/a/README.md"];
    expect(names.map(agentFileAt)).toEqual(["claude", "claude", "agents", "skill", "cursor", null, null, null]);
  });

  it("reads fields the way they are written", () => {
    const text = "---\nname: 'my-skill' # the folder\n# a comment\ndescription: >-\n  Does this\n  and that.\nglobs: *.ts,*.tsx\ntools:\n- Read\n- Write\nmetadata:\n  name: other\nurl: a#b\nempty:\n---\n";
    expect(Object.fromEntries(fieldsOf(text))).toEqual({ name: "my-skill", description: "Does this and that.", globs: "*.ts,*.tsx", tools: "- Read - Write", metadata: "name: other", url: "a#b", empty: "" });
  });

  it("keeps # in a block of text, where it starts no comment", () => {
    expect(Object.fromEntries(fieldsOf("---\ndescription: |\n  # Title\n  For PR #12 and more.\nname: >- # not text\n  a #1\n---\n"))).toEqual({ description: "# Title For PR #12 and more.", name: "a #1" });
  });

  it("warns about a CLAUDE.md of more than 200 lines", () => {
    expect(factsOf("claude", lines(200), "a").warnings).toEqual([]);
    expect(factsOf("claude", lines(201), "a").warnings).toEqual([expect.stringMatching(/^201 lines\. Anthropic advises fewer than 200/)]);
    expect(factsOf("agents", lines(900), "a").warnings).toEqual([]);
  });

  const skill = (fields: string) => factsOf("skill", `---\n${fields}\n---\n\n# Skill\n`, "my-skill").warnings;
  it.each([
    ["nothing wrong", "name: my-skill\ndescription: Does it.", []],
    ["no name, and an empty description", "description:", [/no name/, /no description/]],
    ["only a name further in", "metadata:\n  name: my-skill\ndescription: Does it.", [/no name/]],
    ["letters it can't have", "name: My_Skill\ndescription: Does it.", [/lowercase/]],
    ["another folder", "name: your-skill\ndescription: Does it.", [/“my-skill”/]],
    ["a long description", `name: my-skill\ndescription: |\n  ${"x".repeat(1025)}`, [/1,025 characters/]],
  ])("a skill with %s", (_, fields, expected) => expect(skill(fields)).toEqual(expected.map((part) => expect.stringMatching(part))));

  it("doesn't compare a skill's name with a folder that says nothing", () => {
    expect(factsOf("skill", "---\nname: my-skill\ndescription: Does it.\n---\n", null).warnings).toEqual([]);
    expect(factsOf("skill", "# No fields\n", null).warnings).toHaveLength(2);
  });

  it.each([
    ["alwaysApply: true\nglobs: *.ts", /always/],
    ["alwaysApply: false\nglobs: *.ts\ndescription: x", /match globs/],
    ["description: x\nglobs:\nalwaysApply: false", /description fits/],
    ["alwaysApply: false", /only when you mention it/],
  ])("says when Cursor applies a rule: %s", (fields, expected) => {
    const facts = factsOf("cursor", `---\n${fields}\n---\nA rule.\n`, "rules");
    expect([facts.fields.map(({ name }) => name), facts.notes, facts.warnings]).toEqual([["description", "globs", "alwaysApply"], [expect.stringMatching(expected)], []]);
  });
});

describe("imports", () => {
  it("takes paths, not people, teams, packages, code or comments", () => {
    const text = [
      "---\nowner: @front.md\n---\n@AGENTS.md",
      "See @docs/my_guide.md, **@./a.ts** and (not this: me@b.md) @Design\\ Docs/api.md.",
      "- @~/.claude/me.md\n- @../up.txt\n- @/etc/rules.md\n- @/components/x.ts",
      "@acme/team @gcs_oncall @types/node @./folder @Count(list), `@code.md`",
      "````\n```\n@fenced.md\n```\n````",
      "<!-- @comment.md -->",
      "| a |\n|---|\n| @cell.md |",
    ].join("\n\n");
    expect(importsOf(text)).toEqual(["AGENTS.md", "docs/my_guide.md", "./a.ts", "Design\\ Docs/api.md", "~/.claude/me.md", "../up.txt", "/etc/rules.md", "/components/x.ts", "cell.md"]);
  });

  it("takes two from the home folder in one paragraph", () => {
    expect(importsOf("@~/.claude/a.md\n@~/.claude/b.md\n\nIn @~/c.md and @~/d.md.\n")).toEqual(["~/.claude/a.md", "~/.claude/b.md", "~/c.md", "~/d.md"]);
  });

  it("finds the file from the folder of the one that imports it", () => {
    const repo: ResolvedFile = { hostId: "h", absPath: "/Users/me/repo/app/CLAUDE.md", rootPath: "/Users/me/repo", dir: "/Users/me/repo/app", target: { kind: "workspace", environmentId: "e", path: "app/CLAUDE.md" } };
    const to = (file: ResolvedFile, path: string) => importedFile(file, path)?.target;
    expect(to(repo, "docs/a.md")).toEqual({ kind: "workspace", environmentId: "e", path: "app/docs/a.md" });
    expect(to(repo, "../My\\ docs/a.md")).toEqual({ kind: "workspace", environmentId: "e", path: "My docs/a.md" });
    expect(to(repo, "../../other/a.md")).toEqual({ kind: "host", hostId: "h", path: "/Users/me/other/a.md" });
    expect(to(repo, "~/.claude/a.md")).toEqual({ kind: "host", hostId: "h", path: "/Users/me/.claude/a.md" });
    expect(to(repo, "../../../../../a.md")).toBeUndefined();
    const own: ResolvedFile = { ...repo, absPath: "/srv/CLAUDE.md", rootPath: "/srv", dir: "/srv", target: { kind: "host", hostId: "h", path: "/srv/CLAUDE.md" } };
    expect([to(own, "a.md"), to(own, "~/a.md")]).toEqual([{ kind: "host", hostId: "h", path: "/srv/a.md" }, undefined]);
    expect(fileAt(repo, "rules/x.mdc").absPath).toBe("/Users/me/repo/rules/x.mdc");
  });
});

describe("a file for agents in the opener", () => {
  async function open(path: string, files: Record<string, string>, root = "/repo") {
    const write = vi.fn(async () => ({ outcome: "written" as const, sha256: "sha_2", sizeBytes: 1 }));
    const read = vi.fn(async (args: { path: string }) => {
      if (args.path === "/repo/closed.md") throw Object.assign(new Error("EACCES"), { code: "EACCES" });
      const content = files[args.path];
      if (content === undefined) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return { content, contentEncoding: "utf8" as const, sha256: "sha_1", sizeBytes: content.length, path: args.path };
    });
    const sdk = { environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: root }) }, files: { read, write, createPreview: async () => ({ baseUrl: "http://127.0.0.1/preview/abc/" }) } };
    const app = await loadPluginApp(() => import("../app"));
    const view = renderSlot(app.fileOpeners[0]!, { path, source: { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null }, Original: () => <div>BB PREVIEW</div>, experimental_lineRange: null }, { sdk: sdk as never });
    const document = await view.findByLabelText("Document");
    const marks = (missing = false) => Array.from(document.querySelectorAll(missing ? ".bbmd-import-missing" : ".bbmd-import"), (mark) => mark.textContent);
    return { view, document: document as HTMLElement & { editor: Editor }, write, read, marks, button: () => view.queryByRole("button", { name: /^Agent file/ }) };
  }

  it("shows what is wrong, opens what is there, and never writes", async () => {
    const files: Record<string, string> = { "/repo/CLAUDE.md": `@AGENTS.md and @docs/gone.md, by @acme/team.\n\n@closed.md @/lib/x.ts\n\n${"A rule.\n\n".repeat(110)}`, "/repo/AGENTS.md": "Rules.\n" };
    const { view, document, write, marks, button } = await open("CLAUDE.md", files);
    await waitFor(() => expect([marks(), marks(true)]).toEqual([["@AGENTS.md"], ["@docs/gone.md"]]));
    expect(button()!.textContent).toBe("Agent file ⚠ 2");

    fireEvent.click(button()!);
    const panel = view.getByRole("region", { name: "Agent file" });
    expect(panel.textContent).toMatch(/22\d lines\. Anthropic advises.*@AGENTS\.md.*@docs\/gone\.md There is no such file/);
    const opened = () => view.inspection.navigateCalls.filter(({ method }) => method === "experimental_openFilePreview");
    fireEvent.click(view.getByRole("button", { name: "@AGENTS.md" }));
    expect(opened()).toHaveLength(1);
    expect(JSON.stringify(opened())).toContain(JSON.stringify({ kind: "workspace", environmentId: "env_1", path: "AGENTS.md" }));

    files["/repo/docs/gone.md"] = "Here now.\n"; // an agent wrote it
    fireEvent.pointerEnter(panel.parentElement!);
    await waitFor(() => expect(button()!.textContent).toBe("Agent file ⚠ 1"));
    await waitFor(() => expect(marks()).toEqual(["@AGENTS.md", "@docs/gone.md"]));

    // In the text: only with ⌘, as any link.
    const click = (keys: object) => {
      let done = false;
      const { view: editor } = document.editor;
      editor.someProp("handleClick", (handle) => void (done ||= !!handle(editor, 3, new MouseEvent("click", keys))));
      return done;
    };
    expect([click({}), opened().length, click({ metaKey: true }), opened().length]).toEqual([false, 1, true, 2]);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(write).not.toHaveBeenCalled();
    expect(view.getByText("Saved")).toBeTruthy();
    view.lifecycle.unmount();
  });

  it("follows the text once it is saved", async () => {
    const { view, document, write, marks } = await open("CLAUDE.md", { "/repo/CLAUDE.md": "Rules.\n\nMore.\n", "/repo/AGENTS.md": "Rules.\n" });
    act(() => void document.editor.view.dispatch(document.editor.state.tr.insertText(" @AGENTS.md", 7)));
    await waitFor(() => expect(marks()).toEqual(["@AGENTS.md"]), { timeout: 3000 });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ content: "Rules. @AGENTS.md\n\nMore.\n" }));
    act(() => void document.editor.view.dispatch(document.editor.state.tr.insertText("x", 9)));
    expect(marks()).toEqual([]);
    view.lifecycle.unmount();
  });

  it("keeps two imports from the home folder as they are", async () => {
    const text = "@~/a.md\n@~/b.md\n\nIn @~/a.md and @~/b.md.\n";
    const { view, document, write, marks } = await open("CLAUDE.md", { "/home/me/repo/CLAUDE.md": text, "/home/me/a.md": "A.\n", "/home/me/b.md": "B.\n" }, "/home/me/repo");
    await waitFor(() => expect(marks()).toEqual(["@~/a.md", "@~/b.md", "@~/a.md", "@~/b.md"]));
    const { state } = document.editor;
    act(() => void document.editor.view.dispatch(state.tr.insertText(" Now.", state.doc.content.size - 1).insertText("See ", 1)));
    await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ content: `See ${text.trimEnd()} Now.\n` })), { timeout: 3000 });
    view.lifecycle.unmount();
  });

  /** Without the read of the last commit, which is of the same file. */
  const onDisk = (read: { mock: { calls: unknown[][] } }) => read.mock.calls.filter(([args]) => !(args as { ref?: string }).ref).length;

  it("opens a Cursor rule, and reads no other file for one or for a README", async () => {
    const rule = await open(".cursor/rules/style.mdc", { "/repo/.cursor/rules/style.mdc": "---\nglobs: *.ts\nalwaysApply: false\n---\n\nAs in @docs/a.md.\n" });
    expect([rule.button()!.textContent, onDisk(rule.read), rule.marks(true)]).toEqual(["Agent file ✓", 1, []]);
    fireEvent.click(rule.button()!);
    expect(rule.view.getByRole("region", { name: "Agent file" }).textContent).toMatch(/Cursor rule.*description not set.*globs \*\.ts.*match globs/);
    rule.view.lifecycle.unmount();
    cleanup();
    const readme = await open("README.md", { "/repo/README.md": "See @docs/a.md.\n" });
    expect([readme.button(), onDisk(readme.read)]).toEqual([null, 1]);
    readme.view.lifecycle.unmount();
  });
});
