// Addresses that are links without `[text](…)`, typed, edited and saved.
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { createExtensions } from "../editor/extensions";
import { withAddresses } from "../fidelity/addresses";
import { adoptBaseline, createCodec, openDocument, saveWithProof } from "../fidelity/document";
import { codec, edit, openText, typeAfter } from "./edit";

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

/** Type `keys` one by one right after `find` in an editor with `text`, then save. */
function typeKeys(text: string, find: string, keys: string): { text: string; proven: boolean; hrefs: string[] } {
  editor?.destroy(); // one left open can still run a timer after the test
  const own = (editor = new Editor({ element: document.createElement("div"), extensions: createExtensions(), content: "" }));
  const ownCodec = createCodec(own);
  const opened = openDocument(text, ownCodec);
  if (!opened.ok) throw new Error(opened.reason);
  own.commands.setContent(opened.doc.toJSON());
  const baseline = adoptBaseline(opened, own.state.doc)!;
  let at = -1;
  own.state.doc.descendants((node, pos) => void (at < 0 && node.text?.includes(find) && (at = pos + node.text.indexOf(find) + find.length)));
  own.commands.setTextSelection(at);
  for (const key of keys) {
    const { from, to } = own.state.selection;
    const insert = () => own.state.tr.insertText(key, from, to);
    if (!own.view.someProp("handleTextInput", (handle) => handle(own.view, from, to, key, insert))) own.view.dispatch(insert());
  }
  const hrefs: string[] = [];
  own.state.doc.descendants((node) => void node.marks.forEach((mark) => mark.type.name === "link" && hrefs.push(mark.attrs.href)));
  return { ...saveWithProof(own.state.doc, baseline, ownCodec), hrefs };
}

describe("a link in an edited paragraph", () => {
  it.each([
    "https://a.dev/b_c?d=1&e=2",
    "<https://a.dev>",
    "www.a.dev",
    "me@a.dev",
    "<me@a.dev>",
    "[https://a.dev](https://a.dev)",
    "**https://a.dev**",
    "(https://a.dev/x_(y)).",
    "[a](https://a.dev) https://b.dev",
  ])("stays %s", (link) => expect(typeAfter(`Text ${link} more\n`, "Text", "s")).toBe(`Texts ${link} more\n`));

  it("in a list, a table and a heading", () => {
    for (const text of ["* X https://a.dev\n* b\n", "| a |\n| - |\n| X <https://a.dev> |\n", "# X https://a.dev\n"]) expect(typeAfter(text, "X", "Y")).toBe(text.replace("X", "XY"));
  });

  it("needs its text once that isn't the address", () => {
    const link = (text: string, attrs: object) => edit(text, (tr, doc) => tr.addMark(1, doc.content.size - 1, codec.schema.marks.link!.create({ written: "bare", ...attrs })));
    expect(link("https://a.dev\n", { href: "https://b.dev" })).toBe("[https://a.dev](https://b.dev)\n");
    expect(link("https://a.dev\n", { href: "https://a.dev", title: "t" })).toBe('[https://a.dev](https://a.dev "t")\n');
  });
});

describe("an address being typed", () => {
  it("is saved before there is a space after it", () => {
    for (const address of ["https://a.dev", "https://a.dev/b_c", "www.a.dev", "me@a.dev", "https://a.dev."]) {
      expect(typeKeys("See\n", "See", ` ${address}`)).toMatchObject({ text: `See ${address}\n`, proven: true });
    }
  });
  it("is written as it was typed after one, and like the file's others", () => {
    expect(typeKeys("See\n", "See", " https://a.dev now").text).toBe("See https://a.dev now\n");
    expect(typeKeys("<https://b.dev>\n\nSee\n", "See", " https://a.dev now").text).toBe("<https://b.dev>\n\nSee <https://a.dev> now\n");
    // Only what Markdown takes for one. README.md would lead to a site in Moldova.
    expect(typeKeys("See\n", "See", " README.md and a.dev now").text).toBe("See README.md and a.dev now\n");
  });
  it("goes where its text says when it's changed", () => {
    expect(typeKeys("See https://a.dev now.\n", "a.dev", "/b.html")).toMatchObject({ text: "See https://a.dev/b.html now.\n", hrefs: ["https://a.dev/b.html"], proven: true });
    expect(typeKeys("See https://a.dev\n", "a.dev", ". So").text).toBe("See https://a.dev. So\n");
    expect(typeKeys("See <https://a.dev>\n", "a.dev", ". So").text).toBe("See <https://a.dev>. So\n");
    expect(typeKeys("See [a](https://a.dev)\n", "a", "b")).toMatchObject({ text: "See [ab](https://a.dev)\n", hrefs: ["https://a.dev"] });
    expect(typeKeys("See [https://a.dev](https://b.dev)\n", "a.dev", "x")).toMatchObject({ text: "See [https://a.devx](https://b.dev)\n", hrefs: ["https://b.dev"] });
  });
  it("isn't one in code, or where the file says so", () => {
    expect(typeKeys("`X` b\n", "X", " https://a.dev").text).toBe("`X https://a.dev` b\n");
    expect(typeAfter("https\\://a.dev\n\nX\n", "X", "Y")).toBe("https\\://a.dev\n\nXY\n");
  });
  it("leaves blocks without one as they are", () => {
    const { doc } = openText("a@ b www. https:// `https://a.dev` [c](https://c.dev) https://d.dev.\n");
    expect(withAddresses(doc)).toBe(doc);
  });
});
