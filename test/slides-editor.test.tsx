// A presentation in its window: opened, edited with the tools and the keys, and saved.
import { readFileSync } from "node:fs";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OfficePackage, toBase64 } from "../files/office/package";
import { toText } from "../files/slides/lines";
import { AUTOSAVE_MS } from "../opener/document-session";
import { sound } from "./slides-sound";

afterEach(cleanup);
Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL() {} });
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = () => {};
document.elementFromPoint ??= () => null;
globalThis.CSS ??= { escape: (text: string) => text.replace(/\W/g, "\\$&") } as never;
const RICH = toBase64(readFileSync("test/office/slides-rich.pptx"));

async function open(first = RICH) {
  const disk = { content: first, sha: 1 };
  const read = vi.fn(async () => ({ content: disk.content, contentEncoding: "base64" as const, sha256: `sha_${disk.sha}`, sizeBytes: 1, path: "a.pptx" }));
  const write = vi.fn(async ({ content }: { content: string }) => {
    Object.assign(disk, { content, sha: disk.sha + 1 });
    return { outcome: "written" as const, sha256: `sha_${disk.sha}`, sizeBytes: 1 };
  });
  const app = await loadPluginApp(() => import("../app"));
  const registration = app.fileOpeners.find(({ id }) => id === "files")!;
  const sdk = { environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) }, files: { read, write } };
  const view = renderSlot(registration, { path: "a.pptx", source: { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null }, Original: () => <div>BB PREVIEW</div>, experimental_lineRange: null }, { sdk: sdk as never });
  const list = await view.findByRole("listbox", { name: "Slides" }, { timeout: 5000 });
  const stage = () => view.container.querySelector<HTMLElement>(".bbmd-slide-stage")!;
  const saved = async () => {
    const before = write.mock.calls.length;
    await waitFor(() => expect(write.mock.calls.length).toBeGreaterThan(before), { timeout: AUTOSAVE_MS + 3000 });
    sound(disk.content);
    return disk.content;
  };
  return { view, disk, write, list, stage, saved, slides: () => within(list).getAllByRole("option") };
}
const changed = (before: string, after: string) => {
  const [a, b] = [new OfficePackage(before), new OfficePackage(after)];
  return [...new Set([...a.paths(), ...b.paths()])].filter((path) => !a.has(path) || !b.has(path) || a.text(path) !== b.text(path));
};

describe("a presentation", () => {
  it("opens without writing, and the keys go through the slides", async () => {
    const { view, write, list, slides } = await open();
    expect(slides()).toHaveLength(6);
    expect(view.getByText("Slide 1 of 6")).toBeTruthy();
    fireEvent.keyDown(list, { key: "End" });
    expect(view.getByText("Slide 6 of 6")).toBeTruthy();
    expect(view.getByText("Hidden")).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
  });
  it("moves a shape with the arrows, and saves only its slide", async () => {
    const { list, stage, saved } = await open();
    fireEvent.keyDown(list, { key: "ArrowDown" });
    fireEvent.keyDown(stage(), { key: "Tab" });
    fireEvent.keyDown(stage(), { key: "ArrowRight", shiftKey: true });
    expect(changed(RICH, await saved())).toEqual(["ppt/slides/slide2.xml"]);
  });
  it("copies a look by key and with the brush, each one step to take back", async () => {
    const { view, list, stage, saved, write, disk } = await open();
    fireEvent.keyDown(list, { key: "ArrowDown" });
    fireEvent.keyDown(stage(), { key: "Tab" });
    fireEvent.keyDown(stage(), { key: "ç", code: "KeyC", altKey: true, metaKey: true });
    fireEvent.keyDown(stage(), { key: "Tab" });
    fireEvent.keyDown(stage(), { key: "√", code: "KeyV", altKey: true, metaKey: true });
    expect(changed(RICH, await saved())).toEqual(["ppt/slides/slide2.xml"]);
    fireEvent.keyDown(stage(), { key: "z", metaKey: true });
    await waitFor(() => expect(disk.content).toBe(RICH), { timeout: AUTOSAVE_MS + 3000 });
    const times = write.mock.calls.length;
    fireEvent.click(view.getByRole("button", { name: /^Give this look/ }));
    fireEvent.keyDown(stage(), { key: "Tab" });
    await waitFor(() => expect(write.mock.calls.length).toBeGreaterThan(times), { timeout: AUTOSAVE_MS + 3000 });
    expect(view.getByRole("button", { name: /^Give this look/ }).getAttribute("aria-pressed")).not.toBe("true");
    fireEvent.keyDown(stage(), { key: "m", ctrlKey: true });
    expect(view.getByText("Slide 3 of 7")).toBeTruthy();
  });
  it("types in a shape, and undo gives the file back", async () => {
    const { view, disk, stage, saved } = await open();
    fireEvent.keyDown(stage(), { key: "Tab" });
    fireEvent.keyDown(stage(), { key: "Enter" });
    const text = await view.findByRole("textbox", { name: /^Text of/ }, { timeout: 5000 });
    // It starts with all of the text selected.
    fireEvent.paste(text, { clipboardData: { getData: (type: string) => (type === "text/plain" ? "Next year" : ""), files: [], types: ["text/plain"] } });
    expect(toText(await saved())).toBe(toText(RICH).replace("Quarterly review", "Next year"));
    expect(changed(RICH, disk.content)).toEqual(["ppt/slides/slide1.xml"]);
    fireEvent.keyDown(text, { key: "z", ctrlKey: true });
    expect(await saved()).toBe(RICH);
  });
  it("opens the text of a shape with a double-click, which the browser says was on the stage", async () => {
    const { view, stage } = await open();
    const shape = stage().querySelector("[data-k]")!;
    Object.assign(document, { elementFromPoint: () => shape });
    fireEvent.doubleClick(stage());
    expect(await view.findByRole("textbox", { name: /^Text of/ }, { timeout: 5000 })).toBeTruthy();
    Object.assign(document, { elementFromPoint: () => null });
  });
  it("adds, copies, hides and deletes slides from the list", async () => {
    const { list, slides, saved } = await open();
    fireEvent.keyDown(list, { key: "Enter" });
    expect(slides()).toHaveLength(7);
    fireEvent.keyDown(list, { key: "d", ctrlKey: true });
    expect(slides()).toHaveLength(8);
    fireEvent.keyDown(list, { key: "Delete" });
    fireEvent.keyDown(list, { key: "Delete" });
    expect(slides()).toHaveLength(6);
    await saved();
  });
  it("Delete in a field does not take the shape", async () => {
    const { view, stage, write } = await open();
    fireEvent.keyDown(stage(), { key: "Tab" });
    fireEvent.keyDown(view.getByRole("textbox", { name: "Size of the text" }), { key: "Backspace" });
    fireEvent.click(view.getByRole("button", { name: /^Find and replace/ }));
    fireEvent.keyDown(view.getByRole("textbox", { name: "Find" }), { key: "Delete" });
    expect(stage().textContent).toContain("Quarterly review");
    expect(write).not.toHaveBeenCalled();
  });
  it("finds in the notes, and replaces everywhere", async () => {
    const { view, saved } = await open();
    fireEvent.click(view.getByRole("button", { name: /^Find and replace/ }));
    fireEvent.change(view.getByRole("textbox", { name: "Find" }), { target: { value: "point" } });
    expect(view.getByText("1 of 2")).toBeTruthy();
    expect(view.getByText("Slide 2 of 6")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Replace" }));
    fireEvent.change(view.getByRole("textbox", { name: "Replace with" }), { target: { value: "step" } });
    fireEvent.click(view.getByRole("button", { name: "Replace all" }));
    expect(toText(await saved())).toBe(toText(RICH).replaceAll("point", "step"));
  });
  it("writes the first notes of a slide", async () => {
    const { view, list, saved } = await open();
    fireEvent.keyDown(list, { key: "ArrowDown" });
    fireEvent.change(view.getByRole("textbox", { name: "Speaker notes" }), { target: { value: "H" } });
    expect(toText(await saved())).toContain("Notes: H");
  });
  it("shows what another program wrote, and stays at the slide", async () => {
    const { view, disk, list } = await open();
    fireEvent.keyDown(list, { key: "ArrowDown" });
    const pack = new OfficePackage(RICH);
    pack.set("ppt/slides/slide2.xml", pack.text("ppt/slides/slide2.xml").replace("First point", "From the agent"));
    Object.assign(disk, { content: pack.save(), sha: 9 });
    act(() => void fireEvent.focus(window));
    await waitFor(() => expect(view.container.querySelector(".bbmd-slide-stage")!.textContent).toContain("From the agent"), { timeout: 5000 });
    expect(view.getByText("Slide 2 of 6")).toBeTruthy();
  });
  it("quotes the slide, or what is selected, and asks", async () => {
    const { view, stage, write } = await open();
    fireEvent.click(view.getByRole("button", { name: /^Quote in chat/ }));
    expect(view.inspection.composer.focusCount).toBe(0);
    fireEvent.keyDown(stage(), { key: "Tab" });
    fireEvent.click(view.getByRole("button", { name: /^Ask agent/ }));
    const question = view.getByLabelText("What the agent should do here");
    fireEvent.change(question, { target: { value: "Shorter?" } });
    fireEvent.keyDown(question, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(view.inspection.composer).toMatchObject({ focusCount: 1, submits: [] }));
    expect(view.inspection.composer.text).toBe("a.pptx (slide 1)\n> Quarterly review\n> All teams\n\na.pptx (slide 1, shape “Title 1” (id 2))\n> Quarterly review\n\nShorter?\n\n");
    expect(write).not.toHaveBeenCalled();
  });
});
