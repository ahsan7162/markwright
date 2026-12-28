// The Markdown signs on the line with the caret: which they are, on which side of the caret, and when they show.
import { readdirSync, readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RichEditor, type RichEditorProps } from "../editor/RichEditor";
import { REVEAL_MS, signsOf } from "../editor/line-signs";
import { openDocument } from "../fidelity/document";
import { writable } from "../fidelity/writable";
import type { Writer } from "../opener/document-session";
import { after, codec } from "./edit";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) });
beforeEach(() => store.clear());
Element.prototype.scrollIntoView = () => {};
document.elementFromPoint = () => null;
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
afterEach(() => (cleanup(), vi.useRealTimers()));

async function mount(text: string, props: Partial<RichEditorProps> = {}) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error(opened.reason);
  const onDirty = vi.fn();
  const writer = createRef<Writer>();
  const view = render(<RichEditor text={text} opened={opened} writer={writer as never} resolveImageSrc={(src) => src} onDirty={onDirty} onOpenLink={() => {}} {...props} />);
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  const { editor } = dom;
  const button = view.queryByLabelText(/^Show Markdown signs/)!;
  const press = () => act(async () => (fireEvent.click(button), await new Promise<unknown>(requestAnimationFrame)));
  /** The line as it looks with its signs. `|` is the caret, by the sides ProseMirror puts it on. */
  const line = () => {
    const block = dom.querySelector<HTMLElement>(".bbmd-signed");
    if (!block) return null;
    const { node, offset } = editor.view.domAtPos(editor.state.selection.from, -1);
    const range = document.createRange();
    range.setStart(block, 0);
    range.setEnd(node, offset);
    const left = range.toString();
    return `${block.dataset.bbmdSign}${left}|${block.textContent!.slice(left.length)}`;
  };
  const at = (find: string) => (act(() => void editor.commands.setTextSelection(after(editor.state.doc, find))), line());
  const vars = (selector: string) => Array.from(dom.querySelectorAll<HTMLElement>(selector), ({ style }) => ["--bbmd-sign", "--bbmd-sign-end"].map((name) => style.getPropertyValue(name)).filter(Boolean).map((value) => JSON.parse(value) as string)).flat();
  return { view, dom, editor, button, press, line, at, vars, onDirty, saved: async () => (await writer.current!.textForSave!()).text };
}

it("are what the file gets, on every line of the test files", () => {
  const bare = (text: string) => text.replace(/\\(?=[^a-z\d\s])/gi, "").replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)));
  const write = (block: object) => codec.serialize([codec.schema.nodeFromJSON(block)]);
  let lines = 0;
  for (const name of readdirSync("test/corpus")) {
    const opened = openDocument(readFileSync(`test/corpus/${name}`, "utf8"), codec);
    if (!opened.ok) continue;
    opened.doc.descendants((node) => {
      if (!node.isTextblock) return true;
      if (node.type.spec.code || !node.childCount || writable(node) !== node) return false;
      const signs = signsOf(node, write);
      const text = signs.map((sign, i) => {
        const child = node.maybeChild(i);
        return sign + (child?.isText ? child.text! : child?.type.name === "hardBreak" ? (child.attrs.backslash ? "\n" : "  \n") : (child?.attrs.raw ?? ""));
      }).join("");
      expect(bare(text), name).toBe(bare(write(node.toJSON())));
      lines += 1;
      return false;
    });
  }
  expect(lines).toBeGreaterThan(150);
});

it("show only on the line with the caret, and only when on", async () => {
  const { dom, editor, press, at, line, button } = await mount("## A *title*\n\nSome **bold** text\n\nEnd\n");
  expect(at("Some")).toBe(null);
  await press();
  expect(button.getAttribute("aria-pressed")).toBe("true");
  expect(at("Some")).toBe("Some| **bold** text");
  expect(at("A ")).toBe("## A |*title*");
  expect(dom.querySelectorAll(".bbmd-sign")).toHaveLength(2);
  act(() => void editor.commands.setTextSelection({ from: after(editor.state.doc, "Some"), to: after(editor.state.doc, "En") }));
  expect(line()).toBe(null); // more than one line
  await press();
  expect(at("Some")).toBe(null);
});

it.each([
  ["nested as in the file", "*it **b** x*\n", "it", "*it| **b** x*"],
  ["bold around a link", "**see [a](b.md 'T') x**\n", "see", '**see| [a](b.md "T") x**'],
  ["the file's own signs", "__a__ and ~b~\n", "and", "__a__ and| ~b~"],
  ["code with a backtick", "x `` a`b `` y\n", "x", "x| ``a`b`` y"],
  ["code that starts with one", "x `` `a `` y\n", "x", "x| `` `a `` y"],
  ["bare addresses", "at https://a.dev and <https://b.dev> x\n", "at", "at| https://a.dev and <https://b.dev> x"],
  ["keys and small text", "x <kbd>K</kbd> 10<sup>2</sup> ==hi==\n", "x", "x| <kbd>K</kbd> 10<sup>2</sup> ==hi=="],
  ["an image", "x ![alt](a.png) y\n", "x", "x| ![alt](a.png) y"],
  ["an underlined heading", "Title\n=====\n", "Title", "Title|\n====="],
  ["a quote", "> one\n", "one", "> one|"],
  ["a checklist", "* [x] one\n", "one", "* [x] one|"],
])("shows %s", async (_, text, find, shown) => {
  const { press, at } = await mount(text);
  await press();
  expect(at(find)).toBe(shown);
});

it("shows a bullet, a number and the fences in their places", async () => {
  const { editor, press, at, vars } = await mount("* one\n\n  more\n\n> 3) a\n> 4) b\n>    - c\n\n~~~js\nx\n~~~\n");
  await press();
  expect(at("one")).toBe("one|");
  expect(vars(".bbmd-signed-item")).toEqual(["* "]);
  at("more");
  expect(vars(".bbmd-signed-item")).toEqual([]); // the bullet isn't on this line
  at("b");
  expect(vars(".bbmd-signed-item")).toEqual(["> 4) "]);
  at("c");
  expect(vars(".bbmd-signed-item")).toEqual(["> - "]);
  act(() => void editor.commands.setTextSelection(after(editor.state.doc, "x")));
  expect(vars(".bbmd-signed-code")).toEqual(["~~~js", "~~~"]);
});

it("puts the caret on the side where the text goes", async () => {
  const { editor, press, at, line } = await mount("**a** x **b** y\n");
  await press();
  act(() => void editor.commands.setTextSelection(1));
  expect(line()).toBe("**|a** x **b** y");
  expect(at("a")).toBe("**a|** x **b** y");
  expect(at("x ")).toBe("**a** x |**b** y");
  at("b");
  act(() => void editor.commands.toggleBold());
  expect(line()).toBe("**a** x **b**| y");
});

it("follows new text in the file's style, and leaves the file and ⌘Z alone", async () => {
  const { editor, press, at, line, onDirty, saved } = await mount("__a__ b\n\nnew word\n");
  await press();
  at("new");
  expect(editor.can().undo()).toBe(false);
  expect(onDirty).not.toHaveBeenCalled();
  act(() => void editor.chain().setTextSelection({ from: after(editor.state.doc, "new "), to: after(editor.state.doc, "word") }).toggleBold().run());
  expect(line()).toBe("new |__word__"); // the word is selected
  expect(await saved()).toBe("__a__ b\n\nnew __word__\n");
});

it("doesn't draw the signs again while the user types", async () => {
  const { dom, editor, press, at } = await mount("a **b** c\n");
  await press();
  at("b");
  const signs = () => Array.from(dom.querySelectorAll(".bbmd-sign"));
  const [first, last] = signs();
  act(() => void editor.commands.insertContent("x"));
  expect(dom.textContent).toBe("a **bx** c");
  expect(signs()[0]).toBe(first);
  expect(signs()[1]).toBe(last);
});

it("waits until a click is over", async () => {
  const { dom, press, at, line } = await mount("a **b**\n\nc *d*\n");
  await press();
  at("a");
  const shown = () => dom.querySelector(".bbmd-signed")!.textContent;
  vi.useFakeTimers();
  fireEvent.mouseDown(dom.querySelector("p")!, { button: 0 });
  at("c");
  expect(shown()).toBe("a **b**"); // still the old line
  fireEvent.mouseUp(window);
  act(() => void vi.advanceTimersByTime(REVEAL_MS - 1));
  fireEvent.mouseDown(dom.querySelector("p")!, { button: 0 }); // the second of a double click
  fireEvent.mouseUp(window);
  act(() => void vi.advanceTimersByTime(REVEAL_MS - 1));
  expect(shown()).toBe("a **b**");
  act(() => void vi.advanceTimersByTime(1));
  expect(line()).toBe("c| *d*");
});

it("is remembered, but not in the cards of a chat", async () => {
  const { press } = await mount("# A\n");
  await press();
  cleanup();
  const { line } = await mount("# A\n");
  expect(line()).toBe("# |A");
  cleanup();
  expect((await mount("# A\n", { compact: true })).line()).toBe(null);
});
