// The components of an MDX file: which tags belong together, and that one doesn't stay behind.
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { calloutOf, componentPairs, Components, tagsIn } from "../editor/components";
import { createExtensions } from "../editor/extensions";
import { readTag } from "../editor/mdx";
import { openFile } from "../fidelity/document";

let editor: Editor;
afterEach(() => editor?.destroy());
function open(text: string) {
  const opened = openFile(text, "a.mdx");
  if (!opened.ok) throw new Error(opened.reason);
  editor = new Editor({ element: document.createElement("div"), extensions: [...createExtensions({ mdx: true }), Components], content: opened.doc.toJSON() });
  return editor;
}
const raws = () => editor.state.doc.children.map((node) => node.attrs.raw ?? node.textContent);
const remove = (index: number) => {
  let at = 0;
  for (let i = 0; i < index; i += 1) at += editor.state.doc.child(i).nodeSize;
  editor.view.dispatch(editor.state.tr.delete(at, at + editor.state.doc.child(index).nodeSize));
};
const pairs = () => componentPairs(editor.state).map(({ tag, open, close }) => [tag.name, open, close, editor.state.doc.nodeAt(close)?.attrs.raw]);
const shown = () => Array.from(editor.view.dom.children).map((block) => `${block.classList.contains("bbmd-inside") ? (block as HTMLElement).style.getPropertyValue("--bbmd-depth") : 0} ${block.textContent}`);

describe("components", () => {
  it("are shown as what they are, with what is in them", () => {
    open('<Steps>\n<Step title="One" big={2}>\n\ntext\n\n</Step>\n</Steps>\n\n<Cards>\n  <Card title="A" href="/a" />\n</Cards>\n\n<Lost>\n');
    expect(shown()).toEqual(["0 ≡Steps", "1 StepOnebig: {2}", "2 text", "1 end of Step", "0 end of Steps", "0 ▭Cards▭CardAhref: /a", "0 ◇Lost"]);
    expect(editor.view.dom.querySelectorAll(".bbmd-tag-single")).toHaveLength(1);
    expect(editor.view.dom.querySelector(".bbmd-tag-single")!.textContent).toBe("◇Lost");
  });

  it("follow what is typed", () => {
    open("Text\n\n<A>\n\nin\n\n</A>\n");
    const before = pairs();
    editor.view.dispatch(editor.state.tr.insertText("more ", 1));
    expect(pairs()).toEqual(before.map(([name, a, b, raw]) => [name, (a as number) + 5, (b as number) + 5, raw]));
    expect(pairs()[0]![3]).toBe("</A>");
  });

  it("lose both tags at once, and get both back", () => {
    open("<A>\n\n<B>\n\nin\n\n</B>\n\n</A>\n");
    remove(1);
    expect(raws()).toEqual(["<A>", "in", "</A>"]);
    remove(2);
    expect(raws()).toEqual(["in"]);
    editor.commands.undo();
    expect(raws().length).toBeGreaterThan(1);
    expect(editor.view.dom.querySelectorAll(".bbmd-tag-single")).toHaveLength(0);
  });

  it("don't lose a tag that was alone before", () => {
    open("<A>\n\nin\n\ntwo\n");
    remove(1);
    expect(raws()).toEqual(["<A>", "two"]);
  });

  it("copy as they are", () => {
    open('<Note a="1">\n\nin\n\n</Note>\n');
    const html = editor.view.dom.innerHTML;
    editor.commands.setContent(html);
    expect(raws().slice(0, 3)).toEqual(['<Note a="1">', "in", "</Note>"]);
  });

  it("load a picture only from an address the app gives", () => {
    editor = new Editor({ element: document.createElement("div"), extensions: createExtensions({ mdx: true, resolveImageSrc: (src) => `/safe${src}` }), content: { type: "doc", content: [{ type: "rawTextBlock", attrs: { kind: "tag", raw: '<Image src="/a.png" alt="x" />' } }] } });
    expect(editor.view.dom.querySelector("img")!.getAttribute("src")).toBe("/safe/a.png");
  });
});

it.each([["<Note>", "note"], ["<Callout type='error'>", "caution"], ["<Admonition type='odd'>", "note"], ["<Card>", null], ["<constructor>", null]])("%s is a callout: %s", (raw, type) => {
  expect(calloutOf(readTag(raw)!)).toBe(type);
});

it("reads all that is in a piece", () => {
  expect(tagsIn("<A>\n  {b}<C/>\n</A>").map((part) => (typeof part === "string" ? part : `${part.closes ? "/" : ""}${part.name}`))).toEqual(["A", "{b}", "C", "/A"]);
});
