// Highlighted text, keys, and small text above or below the line.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { createRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";
import { after, codec, edit, openText, typeAtEnd } from "./edit";

// jsdom has no layout.
Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });

const { marks } = codec.schema;
/** The marked pieces of the first line, as "text:marks", and in {} the tags that are still tags. */
function look(doc: PMNode): string {
  const pieces: string[] = [];
  doc.firstChild!.forEach((node) => {
    const names = node.marks.map((mark) => mark.type.name).join("+");
    if (names || node.attrs.raw) pieces.push(`${node.text ?? `{${node.attrs.raw}}`}${names && `:${names}`}`);
  });
  return pieces.join(" ");
}

describe("in a file", () => {
  it.each([
    ["==x== and ==a word==.", "x:mark a word:mark"],
    ["中文==重点==中文", "重点:mark"],
    ["==a **b** `c == d` \\` e=f==", "a :mark b:mark+bold  :mark c == d:mark+code  ` e=f:mark"],
    ["**a ==b== c**, ==[a](b.md)==", "a :bold b:mark+bold  c:bold a:mark+link"],
    ["<mark>half</mark>way", "half:mark"],
    ["<kbd>Ctrl</kbd>+<kbd>&larr;</kbd>, <kbd>`</kbd>", "Ctrl:kbd {&larr;}:kbd `:kbd"],
    ["**<kbd>K</kbd>** or [<kbd>L</kbd>](a.md)", "K:bold+kbd L:link+kbd"],
    ["H<sub>2</sub>O, 10<sup>2</sup>, <sup><sub>a</sub></sup>", "2:sub 2:sup a:sup+sub"],
    ["<sub>[a](b.md) ![c](d.png)</sub>", "a:sub+link  :sub undefined:sub"],
  ])("reads %s, and an edit beside it keeps it", (line, want) => {
    expect(look(openText(`${line}\n`).doc).replace("{undefined}", "undefined")).toBe(want);
    expect(typeAtEnd(`${line} x\n\nEnd.\n`, " y")).toBe(`${line} x y\n\nEnd.\n`);
    expect(typeAtEnd(`## ${line} x\n`, " y", "heading")).toBe(`## ${line} x y\n`);
    expect(typeAtEnd(`- a\n- ${line} x\n`, "b")).toBe(`- ab\n- ${line} x\n`);
  });

  it.each(["if a==b && c==d or e ==f", "a == b == c", "===x=== ====", "x==y== and ==x==y", "`==x==`", "\\==x==", "== a== and ==b ==", "==`==", "https://a.dev/?a==b&c=="])("leaves %s as text", (line) => {
    const { doc } = openText(`${line}\n`);
    expect(look(doc).replace("==x==:code", "").replace(/\S+:link/, "")).toBe("");
    expect(typeAtEnd(`${line} x\n`, " y")).toBe(`${line} x y\n`);
  });

  it.each([
    ["two keys side by side, which would be one", "<kbd>Ctrl</kbd><kbd>K</kbd>", "{<kbd>} {</kbd>} {<kbd>} {</kbd>}"],
    ["a key in a key", "<kbd><kbd>A</kbd>+B</kbd>", "{<kbd>} A:kbd {</kbd>}"],
    ["capitals and attributes", '<KBD>K</KBD> <kbd class="a">K</kbd>', '{<KBD>} {</KBD>} {<kbd class="a">} {</kbd>}'],
    ["a space inside, or nothing", "<sub> a</sub> <sup>b </sup> <kbd></kbd>", "{<sub>} {</sub>} {<sup>} {</sup>} {<kbd>} {</kbd>}"],
    ["one tag alone", "<kbd>K and </sub>", "{<kbd>} {</sub>}"],
    ["tags across bold", "<sup>a **b</sup> c**", "{<sup>} b:bold {</sup>}:bold  c:bold"],
    ["what would be written the other way round", "<kbd>**K**</kbd> <sub><sup>a</sup></sub>", "{<kbd>} K:bold {</kbd>} {<sub>} a:sup {</sub>}"],
  ])("keeps the tags of %s", (_, line, want) => {
    expect(look(openText(`${line}\n`).doc)).toBe(want);
    expect(typeAtEnd(`${line} x\n`, " y")).toBe(`${line} x y\n`);
  });
});

describe("written", () => {
  const put = (text: string, name: string, words: string) => edit(text, (tr, doc) => tr.addMark(after(doc, words) - words.length, after(doc, words), marks[name]!.create()));

  it.each([
    ["one two three\n", "mark", "two", "one ==two== three\n"],
    ["one two three\n", "mark", "two ", "one ==two== three\n"], // a space at its end goes outside
    ["one two three\n", "mark", "tw", "one <mark>tw</mark>o three\n"], // `==tw==o` would be text
    ["_a_ two\n", "mark", "tw", "_a_ <mark>tw</mark>o\n"], // and the rest stays as it was
    ["one two three\n", "mark", "wo", "one t<mark>wo</mark> three\n"],
    ["<mark>one</mark> two\n", "mark", "two", "<mark>one</mark> <mark>two</mark>\n"], // as the file does it
    ["if a == b then\n", "mark", "a == b", "if <mark>a == b</mark> then\n"],
    ["Press K.\n", "kbd", "K", "Press <kbd>K</kbd>.\n"],
    ["Press **Ctrl K** now\n", "kbd", "K", "Press **Ctrl <kbd>K</kbd>** now\n"],
    ["10**2**m\n", "sup", "2", "10<sup>**2**</sup>m\n"],
    ["**m2**x\n", "sup", "2", "**m<sup>2</sup>**&#120;\n"], // bold can't end between a tag and a letter
    ["| a |\n| --- |\n| b c |\n", "mark", "c", "| a |\n| --- |\n| b ==c== |\n"],
    ["# a b\n", "sub", "b", "# a <sub>b</sub>\n"],
  ])("%j with %s on %j", (text, name, words, want) => {
    expect(put(text, name, words)).toBe(want);
    expect(openText(want).doc.textContent).toBe(openText(text).doc.textContent);
  });

  it.each([
    ["**one two** three\n", "mark", "one ", " three", "**one ==two==** ==three==\n"],
    ["**one two**three\n", "mark", "one ", "three", "**one ==two==**==three==\n"],
    ["**Note:** three four\n", "mark", "", " three", "==**Note:** three== four\n"],
    ["[one two](a.md) three\n", "mark", "one ", " three", "[one ==two==](a.md) ==three==\n"],
    ["[one two ](a.md)three\n", "sub", "one ", "three", "[one <sub>two</sub> ](a.md)<sub>three</sub>\n"],
    ["one **two three** four\n", "italic", "", "two ", "*one **two*** **three** four\n"],
  ])("%j with %s across an edge", (text, name, start, end, want) => {
    expect(edit(text, (tr, doc) => tr.addMark(start ? after(doc, start) : 1, after(doc, end), marks[name]!.create()))).toBe(want);
  });

  it("keeps both tags of small text in small text", () => {
    expect(edit("<sub>a **<sub>b</sub>** c</sub> x\n", (tr, doc) => tr.insert(after(doc, " x"), codec.schema.text("y")))).toBe("<sub>a <sub>**b**</sub> c</sub> xy\n");
  });

  it("needs no entity for small letters between two bold signs", () => {
    const small = codec.schema.text("st", [marks.sup!.create()]);
    expect(edit("**\\***x**\\***\n", (tr, doc) => tr.replaceWith(after(doc, "*"), after(doc, "*") + 1, small))).toBe("**\\***<sup>st</sup>**\\***\n");
  });

  it("keeps signs that are typed as text", () => {
    expect(typeAtEnd("a\n", " ==x==")).toBe("a \\==x==\n");
    expect(typeAtEnd("a\n", " a==b, c == d")).toBe("a a==b, c == d\n");
    expect(typeAtEnd("a\n", " <kbd>K</kbd>")).toBe("a \\<kbd>K\\</kbd>\n");
  });
});

describe("in the editor", () => {
  afterEach(cleanup);

  async function mount(text: string) {
    const opened = openDocument(text);
    if (!opened.ok) throw new Error(opened.reason);
    const writer = createRef<Writer>();
    const view = render(<RichEditor text={text} opened={opened} writer={writer as never} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
    const { editor } = dom;
    act(() => editor.view.focus());
    return {
      editor,
      html: () => dom.querySelector("p")!.innerHTML.replace(/ data-bbmd-written="[^"]*"/g, ""),
      saved: async () => (await writer.current!.textForSave!()).text,
      select: (words: string) => act(() => void editor.commands.setTextSelection({ from: after(editor.state.doc, words) - words.length, to: after(editor.state.doc, words) })),
      click: (name: string) => act(() => void fireEvent.click(view.getAllByRole("button", { name })[0]!)),
      key: (key: string, more = {}) => act(() => void fireEvent.keyDown(dom, { key, ...more })),
      /** As the browser does it, so what is typed can change something. */
      type: (typed: string) => {
        for (const letter of typed) {
          act(() => {
            const { from, to } = editor.state.selection;
            if (!editor.view.someProp("handleTextInput", (handle) => handle(editor.view, from, to, letter, () => editor.state.tr.insertText(letter)))) editor.view.dispatch(editor.state.tr.insertText(letter));
          });
        }
      },
    };
  }

  it("highlights ==what is typed so==, and ⌘Z gives the signs back", async () => {
    const { editor, html, saved, type } = await mount("a\n");
    act(() => void editor.commands.setTextSelection(2));
    type(" ==b c== d");
    expect(html()).toBe("a <mark>b c</mark> d");
    expect(await saved()).toBe("a ==b c== d\n");
    for (const name of [" if x==1 or y==2", " x == 1 =="]) type(name);
    expect(html()).toBe("a <mark>b c</mark> d if x==1 or y==2 x == 1 ==");
  });

  it("leaves a key with the right arrow", async () => {
    const { editor, html, type, key } = await mount("Press <kbd>K</kbd>\n");
    act(() => void editor.commands.setTextSelection(8));
    type("L");
    key("ArrowRight", { keyCode: 39 });
    type("now");
    expect(html()).toBe("Press <kbd>KL</kbd> now");
  });

  it("keeps the signs after ⌘Z", async () => {
    const { editor, html, saved, type } = await mount("a\n");
    act(() => void editor.commands.setTextSelection(2));
    type(" ==b==");
    expect(html()).toBe("a <mark>b</mark>");
    act(() => void editor.commands.undo());
    expect(html()).toBe("a ==b==");
    expect(await saved()).toBe("a \\==b==\n");
  });

  it("has a button for each, and a shortcut for highlight", async () => {
    const { html, saved, select, click, key } = await mount("Press K for H2O\n");
    select("K");
    click("Keyboard key");
    select("2");
    click("Raised text");
    expect(html()).toBe("Press <kbd>K</kbd> for H<sup>2</sup>O");
    click("Lowered text"); // instead of raised
    expect(html()).toBe("Press <kbd>K</kbd> for H<sub>2</sub>O");
    click("Raised text");
    expect(html()).toBe("Press <kbd>K</kbd> for H<sup>2</sup>O");
    click("Lowered text");
    select("for");
    key("H", { ctrlKey: true, shiftKey: true, keyCode: 72 }); // ⌘ on a Mac
    expect(await saved()).toBe("Press <kbd>K</kbd> ==for== H<sub>2</sub>O\n");
    click("Highlight (⌘⇧H)");
    expect(await saved()).toBe("Press <kbd>K</kbd> for H<sub>2</sub>O\n");
  });
});
