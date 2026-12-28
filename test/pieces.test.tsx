// Formulas, footnotes and reference links: shown as what they are, changed in a form, kept as written in the file.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";
import type { Editor } from "@tiptap/core";
import { createRef } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CATALOG } from "../editor/catalog";
import { formulasIn } from "../editor/math";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";
import { after, codec } from "./edit";

Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
document.elementFromPoint = () => null;
beforeAll(() => void installTestPluginRuntime());
afterEach(cleanup);

async function mount(text: string) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error(opened.reason);
  const writer = createRef<Writer>();
  const onOpenLink = vi.fn();
  const view = render(<RichEditor text={text} opened={opened} writer={writer as never} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={onOpenLink} />);
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  const all = (selector: string) => Array.from(editor.view.dom.querySelectorAll<HTMLElement>(selector));
  /** Click the piece written as `raw`. */
  const open = (raw: string, meta = false) => {
    let at = -1;
    editor.state.doc.descendants((node, pos) => void (at < 0 && node.attrs.raw === raw && (at = pos)));
    const node = editor.state.doc.nodeAt(at)!;
    act(() => void editor.view.someProp("handleClickOn", (handle) => handle(editor.view, at, node, at, new MouseEvent("click", { metaKey: meta }), true)));
  };
  const change = (values: Record<string, string>) => {
    for (const [label, value] of Object.entries(values)) fireEvent.change(view.getByLabelText(label), { target: { value } });
    fireEvent.click(view.getByRole("button", { name: "Apply" }));
  };
  return { view, editor, all, open, change, onOpenLink, saved: async () => (await writer.current!.textForSave!()) };
}

const paragraph = (text: string) => codec.schema.nodes.paragraph!.create(null, codec.schema.text(text));

describe("formulas", () => {
  it.each([
    ["Energy $E=mc^2$ and $x$.", ["E=mc^2", "x"]],
    ["$n + 1$, $f(x)$ or $$a_1$$", ["n + 1", "f(x)", "a_1"]],
    ["It is $5 and $10, or $5-$10, US$5, 5$ and 6$.", []],
    ["$HOME/$USER and $PATH:$HOME, $USD$ or $var$", []],
    ["a $ b $ c $", []],
    ["At ${V1}/some/$ and ${}_a^b$", ["{}_a^b"]],
  ])("in %j are %j", (text, formulas) => {
    expect(formulasIn(paragraph(text)).map(({ tex }) => tex).sort()).toEqual([...formulas].sort());
  });

  it("are drawn, but not the one with the caret, and the file stays as it is", async () => {
    const text = "Top.\n\nA $x_1$ and $y$ b.\n\n$$\nz^2\n$$\n";
    const { editor, all, saved } = await mount(text);
    const drawn = () => all(".bbmd-math").map((box) => box.textContent);
    const open = () => all(".bbmd-math-open").map((source) => source.textContent);
    expect(drawn()).toEqual(["$$x_1$$", "$$y$$", "$$\nz^2\n$$"]);
    act(() => void editor.commands.setTextSelection(after(editor.state.doc, "$x")));
    expect(open()).toEqual(["$x_1$"]);
    act(() => void editor.commands.insertContent("y"));
    act(() => void editor.commands.setTextSelection(2));
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(drawn()).toEqual(["$$xy_1$$", "$$y$$", "$$\nz^2\n$$"]);
    expect(open()).toEqual([]);
    expect((await saved()).text).toBe(text.replace("x_1", "xy_1"));
  });

  it("can be changed in a form", async () => {
    const { view, all, change, saved } = await mount("$$\nz^2\n$$\n\nEnd.\n");
    fireEvent.mouseDown(all(".bbmd-math")[0]!);
    change({ LaTeX: "a\n$$\nb" });
    expect(view.getByRole("alert").textContent).toContain("differently");
    change({ LaTeX: "z^3 \\\\\n+ 1" });
    expect(await saved()).toEqual({ text: "$$\nz^3 \\\\\n+ 1\n$$\n\nEnd.\n", proven: true });
  });
});

describe("footnotes", () => {
  const TEXT = "One[^b] two[^a] three[^b].\n\n[^a]: The *first*.\n[^b]: Long\n    note.\n\n        code\n";

  it("have numbers in the order they are used, and their note on hover", async () => {
    const { all } = await mount(TEXT);
    expect(all("[data-number]").map((piece) => piece.dataset.number)).toEqual(["1", "2", "1", "2", "1"]);
    expect(all("span[data-number]")[1]!.title).toBe("The *first*.");
    expect(all(".bbmd-raw-footnote")[1]!.textContent).toBe("Long\nnote.\n\n    code");
  });

  it("change from the number or from the note", async () => {
    const { open, change, saved } = await mount(TEXT);
    open("[^a]");
    change({ "Text of the note": "New.\n\nMore." });
    expect(await saved()).toEqual({ text: TEXT.replace("The *first*.", "New.\n\n    More."), proven: true });
    open("[^b]: Long\n    note.\n\n        code");
    change({ "Text of the note": "Short" });
    expect(await saved()).toEqual({ text: "One[^b] two[^a] three[^b].\n\n[^a]: New.\n\n    More.\n\n[^b]: Short\n", proven: true });
  });

  it("are added with their note at the end", async () => {
    const { editor, saved } = await mount("One[^1].\n\n[^1]: Note\n\nEnd.\n");
    act(() => void editor.commands.setTextSelection(after(editor.state.doc, "End")));
    act(() => CATALOG.find(({ id }) => id === "footnote")!.run(editor));
    expect((await saved()).text).toBe("One[^1].\n\n[^1]: Note\n\nEnd[^2].\n\n[^2]: Note\n");
  });
});

describe("reference links", () => {
  const TEXT = "See [the *docs*][Docs], [docs][] and [docs]. ![Pic][p] [![Build][p]][docs]\n\n[docs]: https://a.dev \"Title\"\n[p]: a.png\n";

  it("look like links, with where they go", async () => {
    const { all } = await mount(TEXT);
    expect(all("span.bbmd-raw-reference").map((link) => link.textContent)).toEqual(["the docs", "docs", "docs", "▣ Pic", "▣ Build"]);
    expect(all("span.bbmd-raw-reference")[0]!.title).toBe("https://a.dev");
  });

  it("change their text, and where all with that name go", async () => {
    const { view, open, change, saved } = await mount(TEXT);
    open("[docs]");
    expect(view.getByText(/Used 4 times/)).toBeTruthy();
    change({ Text: "the site", Address: "https://b.dev/x y" });
    expect(await saved()).toEqual({ text: TEXT.replace("and [docs].", "and [the site][docs].").replace("https://a.dev", "<https://b.dev/x y>"), proven: true });
    open("[the *docs*][Docs]");
    change({ Text: "a ] b" });
    expect(view.getByRole("alert")).toBeTruthy();
  });

  it("open with ⌘", async () => {
    const { open, onOpenLink, view } = await mount(TEXT);
    open("[docs][]", true);
    expect(onOpenLink).toHaveBeenCalledWith("https://a.dev");
    expect(view.queryByRole("form")).toBeNull();
  });
});

describe("front matter", () => {
  const TEXT = "---\n# by hand\ntitle:  'Old' # keep\ntags: [a, b]\n---\nText.\n";
  it("is a form that changes only the line of its field", async () => {
    const { view, saved } = await mount(TEXT);
    const title = view.getByLabelText("title") as HTMLInputElement;
    fireEvent.focus(title);
    for (const value of ["It", "It's ", "It's new"]) fireEvent.change(title, { target: { value } });
    fireEvent.blur(title);
    expect(title.value).toBe("It's new");
    const tag = view.getByLabelText("tags");
    fireEvent.change(tag, { target: { value: "c d" } });
    fireEvent.keyDown(tag, { key: "Enter" });
    fireEvent.click(view.getByRole("button", { name: "Remove a" }));
    const next = TEXT.replace("'Old'", "'It''s new'").replace("[a, b]", "[b, c d]");
    expect(await saved()).toEqual({ text: next, proven: true });

    fireEvent.click(view.getByRole("button", { name: "As text" }));
    const all = view.getByLabelText("Front matter") as HTMLTextAreaElement;
    fireEvent.change(all, { target: { value: "a: 1\n---" } });
    expect(view.getByRole("alert")).toBeTruthy();
    expect((await saved()).text).toBe(next);
    fireEvent.change(all, { target: { value: "a: 1" } });
    fireEvent.click(view.getByRole("button", { name: "As form" }));
    fireEvent.click(view.getByRole("button", { name: "Remove a" }));
    expect(await saved()).toEqual({ text: "Text.\n", proven: true });
  });
});
