// Templates with fields for the top of the file. The others are in catalog.test.ts.
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CATALOG } from "../editor/catalog";
import { openDocument } from "../fidelity/document";
import { factsOf } from "../opener/agent-file";
import { DOCUMENT_TEMPLATES, fillTemplate } from "../templates/documents";

Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = vi.fn();
afterEach(cleanup);

const template = (id: string) => DOCUMENT_TEMPLATES.find((one) => one.id === id)!;
const textOf = (id: string) => `${template(id).frontMatter ?? ""}\n${fillTemplate(template(id).markdown)}`.replace(/^\n/, "");
const SKILL = textOf("skill");

describe("templates for agent files", () => {
  it.each(DOCUMENT_TEMPLATES.map(({ id }) => id))("%s can be edited all over", (id) => {
    const opened = openDocument(textOf(id));
    if (!opened.ok) throw new Error(opened.reason);
    expect(opened.frontMatter).toBe(template(id).frontMatter ?? "");
    expect(JSON.stringify(opened.doc.toJSON())).not.toMatch(/"raw(Html|Text)/);
  });

  it("asks for a skill's fields, and says nothing wrong about a Cursor rule", () => {
    expect(factsOf("skill", SKILL, "my-skill").warnings).toEqual([expect.stringMatching(/no name/), expect.stringMatching(/no description/)]);
    const rule = factsOf("cursor", textOf("cursor-rule"), null);
    expect([rule.fields.map(({ value }) => value), rule.warnings]).toEqual([[null, null, "false"], []]);
  });

  it("are in the / menu, but for those that only work at the top of a file", () => {
    const missing = DOCUMENT_TEMPLATES.filter(({ id }) => !CATALOG.some((item) => item.id === `template-${id}`));
    expect(missing.map(({ id }) => id)).toEqual(["skill", "cursor-rule"]);
  });
});

describe("a template with fields", () => {
  async function open(text = "") {
    let [disk, version] = [text, 1];
    let release: (() => void) | null = null;
    const hold = { next: false };
    const write = vi.fn(async ({ content }: { content: string }) => {
      if (hold.next) await new Promise<void>((resolve) => (release = resolve));
      hold.next = false;
      disk = content;
      version += 1;
      return { outcome: "written" as const, sha256: `sha_${version}`, sizeBytes: 1 };
    });
    const read = async ({ path }: { path: string }) => ({ content: disk, contentEncoding: "utf8" as const, sha256: `sha_${version}`, sizeBytes: disk.length, path });
    const sdk = { environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) }, files: { read, write, createPreview: async () => ({ baseUrl: "http://127.0.0.1/preview/abc/" }) } };
    const app = await loadPluginApp(() => import("../app"));
    const view = renderSlot(app.fileOpeners[0]!, { path: "skills/my-skill/SKILL.md", source: { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null }, Original: () => <div>BB PREVIEW</div>, experimental_lineRange: null }, { sdk: sdk as never });
    const { editor } = (await view.findByLabelText("Document")) as HTMLElement & { editor: Editor };
    const choose = (id: string) => fireEvent.click(view.getByText(template(id).label, { selector: "button *" }));
    const undo = () => act(() => void editor.commands.undo());
    const redo = () => act(() => void editor.commands.redo());
    const saves = (expected: string) => waitFor(() => expect([disk, view.queryByText("Unsaved"), view.queryByText("Saving…")]).toEqual([expected, null, null]), { timeout: 4000 });
    const fields = () => view.container.querySelector("details");
    return { view, editor, write, choose, undo, redo, saves, fields, hold, release: () => act(async () => release!()) };
  }

  it("fills the whole file, and says where to fill in the fields", async () => {
    const s = await open();
    s.choose("skill");
    expect(s.fields()!.open).toBe(true);
    expect(s.fields()!.textContent).toMatch(/Fill these in under Source/);
    await s.saves(SKILL);
    expect(s.view.getByRole("button", { name: /^Agent file/ }).textContent).toBe("Agent file ⚠ 2");
    expect(openDocument(SKILL).ok && SKILL.startsWith("---\nname:") && SKILL.includes("\n---\n\n# Skill name\n")).toBe(true);
    s.view.lifecycle.unmount();
  });

  it("comes and goes with ⌘Z and ⇧⌘Z, before a save and after it", async () => {
    const s = await open();
    s.choose("skill");
    s.undo();
    expect(s.fields()).toBeNull();
    s.redo();
    expect(s.fields()).not.toBeNull();
    await s.saves(SKILL);
    s.undo();
    await s.saves("");
    s.redo();
    await s.saves(SKILL);
    s.undo();
    act(() => void s.editor.commands.insertContent("Mine."));
    await s.saves("Mine.\n");
    s.undo();
    s.redo();
    await s.saves("Mine.\n");
    s.view.lifecycle.unmount();
  });

  it("stays gone when ⌘Z comes while it is being written", async () => {
    const s = await open();
    s.hold.next = true;
    s.choose("skill");
    await waitFor(() => expect(s.write).toHaveBeenCalledTimes(1), { timeout: 3000 });
    s.undo();
    await s.release();
    await s.saves("");
    s.view.lifecycle.unmount();
  });

  it("keeps the fields while the text is edited, also when all of it is replaced", async () => {
    const s = await open();
    s.choose("skill");
    await s.saves(SKILL); // what follows is a step of its own for ⌘Z
    act(() => void s.editor.chain().selectAll().insertContent("My own steps.").run());
    await s.saves(`${template("skill").frontMatter}\nMy own steps.\n`);
    s.undo();
    await s.saves(SKILL);
    s.view.lifecycle.unmount();
  });

  it("goes when another template is chosen instead", async () => {
    const s = await open();
    s.choose("skill");
    act(() => void s.editor.commands.clearContent(true));
    s.choose("readme");
    await waitFor(() => expect(s.write).toHaveBeenLastCalledWith(expect.objectContaining({ content: expect.stringMatching(/^# Project name\n\nOne sentence/) })), { timeout: 3000 });
    expect(s.fields()).toBeNull();
    s.view.lifecycle.unmount();
  });

  it("never replaces the user's own fields", async () => {
    const own = "---\nname: my-skill\ndescription: Does it.\n---\n";
    const s = await open(own);
    s.choose("skill");
    expect(s.fields()!.open).toBe(false);
    await waitFor(() => expect(s.write).toHaveBeenCalled(), { timeout: 3000 });
    await s.saves(own + fillTemplate(template("skill").markdown));
    s.undo();
    await s.saves(own);
    s.view.lifecycle.unmount();
  });
});
