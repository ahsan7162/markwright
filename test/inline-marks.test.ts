import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { createExtensions } from "../editor/extensions";
import { after, codec, edit, openText, typeAtEnd } from "./edit";

const badge = "[![build](b.svg)](https://ci.dev)";

describe("links and bold around an image or raw HTML", () => {
  it.each([
    ["a linked badge", `${badge} status`],
    ["two linked badges", `${badge} ${badge}`],
    ["a bold image", "**![a](b.png)** status"],
    ["an image inside bold text", "**bold ![a](b.png) more** status"],
    ["an image and text in one link", "[![a](b.png) word](https://x.dev) status"],
    ["a linked raw HTML image", '[<img src="a.png" width=20>](https://x.dev) status'],
    ["raw HTML inside a link", "[**a** <b>x</b> c](https://x.dev) status"],
    ["a link that ends with a space", `[![a](b.png) ](https://x.dev) status [ b ](c.md)[d](e.md) f`],
    ["inline code with an edge space in a link", "[a `b `](https://x.dev) status"],
  ])("keeps %s when its line is edited", (_, line) => {
    expect(typeAtEnd(`${line}\n\nNext.\n`, " edited")).toBe(`${line} edited\n\nNext.\n`);
    expect(typeAtEnd(`## ${line}\n\nNext.\n`, " edited", "heading")).toBe(`## ${line} edited\n\nNext.\n`);
    expect(typeAtEnd(`- ${line}\n\nNext.\n`, " edited")).toBe(`- ${line} edited\n\nNext.\n`);
  });

  it("opens a line that is only a linked raw HTML image", () => {
    const text = "[<img src=x.png>](https://x.dev)\n";
    const { doc } = openText(text);
    expect(doc.firstChild!.firstChild!.marks.map((mark) => mark.attrs.href)).toEqual(["https://x.dev"]);
  });

  it("reads an editor's first content the same way", () => {
    const editor = new Editor({ element: null, extensions: createExtensions(), content: `${badge}\n`, contentType: "markdown" });
    expect(editor.getMarkdown()).toBe(badge);
    editor.destroy();
  });

  it("writes bold put over text and an image", () => {
    const text = "one ![a](b.png) two\n";
    const bold = edit(text, (tr, doc) => tr.addMark(1, doc.firstChild!.nodeSize - 1, codec.schema.marks.bold!.create()));
    expect(bold).toBe("**one ![a](b.png) two**\n");
  });

  it("keeps an image out of inline code", () => {
    const text = "one ![a](b.png) two\n";
    const code = edit(text, (tr, doc) => {
      tr.addMark(1, doc.firstChild!.nodeSize - 1, codec.schema.marks.code!.create());
      tr.removeMark(5, 6);
    });
    expect(code).toBe("`one `![a](b.png)` two`\n");
  });

  it("escapes a ! typed before a link that starts with an image", () => {
    const out = edit(`a ${badge} b\n`, (tr, doc) => tr.insert(after(doc, "a "), codec.schema.text("wow!")));
    expect(out).toBe(`a wow\\!${badge} b\n`);
    const { doc } = openText(out);
    expect(doc.textContent).toBe("a wow! b");
  });
});

describe("a letter right beside bold or italic that starts or ends with punctuation", () => {
  it.each([
    ["before bold", "The **#1 most** X\n", "The ", "x", "The &#120;**#1 most** X\n"],
    ["before italic", "# bl *(List)*\n", "bl ", "é", "# bl &#233;*(List)*\n"],
    ["after bold", "**Note:** X\n", "Note:", null, "**Note:**&#120; X\n"],
    ["before a bold link", "a **[b](c.md)** X\n", "a ", "x", "a x[**b**](c.md) X\n"],
    ["in a table cell", "| a |\n| --- |\n| b **#1** |\n", "b ", "x", "| a              |\n| -------------- |\n| b &#120;**#1** |\n"],
    ["but not where bold works without it", "The **most** X\n", "The ", "x", "The x**most** X\n"],
  ])("%s", (_, text, find, typed, want) => {
    const out = edit(text, (tr, doc) => tr.insert(after(doc, find), codec.schema.text(typed ?? "x")));
    expect(out).toBe(want);
    expect(openText(out).doc.textContent).toBe(openText(text).doc.textContent.replace(find, find + (typed ?? "x")));
    // It is a plain letter again, so with a space after it the next save writes it as one.
    if (typed && out.includes("&#")) expect(edit(out, (tr, doc) => tr.insert(after(doc, find + typed), codec.schema.text(" ")))).not.toContain("&#");
  });

  it("leaves other numbered entities as they are", () => {
    expect(edit("&#120; it&#39;s **b**&#39; X\n", (tr, doc) => tr.insert(after(doc, " X"), codec.schema.text("Y")))).toBe("&#120; it&#39;s **b**&#39; XY\n");
  });
});

describe("bold that takes a space along", () => {
  const { bold, italic } = codec.schema.marks;
  it.each([
    ["after a word", "one two X\n", 5, 9, "one **two** X\n"],
    ["before a word", "one two X\n", 4, 8, "one **two** X\n"],
    ["between words it stays", "one two X\n", 1, 8, "**one two** X\n"],
    ["on its own", "one two X\n", 4, 5, "one two X\n"],
  ])("%s", (_, text, from, to, want) => {
    expect(edit(text, (tr) => tr.addMark(from, to, bold!.create()))).toBe(want);
  });

  it("in a table cell, and with italic inside", () => {
    expect(edit("| one two X |\n| --- |\n", (tr, doc) => tr.addMark(after(doc, "one "), after(doc, "two "), bold!.create()))).toContain("| one **two** X |");
    expect(edit("one two X\n", (tr) => tr.addMark(1, 9, bold!.create()).addMark(5, 9, italic!.create()))).toBe("**one *two*** X\n");
  });
});

describe("paragraphs with only an image", () => {
  it("stay separate paragraphs", () => {
    const text = "![a](a.png)\n\n![b](b.png)\n\nEnd.\n";
    const { doc, baseline } = openText(text);
    expect(doc.childCount).toBe(3);
    expect(baseline.segments).toHaveLength(3);
    expect(typeAtEnd(text, " edited")).toBe(text.replace("a.png)", "a.png) edited"));
  });
});
