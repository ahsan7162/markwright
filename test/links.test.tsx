// Links to files and headings: their names, what is suggested, and which lead nowhere.
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { Links } from "../editor/broken-links";
import { headingsIn, headingsOf, nameIn } from "../editor/headings";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";
import { linksOf, wayTo } from "../opener/links";
import type { ResolvedFile } from "../opener/resolve-file";
import { after, openText } from "./edit";

Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
document.elementFromPoint = () => null;
afterEach(cleanup);

it("names headings as GitHub does, in the editor and in a file", () => {
  const text = "---\ntitle: x\n---\n\n# my_setup\n\n## Setup\n\n## Setup\n\n### What's `new` & **bold**?\n\n## Größe – 1\n\nTitle\n=====\n\n## Own {#mine}\n\n<h2 align=\"center\">In <b>HTML</b></h2>\n\n<a id=\"spot\"></a>\n\n```\n# code\n```\n";
  const ids = ["my_setup", "setup", "setup-1", "whats-new--bold", "größe--1", "title", "own-mine", "mine", "in-html", "spot"];
  expect(headingsIn(text).map(({ id }) => id)).toEqual(ids);
  expect(headingsOf(openText(text).doc).map(({ id }) => id)).toEqual(ids);
});

it("reads the name in an address", () => {
  expect(["a.md", "#", "#top", "#A%20b", "x.md#user-content-y", "#100%"].map(nameIn)).toEqual([null, null, null, "a b", "y", "100%"]);
});

it("finds the way from one folder to a file", () => {
  expect(wayTo("/docs", "docs/a.md")).toBe("a.md");
  expect(wayTo("", "docs/a.md")).toBe("docs/a.md");
  expect(wayTo("/docs/x", "src/docs/a.md")).toBe("../../src/docs/a.md");
  expect(wayTo("/a", "a")).toBe("../a");
});

const FILES: Record<string, string> = { "docs/open.md": "", "docs/guide.md": "# Start here\n", "read me (1).md": "", "src/a.ts": "" };
function project(host = false) {
  const read = vi.fn(async ({ path }: { path: string }) => {
    const name = path.slice(6);
    if (name === "src") throw Object.assign(new Error("Path is a directory"), { code: "EISDIR" });
    if (FILES[name] === undefined) throw Object.assign(new Error("none"), { code: "ENOENT" });
    return { content: FILES[name] };
  });
  const list = vi.fn(async ({ query }: { query: string }) => ({ files: Object.keys(FILES).filter((path) => path.includes(query)).map((path) => ({ path, name: path.split("/").at(-1)! })) }));
  const file = { hostId: "h", absPath: "/repo/docs/open.md", dir: "/repo/docs", rootPath: host ? "/repo/docs" : "/repo", target: { kind: host ? "host" : "workspace" } } as ResolvedFile;
  return { links: linksOf({ files: { read, list } } as never, file), read };
}

it("tells only of links that surely lead nowhere", async () => {
  const good = ["guide.md", "./guide.md#start-here", "guide.md#Start-Here", "guide", "guide.html", "../src", "../src/a.ts#L10", "../read%20me%20(1).md", "/docs/guide.md?x", "https://a.dev/x", "mailto:a@b.c", "../../issues", "{{x}}/y.md", "%E0%A4%A"];
  const bad = ["gone.md", "../gone/a.md", "guide.md#nope", "/gone.md", "gone"];
  const { links, read } = project();
  expect([...(await links.missing([...good, ...bad]))]).toEqual(bad);
  const reads = read.mock.calls.length;
  await links.missing(["gone.md", "guide.md"]);
  expect(read).toHaveBeenCalledTimes(reads); // known for a while
  expect([...(await project(true).links.missing(["gone.md", "/gone.md", "../src/a.ts"]))]).toEqual(["gone.md"]);
});

it("suggests files, and the headings of one", async () => {
  const { links } = project();
  expect(await links.suggest("./guide")).toEqual([{ href: "guide.md", label: "guide.md", hint: "docs" }]);
  expect(await links.suggest("../read")).toEqual([{ href: "../read%20me%20%281%29.md", label: "read me (1).md", hint: "" }]);
  expect(await links.suggest("open")).toEqual([]); // this file
  expect(await links.suggest("guide.md#st")).toEqual([{ href: "guide.md#start-here", label: "Start here", hint: "#start-here" }]);
  expect(await links.suggest("https://guide")).toEqual([]);
});

async function mount(text: string, links: Partial<Links> = {}) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error(opened.reason);
  const writer = createRef<Writer>();
  const view = render(<RichEditor text={text} opened={opened} writer={writer as never} resolveImageSrc={(src) => src} links={{ missing: async () => new Set(), suggest: async () => [], ...links }} onDirty={() => {}} onOpenLink={() => {}} />);
  await act(async () => {});
  const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  const { editor } = dom;
  const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
  const box = () => view.queryByRole("combobox", { name: "Link address" }) as HTMLInputElement | null;
  return {
    view, dom, editor, box, wait,
    broken: () => Array.from(dom.querySelectorAll(".bbmd-broken-link")).map((el) => el.textContent),
    /** As typed at the end of the text. */
    type: (typed: string) => act(() => {
      for (const sign of typed) {
        const { from, to } = editor.state.selection;
        if (!editor.view.someProp("handleTextInput", (handle) => handle(editor.view, from, to, sign, () => editor.state.tr.insertText(sign)))) editor.view.dispatch(editor.state.tr.insertText(sign));
      }
    }),
    fill: async (value: string) => { act(() => void fireEvent.change(box()!, { target: { value } })); await wait(150); },
    key: (key: string) => act(() => void (fireEvent.keyDown(box()!, { key }) && key === "Enter" && fireEvent.submit(box()!.form!))),
    saved: async () => { const { text: now, proven } = await writer.current!.textForSave!(); expect(proven).toBe(true); return now; },
  };
}

it("marks the links that lead nowhere, and follows the text", async () => {
  const { editor, broken, wait } = await mount("# One\n\n[a](#one) [b](#two) [c](gone.md) [d](x.md)\n", { missing: async (hrefs) => new Set(hrefs.filter((href) => href === "gone.md")) });
  await wait(550);
  expect(broken()).toEqual(["b", "c"]);
  act(() => void editor.commands.insertContentAt(after(editor.state.doc, "One"), " more"));
  await wait(550);
  expect(broken()).toEqual(["a", "b", "c"]);
});

it("makes a link of [words](address), and ⌘Z gives back what was typed", async () => {
  const { editor, box, type, fill, saved } = await mount("Go\n");
  editor.commands.focus("end");
  type(" [the plan](");
  await fill("a_(b).md)");
  expect(box()).toBeNull();
  type("!");
  expect(await saved()).toMatch(/^Go \[the plan\]\((?:a_\(b\)\.md|<a_\(b\)\.md>)\)!\n$/);
  act(() => void editor.commands.undo());
  expect(editor.getText()).toBe("Go the plan");
  act(() => void editor.commands.undo());
  expect(editor.getText()).toBe("Go [the plan](");
});

it("leaves what was typed when the box is closed, and code and arrays alone", async () => {
  const { editor, box, type, fill, key } = await mount("Go\n");
  editor.commands.focus("end");
  type(" a[i](");
  expect(box()).toBeNull();
  type(") [x](");
  await fill("y");
  key("Escape");
  expect(box()).toBeNull();
  expect(editor.getText()).toBe("Go a[i]() [x](y");
});

it("offers headings here and files, by the arrows", async () => {
  const { view, editor, box, type, fill, key, wait, saved } = await mount("# Guide me\n\nGo\n", { suggest: async (typed) => [{ href: `docs/${typed}.md`, label: "guide.md", hint: "docs" }] });
  editor.commands.focus("end");
  type(" [x](");
  await wait(150);
  const options = () => within(view.getByRole("listbox", { name: "Files and headings" })).getAllByRole("option");
  expect(options().map((el) => el.textContent)).toEqual(["Guide me#guide-me"]);
  await fill("guide");
  expect(options()).toHaveLength(2);
  key("ArrowUp");
  key("Tab");
  expect(box()!.value).toBe("docs/guide.md");
  await fill("guide");
  key("ArrowDown");
  key("Enter");
  expect(await saved()).toBe("# Guide me\n\nGo [x](#guide-me)\n");
});

it("keeps the marks while the user types, and marks a pasted link that is known to lead nowhere", async () => {
  const m = await mount("Go [there](gone.md) now\n\nEnd\n", { missing: async (hrefs) => new Set(hrefs.filter((href) => href === "gone.md")) });
  await m.wait(600);
  expect(m.broken()).toEqual(["there"]);
  act(() => m.editor.view.dispatch(m.editor.state.tr.insertText("Oh. ", 1)));
  expect(m.broken()).toEqual(["there"]);
  const link = m.editor.schema.marks.link!.create({ href: "gone.md" });
  act(() => m.editor.view.dispatch(m.editor.state.tr.insert(m.editor.state.doc.content.size - 1, m.editor.schema.text(" here", [link]))));
  expect(m.broken()).toEqual(["there", " here"]);
});
