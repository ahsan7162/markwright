// A Word file in its window: opened, edited, saved, and changed by another program.
import { readFileSync } from "node:fs";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { Editor } from "@tiptap/core";
import { undo } from "@tiptap/pm/history";
import { TextSelection } from "@tiptap/pm/state";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toText } from "../files/document/text";
import { OfficePackage, toBase64 } from "../files/office/package";
import { AUTOSAVE_MS } from "../opener/document-session";

afterEach(cleanup);
Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL() {} });
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = () => {};
const RICH = toBase64(readFileSync("test/office/word-rich.docx"));

async function open(first: string) {
  const disk = { content: first, sha: 1 };
  const read = vi.fn(async () => ({ content: disk.content, contentEncoding: "base64" as const, sha256: `sha_${disk.sha}`, sizeBytes: 1, path: "a.docx" }));
  const write = vi.fn(async ({ content }: { content: string }) => {
    Object.assign(disk, { content, sha: disk.sha + 1 });
    return { outcome: "written" as const, sha256: `sha_${disk.sha}`, sizeBytes: 1 };
  });
  const app = await loadPluginApp(() => import("../app"));
  const registration = app.fileOpeners.find(({ id }) => id === "files")!;
  const sdk = { environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) }, files: { read, write } };
  const view = renderSlot(registration, { path: "a.docx", source: { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null }, Original: () => <div>BB PREVIEW</div>, experimental_lineRange: null }, { sdk: sdk as never });
  return { view, disk, write };
}
const editorIn = (page: HTMLElement) => (page as HTMLElement & { editor: Editor }).editor;

describe("a Word file", () => {
  it("opens, and saves only what was typed", async () => {
    const { view, disk, write } = await open(RICH);
    const page = await view.findByRole("textbox", { name: "Document" }, { timeout: 5000 });
    expect(await view.findByText("86 words")).toBeTruthy();
    expect(view.getByRole("combobox", { name: "Style of the paragraph" })).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
    const editor = editorIn(page);
    act(() => void editor.view.dispatch(editor.state.tr.insertText("My ", editor.state.selection.from)));
    await waitFor(() => expect(write).toHaveBeenCalled(), { timeout: AUTOSAVE_MS + 3000 });
    expect(toText(disk.content)).toBe(toText(RICH).replace("Rich document", "My Rich document"));
    const [before, after] = [new OfficePackage(RICH), new OfficePackage(disk.content)];
    expect(before.paths().filter((path) => before.text(path) !== after.text(path))).toEqual(["word/document.xml"]);
  });
  it("begins a list from what is typed, and takes that back", async () => {
    const { view } = await open(RICH);
    const page = await view.findByRole("textbox", { name: "Document" });
    const { view: own } = editorIn(page);
    const type = (text: string) => act(() => {
      for (const one of text) {
        const { from, to } = own.state.selection;
        if (!own.someProp("handleTextInput", (handle) => handle(own, from, to, one, () => own.state.tr.insertText(one)))) own.dispatch(own.state.tr.insertText(one));
      }
    });
    act(() => void own.dispatch(own.state.tr.split(own.state.selection.from)));
    act(() => void own.dispatch(own.state.tr.setSelection(TextSelection.near(own.state.doc.resolve(own.state.selection.from - 1), -1))));
    const block = () => own.state.selection.$from.parent;
    type("1. ");
    expect([block().textContent, Boolean(block().attrs.num)]).toEqual(["", true]);
    act(() => void undo(own.state, own.dispatch));
    expect([block().textContent, Boolean(block().attrs.num)]).toEqual(["1. ", false]);
    act(() => void own.dispatch(own.state.tr.delete(own.state.selection.$from.start(), own.state.selection.from)));
    type("- - ");
    expect([block().textContent, Boolean(block().attrs.num)]).toEqual(["- ", true]);
  });
  it("makes headings and links of what is typed, each a step to take back", async () => {
    const { view } = await open(RICH);
    const page = await view.findByRole("textbox", { name: "Document" });
    const { view: own } = editorIn(page);
    const type = (text: string) => act(() => {
      for (const one of text) {
        const { from, to } = own.state.selection;
        if (!own.someProp("handleTextInput", (handle) => handle(own, from, to, one, () => own.state.tr.insertText(one)))) own.dispatch(own.state.tr.insertText(one));
      }
    });
    act(() => void own.dispatch(own.state.tr.split(own.state.selection.from)));
    act(() => void own.dispatch(own.state.tr.setSelection(TextSelection.near(own.state.doc.resolve(own.state.selection.from - 1), -1))));
    const block = () => own.state.selection.$from.parent;
    const links = () => {
      const found: string[] = [];
      own.state.doc.nodesBetween(0, own.state.selection.to, (node) => void node.marks.forEach(({ type, attrs }) => type.name === "link" && found.push(`${node.text} ${attrs.href}`)));
      return found;
    };
    type("## See (www.example.com/a), or e.g. this ");
    expect(block().attrs.style).toBe("Heading2");
    expect(links()).toEqual(["www.example.com/a https://www.example.com/a"]);
    type("me@example.com");
    fireEvent.keyDown(page, { key: "Enter" });
    expect(links()).toEqual(["www.example.com/a https://www.example.com/a", "me@example.com mailto:me@example.com"]);
    type("next");
    expect(block().firstChild!.marks.filter(({ type }) => type.name === "link")).toEqual([]);
    act(() => void undo(own.state, own.dispatch));
    act(() => void undo(own.state, own.dispatch));
    expect(links()).toHaveLength(1);
  });
  it("shows its comments and settles its changes", async () => {
    const { view } = await open(RICH);
    const page = await view.findByRole("textbox", { name: "Document" });
    fireEvent.click(view.getByRole("button", { name: "Comments and changes" }));
    expect(await view.findByText("Please explain.")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Reject all" }));
    expect(page.textContent).not.toContain("A whole new paragraph.");
    await waitFor(() => expect(view.queryByRole("button", { name: "Reject all" })).toBeNull());
  });
  it("shows what another program wrote", async () => {
    const { view, disk } = await open(RICH);
    const page = await view.findByRole("textbox", { name: "Document" });
    const pack = new OfficePackage(RICH);
    pack.set("word/document.xml", pack.text("word/document.xml").replace("The end.", "The end, by an agent."));
    Object.assign(disk, { content: pack.save(), sha: 9 });
    fireEvent.focus(window);
    await waitFor(() => expect(view.getByRole("textbox", { name: "Document" }).textContent).toContain("The end, by an agent."), { timeout: 5000 });
    expect(page.isConnected).toBe(false);
  });
  it("that is damaged says so", async () => {
    const { view } = await open(btoa("PK nothing"));
    expect(await view.findByText(/can't be opened|Couldn't|couldn't|damaged/i)).toBeTruthy();
  });
});
