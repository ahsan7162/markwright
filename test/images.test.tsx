// Pasted and dropped images: which files are taken, their names, and where they go in the text.
import { act, cleanup, createEvent, fireEvent, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { filesIn, type SaveImages, type SavedImage } from "../editor/images";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import { imageName, saveImage } from "../opener/images";
import type { Writer } from "../opener/document-session";
import type { ResolvedFile } from "../opener/resolve-file";
import { after } from "./edit";

Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
document.elementFromPoint = () => null;
afterEach(cleanup);

const png = (name = "image.png", type = "image/png") => new File(["abc"], name, { type });
const data = (files: File[], { html = "", text = "" } = {}) =>
  ({ files, types: files.length ? ["Files"] : [], items: [], getData: (type: string) => (type === "text/html" ? html : type === "text/plain" ? text : "") }) as unknown as DataTransfer;

it.each([
  ["a screenshot", {}, true],
  ["a file from Finder", { text: "image.png" }, true],
  ["an image from a web page", { html: "<meta charset='utf-8'><img src='https://a.dev/x.png'>", text: "https://a.dev/" }, true],
  ["cells from Excel", { html: "<table><tr><td>1</td></tr></table>", text: "1" }, false],
  ["other text", { text: "words" }, false],
])("takes the picture of %s: %#", (_, more, taken) => {
  expect(filesIn(data([png()], more))).toHaveLength(taken ? 1 : 0);
});

it("gives names that a link can hold", () => {
  const now = new Date(2026, 0, 2, 3, 4, 5);
  const named = (name: string, type = "image/png") => imageName({ name, type }, now).name;
  expect(named("image.png")).toBe("image-2026-01-02-030405.png");
  expect(named("Screenshot 2026-12-28 at 3.45.01\u202fPM.png")).toBe("Screenshot-2026-12-28-at-3.45.01-PM.png");
  expect(named("a (1)#%.PNG", "image/jpeg")).toBe("a-1.jpg");
  expect(named("../.secret.png")).toBe("secret.png");
  expect(named("Größe.png")).toBe("Größe.png");
  expect(named("???.png")).toBe("image-2026-01-02-030405.png");
  expect(imageName(png("My cat.png")).alt).toBe("My cat");
});

describe("saving", () => {
  const file = { hostId: "h", dir: "/repo/docs", rootPath: "/repo" } as ResolvedFile;
  it("never goes over a file that is there", async () => {
    const write = vi.fn(async ({ path }: { path: string }) => ({ outcome: /-3\./.test(path) ? "written" : "conflict" }));
    expect(await saveImage({ files: { write } } as never, file, png("a.b.png"))).toEqual({ src: "assets/a.b-3.png", alt: "a.b" });
    expect(write.mock.calls.map(([{ path }]) => path)).toEqual(["/repo/docs/assets/a.b.png", "/repo/docs/assets/a.b-2.png", "/repo/docs/assets/a.b-3.png"]);
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ content: "YWJj", contentEncoding: "base64", createParents: true, expectedSha256: null, rootPath: "/repo" }));
  });
  it("refuses what a page can't show, and what is too big", async () => {
    await expect(saveImage({} as never, file, png("a.heic", "image/heic"))).rejects.toThrow("only PNG");
    await expect(saveImage({} as never, file, { ...png(), type: "image/png", size: 21 * 1024 * 1024 } as File)).rejects.toThrow("20 MB");
  });
});

async function mount(text: string) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error(opened.reason);
  const writer = createRef<Writer>();
  let finish!: (images: SavedImage[]) => boolean | null;
  const onImages = vi.fn<SaveImages>((_files, insert) => new Promise<void>((done) => (finish = (images) => { const there = images.length ? insert(images) : null; done(); return there; })));
  const view = render(<RichEditor text={text} opened={opened} writer={writer as never} resolveImageSrc={(src) => src} onImages={onImages} onDirty={() => {}} onOpenLink={() => {}} />);
  await act(async () => {});
  const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  const { editor } = dom;
  return {
    view, dom, editor, onImages,
    at: (find: string) => void editor.commands.setTextSelection(after(editor.state.doc, find)),
    paste: (files = [png()], more = {}) => act(() => void fireEvent.paste(dom, { clipboardData: data(files, more) })),
    drop: (pos: number, target: Element = dom) => {
      editor.view.posAtCoords = () => ({ pos, inside: -1 });
      const event = createEvent.drop(target, { dataTransfer: data([png()]) });
      act(() => void fireEvent(target, event));
      return event;
    },
    done: async (...names: string[]) => { let there: boolean | null = null; await act(async () => void (there = finish(names.map((name) => ({ src: `assets/${name}.png`, alt: "" }))))); return there; },
    saved: async () => { const { text: now, proven } = await writer.current!.textForSave!(); expect(proven).toBe(true); return now; },
  };
}

it("shows a note while it saves, keeps what is typed, and is one step for ⌘Z", async () => {
  const { dom, editor, at, paste, done, saved } = await mount("one two\n");
  at("one");
  paste();
  expect(dom.textContent).toContain("Saving image…");
  act(() => void editor.commands.insertContent("!"));
  expect(await done("a", "b")).toBe(true);
  expect(dom.textContent).not.toContain("Saving image…");
  expect(await saved()).toBe("one![](assets/a.png) ![](assets/b.png)! two\n");
  act(() => void editor.commands.undo());
  expect(await saved()).toBe("one! two\n");
});

it("leaves the text alone when saving fails, also what is selected", async () => {
  const { editor, dom, paste, done, saved } = await mount("one two\n");
  editor.commands.setTextSelection({ from: 1, to: 4 });
  paste();
  await done();
  expect(await saved()).toBe("one two\n");
  expect(dom.textContent).toBe("one two");
  paste();
  await done("a");
  expect(await saved()).toBe("![](assets/a.png) two\n");
});

it("goes into a cell, below code, and to a new line between blocks", async () => {
  const { editor, at, paste, drop, done, saved } = await mount("| a |\n|---|\n| cell |\n\n```\ncode\n```\n\nend\n");
  at("cell");
  paste();
  await done("a");
  at("code");
  paste();
  await done("b");
  drop(editor.state.doc.content.size);
  await done("c");
  expect(await saved()).toBe("| a |\n|---|\n| cell![](assets/a.png) |\n\n```\ncode\n```\n\n![](assets/b.png)\n\nend\n\n![](assets/c.png)\n");
});

it("leaves text from Excel, and an image that is moved in the text, to the editor", async () => {
  const { editor, onImages, at, paste, drop } = await mount("one\n");
  at("one");
  paste([png()], { html: "<p>two</p>", text: "two" });
  expect(editor.getText()).toBe("onetwo");
  editor.view.dragging = { slice: editor.state.doc.slice(1, 3), move: true };
  drop(1);
  expect(onImages).not.toHaveBeenCalled();
});

it("never lets the browser open a dropped file", async () => {
  const { view, onImages, drop } = await mount("one\n");
  expect(drop(1, view.getByRole("toolbar", { name: "Formatting" })).defaultPrevented).toBe(true);
  expect(onImages).toHaveBeenCalledTimes(1);
});

it("says so when the document is gone by then", async () => {
  const { view, paste, done } = await mount("one\n");
  paste();
  view.unmount();
  await new Promise((resolve) => setTimeout(resolve, 20)); // Tiptap closes it a moment later
  expect(await done("a")).toBe(false);
});
