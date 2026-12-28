// Small things that answer the user: a burst for a finished list, names with shortcuts, and notes with an Undo.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { Editor } from "@tiptap/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { blockMenu } from "../editor/block-menu";
import { CATALOG } from "../editor/catalog";
import { ICONS } from "../editor/icons";
import { LinkBubble } from "../editor/menus";
import { wordsAndKeys } from "../editor/Tips";

Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
const calm = { now: false };
beforeEach(() => void vi.stubGlobal("matchMedia", (query: string) => ({ matches: calm.now && query.includes("reduce"), addEventListener() {}, removeEventListener() {} })));
afterEach(() => (cleanup(), vi.unstubAllGlobals(), void (calm.now = false)));

async function open(content: string, settings: object = {}) {
  const app = await loadPluginApp(() => import("../app"));
  const read = async ({ ref }: { ref?: string }) => {
    if (ref) throw new Error("not a git repository");
    return { content, contentEncoding: "utf8", sha256: "s", sizeBytes: 1, path: "/repo/a.md" };
  };
  const sdk = { environments: { get: async () => ({ id: "env_1", hostId: "h", path: "/repo" }) }, files: { read, write: async () => ({ outcome: "written", sha256: "w", sizeBytes: 1 }), createPreview: async () => ({ baseUrl: "http://127.0.0.1/p/" }) } };
  const view = renderSlot(app.fileOpeners[0]!, { path: "a.md", source: { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null }, Original: () => null, experimental_lineRange: null }, { sdk: sdk as never, settings: settings as never });
  const dom = (await view.findByLabelText("Document")) as HTMLElement & { editor: Editor };
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const tick = async (index: number) => {
    fireEvent.click(dom.querySelectorAll<HTMLInputElement>("li input")[index]!);
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  };
  return { view, dom, tick, burst: () => document.querySelectorAll(".bbmd-confetti").length };
}

it("celebrates a finished list once, with what is nested in it", async () => {
  const { view, tick, burst, dom } = await open("- [ ] first\n  - [ ] inner\n- [x] last\n");
  await tick(0);
  expect(burst()).toBe(0);
  await tick(1);
  expect(burst()).toBe(1);
  expect(dom.editor.state.doc.textContent).toBe("firstinnerlast");
  await act(() => new Promise((resolve) => setTimeout(resolve, 1000)));
  expect(burst()).toBe(0);
  await tick(1);
  await tick(1);
  expect(burst()).toBe(0);
  view.lifecycle.unmount();
});

it("doesn't when that is off, or the system asks for less motion", async () => {
  const off = await open("- [ ] one a\n- [x] two\n", { confetti: false });
  await off.tick(0);
  expect(off.burst()).toBe(0);
  off.view.lifecycle.unmount();
  calm.now = true;
  const still = await open("- [ ] one b\n- [x] two\n");
  await still.tick(0);
  expect(still.burst()).toBe(0);
  still.view.lifecycle.unmount();
});

it("shows the name of a button with its shortcut after a moment", async () => {
  expect(["Bold (⌘B)", "Insert table", "Undo (⌘⇧Z)"].map(wordsAndKeys)).toEqual([["Bold", "⌘B"], ["Insert table", null], ["Undo", "⌘⇧Z"]]);
  const { view } = await open("Text\n");
  const tip = () => document.querySelector(".bbmd-tip:not([hidden])")?.textContent ?? null;
  const bold = view.getByRole("button", { name: "Bold (⌘B)" });
  fireEvent.pointerOver(bold);
  expect(tip()).toBeNull();
  await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
  expect(tip()).toMatch(/^Bold.*B/);
  fireEvent.pointerOver(view.getByRole("button", { name: "Insert table" }));
  expect(tip()).toBe("Insert table");
  fireEvent.pointerDown(view.getByRole("button", { name: "Insert table" }));
  expect(tip()).toBeNull();
  view.lifecycle.unmount();
});

it("copies the link of a heading as GitHub names it", async () => {
  const written: string[] = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void written.push(text) } });
  const { view, dom } = await open("# My_setup now!\n\n## Setup\n\nText\n\n## Setup\n");
  const { doc } = dom.editor.state;
  const at = (index: number) => { let pos = 0; for (let i = 0; i < index; i += 1) pos += doc.child(i).nodeSize; return pos; };
  const link = (index: number) => blockMenu(doc, at(index)).find(({ id }) => id === "copy-link");
  expect(link(2)).toBeUndefined();
  for (const index of [0, 1, 3]) link(index)!.run(dom.editor);
  expect(written).toEqual(["#my_setup-now", "#setup", "#setup-1"]);
  delete (navigator as { clipboard?: unknown }).clipboard;
  view.lifecycle.unmount();
});

it("closes the insert menu with the button that opened it", async () => {
  const { view } = await open("Text\n");
  const press = () => fireEvent.click(view.getByRole("button", { name: "Insert" }));
  press();
  expect(view.getByRole("listbox", { name: "Insert block" })).toBeTruthy();
  press();
  expect(view.queryByRole("listbox", { name: "Insert block" })).toBeNull();
  view.lifecycle.unmount();
});

it("greets on an empty page, and goes when there is text", async () => {
  const { view, dom } = await open("");
  expect(view.getByText("Start writing, or press / for blocks")).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: "Markwright says hello" }));
  expect(document.querySelector(".bbmd-wink")).toBeTruthy();
  act(() => dom.editor.view.dispatch(dom.editor.state.tr.insertText("x", 1)));
  expect(view.queryByText("Start writing, or press / for blocks")).toBeNull();
  view.lifecycle.unmount();
});

it("keeps a popover on the page however wide it turns out", () => {
  const wide = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
  const page = vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue({ clientWidth: 589 } as Element);
  const at = (x: number) => {
    const view = render(<LinkBubble anchor={{ x, y: 0 }} href="a.md" onOpen={() => {}} onEdit={() => {}} onRemove={() => {}} />);
    const { left } = (view.container.firstElementChild as HTMLElement).style;
    view.unmount();
    return left;
  };
  expect([40, 500, -20].map(at)).toEqual(["40px", "281px", "8px"]);
  wide.mockRestore();
  page.mockRestore();
});

it("has a picture for every block to insert but the headings, which show their level", () => {
  expect(CATALOG.filter(({ id }) => !(id in ICONS)).map(({ id }) => id)).toEqual(["h1", "h2", "h3", "h4", "h5", "h6"]);
});
