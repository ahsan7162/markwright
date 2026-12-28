// bb's command menu: the commands are for the document the user was in last.
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { Editor } from "@tiptap/core";
import { afterEach, expect, it } from "vitest";

Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
afterEach(cleanup);

type Registered = { id: string; isAvailable(context: never): boolean; run(context: never): void };

async function setup(files: Record<string, string>) {
  const app = await loadPluginApp(() => import("../app"));
  const { commandPaletteActions: commands } = app as unknown as { commandPaletteActions: Registered[] };
  const command = (id: string) => commands.find((one) => one.id === id)!;
  const open = async (path: string) => {
    const read = async ({ ref }: { ref?: string }) => {
      if (ref) throw new Error("not a git repository");
      return { content: files[path]!, contentEncoding: "utf8", sha256: "s", sizeBytes: 1, path: `/repo/${path}` };
    };
    const sdk = { environments: { get: async () => ({ id: "env_1", hostId: "h", path: "/repo" }) }, files: { read, write: async () => ({ outcome: "written", sha256: "w", sizeBytes: 1 }), createPreview: async () => ({ baseUrl: "http://127.0.0.1/p/" }) } };
    const view = renderSlot(app.fileOpeners[0]!, { path, source: { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null }, Original: () => <p>BB PREVIEW</p>, experimental_lineRange: null }, { sdk: sdk as never });
    const panel = within(view.container);
    const { editor } = (await panel.findByLabelText("Document")) as HTMLElement & { editor: Editor };
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    return { view, panel, editor };
  };
  return { open, can: (id: string) => command(id).isAvailable({} as never), run: (id: string) => act(async () => command(id).run({} as never)) };
}
const types = (editor: Editor) => editor.state.doc.children.map((node) => node.type.name);

it("run in the document used last, and are hidden when there is none", async () => {
  const { open, can, run } = await setup({ "a.md": "One\n", "b.md": "Two\n" });
  expect([can("table"), can("source")]).toEqual([false, false]);
  const a = await open("a.md");
  const b = await open("b.md");
  await run("table");
  expect([types(a.editor).includes("table"), types(b.editor).includes("table")]).toEqual([false, true]);
  fireEvent.pointerDown(a.editor.view.dom);
  await run("checklist");
  expect([types(a.editor)[0], types(b.editor).includes("taskList")]).toEqual(["taskList", false]);
  a.view.lifecycle.unmount();
  act(() => void b.editor.commands.focus("end")); // out of the new table
  await run("code");
  expect(types(b.editor)).toContain("codeBlock");
  b.view.lifecycle.unmount();
  expect(can("table")).toBe(false);
});

it("switch to the source and back, where blocks can't be inserted", async () => {
  const { open, can, run } = await setup({ "a.md": "# One\n" });
  const { view, panel } = await open("a.md");
  expect(can("save")).toBe(false);
  await run("outline");
  expect(panel.getByRole("navigation", { name: /outline/i })).toBeTruthy();
  await run("find");
  expect(panel.getByRole("search")).toBeTruthy();
  await run("source");
  expect(panel.getByLabelText("Markdown source")).toBeTruthy();
  expect([can("table"), can("find"), can("source")]).toEqual([false, false, true]);
  await run("source");
  expect(await panel.findByLabelText("Document")).toBeTruthy();
  view.lifecycle.unmount();
});
